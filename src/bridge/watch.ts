// Follows one bridge: asks it for what changed, over and over, and says what
// it heard. Everything about how the asking is done stays in here.
//
// Bridges with the feature `devices_wait` keep the request until something
// happens. The others are asked once a second.
import { EventEmitter } from 'node:events';

import type { WireDevice, WireInfo, WireList, WirePress } from '../model/wire.js';
import { FEATURE_WAIT } from '../model/wire.js';
import { BridgeClient, ClientError, CUT_OFF } from './client.js';

export const POLL_MS = 1000;
const WAIT_S = 25;
/** A press that may be older than this is history, and must not set anything off. */
const PRESS_FRESH_MS = 5000;
/** An update takes a bridge away for more than a minute. */
export const OFFLINE_MS = 120_000;
const RETRY_MS = [1000, 1000, 2000, 5000, 10_000, 15_000, 30_000];
/** After so many failures in a row it may have got another address. */
const SEEK_AFTER = 4;

export interface WatchEvents {
  /** An answer with news. `all`: what isn't among `devices` is gone. */
  devices: [devices: WireDevice[], all: boolean, state: string];
  press: [press: WirePress];
  /** It answers again, or hasn't for OFFLINE_MS. */
  online: [online: boolean];
  /** Each kind of trouble once, until it answers again. */
  trouble: [error: ClientError | WrongBridge];
  info: [info: WireInfo, host: string];
}

export class WrongBridge extends Error {
  constructor(readonly found: string) {
    super(`another bridge (${found}) answers there`);
  }
}

export interface WatchOptions {
  id: string;
  /** Addresses to try, the likeliest first. */
  hosts: string[];
  password?: string;
  /** Looks for the bridge on the network; its address, if it was found. */
  seek?: (id: string) => Promise<string | undefined>;
}

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });

export class BridgeWatch extends EventEmitter<WatchEvents> {
  private readonly stopping = new AbortController();
  private client: BridgeClient | undefined;
  /**
   * One for each address, kept over failures: they remember the session, of
   * which a bridge has four, and that a password was wrong.
   */
  private readonly clients = new Map<string, BridgeClient>();
  private hosts: string[];
  private lastTrouble = '';
  private answeredAt = 0;
  private offlineTimer: NodeJS.Timeout | undefined;
  /** Undefined until the first answer or the first OFFLINE_MS without one. */
  online: boolean | undefined;

  constructor(private readonly options: WatchOptions) {
    super();
    this.hosts = [...new Set(options.hosts.filter(Boolean))];
  }

  start(): void {
    this.armOffline();
    void this.run();
  }

  async stop(): Promise<void> {
    this.stopping.abort();
    clearTimeout(this.offlineTimer);
    this.client = undefined;
    await Promise.all([...this.clients.values()].map((client) => client.close()));
  }

  /** The way for commands; undefined while the bridge isn't there. */
  get way(): BridgeClient | undefined {
    return this.answeredAt ? this.client : undefined;
  }

  private async run(): Promise<void> {
    const { signal } = this.stopping;
    let failures = 0;
    while (!signal.aborted) {
      const host = this.hosts[0];
      if (host) {
        const client = this.clients.get(host) ?? new BridgeClient(host, this.options.password);
        this.clients.set(host, client);
        this.client = client;
        try {
          await this.follow(client, () => {
            failures = 0;
          });
        } catch (error) {
          if (signal.aborted) {
            break;
          }
          this.report(error);
        }
        this.answeredAt = 0;
      }
      if (signal.aborted) {
        break;
      }
      failures++;
      if (this.hosts.length > 1) {
        this.hosts.push(this.hosts.shift()!); // the next address gets its turn
      }
      if (!host || failures % SEEK_AFTER === 0) {
        const found = await this.options.seek?.(this.options.id).catch(() => undefined);
        if (found) {
          this.hosts = [found, ...this.hosts.filter((h) => h !== found)];
          continue;
        }
      }
      await sleep(RETRY_MS[Math.min(failures, RETRY_MS.length) - 1], signal);
    }
  }

  /** Until something goes wrong, or the bridge runs another version than before. */
  private async follow(client: BridgeClient, answered: () => void): Promise<void> {
    const { signal } = this.stopping;
    const info = await client.info();
    if (info.bridge_id.toUpperCase() !== this.options.id.toUpperCase()) {
      throw new WrongBridge(info.bridge_id);
    }
    const version = client.version;
    const canWait = !!info.features?.includes(FEATURE_WAIT);
    this.emit('info', info, this.hosts[0]);

    let rev = 0;
    let last = 0; // when the answer before came
    while (!signal.aborted && client.version === version) {
      const asked = Date.now();
      const wait = canWait && rev ? WAIT_S : 0;
      let list: WireList;
      try {
        list = await client.devices(rev, wait);
      } catch (error) {
        if (rev > 0 && error instanceof ClientError && CUT_OFF.has(error.reason)) {
          rev = 0; // twice in a row: once more, for everything
          last = 0;
          continue;
        }
        throw error;
      }
      if (signal.aborted) {
        return;
      }
      const now = Date.now();
      answered();
      this.answered(now);
      // While a request waits, a press comes at once; otherwise it may have
      // happened at any time since the last answer.
      const age = (wait && list.waited !== false ? asked : now) - last;
      this.tell(list, last > 0 && age <= PRESS_FRESH_MS);
      rev = list.rev;
      last = now;

      const quiet = list.devices.length === 0 && !list.presses?.length;
      const waited = wait > 0 && list.waited !== false;
      const mayWaitNext = canWait && rev > 0 && wait === 0;
      if (!mayWaitNext && (!waited || (quiet && now - asked < (WAIT_S - 1) * 1000))) {
        // Never faster than this, whatever the reason: the page needs the bridge, too.
        await sleep(POLL_MS, signal);
      }
    }
  }

  private tell(list: WireList, fresh: boolean): void {
    this.emit('devices', list.devices, list.all, list.state);
    if (fresh && !list.all) {
      for (const press of list.presses ?? []) {
        this.emit('press', press);
      }
    }
  }

  private answered(now: number): void {
    this.answeredAt = now;
    this.lastTrouble = '';
    this.armOffline();
    if (this.online !== true) {
      this.online = true;
      this.emit('online', true);
    }
  }

  private armOffline(): void {
    clearTimeout(this.offlineTimer);
    this.offlineTimer = setTimeout(() => {
      this.online = false;
      this.emit('online', false);
    }, OFFLINE_MS);
  }

  private report(error: unknown): void {
    const known =
      error instanceof ClientError || error instanceof WrongBridge ? error : new ClientError('no_answer', String(error));
    const kind = known instanceof ClientError ? known.code : 'wrong';
    if (kind !== this.lastTrouble) {
      this.lastTrouble = kind;
      this.emit('trouble', known);
    }
  }
}
