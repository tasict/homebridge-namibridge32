// The way of commands to one bridge: one after the other, and never late.
import type { Ref } from '../model/things.js';
import { ClientError, type BridgeClient } from './client.js';

/** Older than this a command is dropped: a lamp that goes on by itself a minute later is worse than none. */
export const LATE_MS = 5000;
const BUSY_MS = 300;

interface Waiting {
  ref: Ref;
  cmd: string;
  v: number[];
  until: number;
  done: Array<{ resolve: () => void; reject: (error: Error) => void }>;
}

export class CommandLine {
  private readonly waiting = new Map<string, Waiting>();
  private running = false;

  constructor(private readonly way: () => BridgeClient | undefined) {}

  /**
   * Resolves once the bridge took it. Of several of the same kind for the
   * same endpoint that wait, only the newest goes out, for all of them.
   */
  send(ref: Ref, cmd: string, v: number[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const key = `${ref.dev}/${ref.ep}/${cmd}`;
      const before = this.waiting.get(key);
      this.waiting.set(key, {
        ref,
        cmd,
        v,
        until: Date.now() + LATE_MS,
        done: [...(before?.done ?? []), { resolve, reject }],
      });
      void this.run();
    });
  }

  private async run(): Promise<void> {
    if (this.running) {
      return;
    }
    this.running = true;
    for (let next = this.next(); next; next = this.next()) {
      const [key, one] = next;
      this.waiting.delete(key);
      try {
        await this.deliver(key, one);
        one.done.forEach((d) => d.resolve());
      } catch (error) {
        one.done.forEach((d) => d.reject(error as Error));
      }
    }
    this.running = false;
  }

  private next(): [string, Waiting] | undefined {
    return this.waiting.entries().next().value;
  }

  private async deliver(key: string, one: Waiting): Promise<void> {
    for (;;) {
      const left = one.until - Date.now();
      const client = this.way();
      if (!client || left <= 0) {
        throw new ClientError('no_answer', client ? 'too late' : 'the bridge is away');
      }
      try {
        await client.command(one.ref.dev, one.ref.ep, one.cmd, one.v, left);
        return;
      } catch (error) {
        const busy = error instanceof ClientError && error.reason === 'busy';
        if (!busy || one.until - Date.now() < BUSY_MS) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, BUSY_MS));
        if (this.waiting.has(key)) {
          return; // a newer one took its place, and answers for it
        }
      }
    }
  }
}
