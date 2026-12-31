// What was asked of a device. A bridge answers that a command is queued, and
// the device says a moment later what it did: until then, what was asked for
// is what is shown.
import type { Ref } from '../model/things.js';
import type { Step } from './plan.js';
import type { Source } from './source.js';

/** So long what was asked for is shown, until the device has said it did it. */
const ASKED_MS = 6000;

/** Whether a device did what it was asked for. Levels are rounded on their way; on and off are not. */
function done(attr: string, asked: number, said: number): boolean {
  if (attr === 'Power') {
    return said === asked;
  }
  if (attr === 'ColorMode') {
    return (said === 2) === (asked === 2); // white, or one of two ways to say a colour
  }
  return Math.abs(said - asked) <= 1;
}

export class Orders {
  /** What was asked for and hasn't been confirmed, by `dev/ep/attr`. */
  private readonly asked = new Map<string, { value: number; until: number }>();
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly source: Source,
    /** Called when something else is to be shown, though the bridge said nothing. */
    private readonly refresh: () => void,
  ) {}

  /** Undefined when it isn't known, or the device isn't there. */
  value(ref: Ref | undefined, attr: string): number | undefined {
    if (!ref || !this.source.reachable(ref.dev)) {
      return undefined;
    }
    return this.asked.get(`${ref.dev}/${ref.ep}/${attr}`)?.value ?? this.source.value(ref, attr);
  }

  /** Forgets what the device has done by now, or didn't do in time. */
  settle(): void {
    const now = Date.now();
    for (const [key, { value, until }] of this.asked) {
      const [dev, ep, attr] = key.split('/');
      const said = this.source.value({ dev, ep: Number(ep) }, attr);
      if (now >= until || (said !== undefined && done(attr, value, said))) {
        this.asked.delete(key);
      }
    }
  }

  /** Rejects when the bridge didn't take a command. */
  async carryOut(steps: Step[]): Promise<void> {
    const until = Date.now() + ASKED_MS;
    for (const { ref, expect } of steps) {
      for (const [attr, value] of Object.entries(expect)) {
        this.asked.set(`${ref.dev}/${ref.ep}/${attr}`, { value, until });
      }
    }
    try {
      for (const { ref, cmd, v } of steps) {
        if (!this.source.reachable(ref.dev)) {
          throw new Error('not there');
        }
        await this.source.send(ref, cmd, v);
      }
      this.later(ASKED_MS + 50, this.refresh);
    } catch (error) {
      for (const { ref, expect } of steps) {
        Object.keys(expect).forEach((attr) => this.asked.delete(`${ref.dev}/${ref.ep}/${attr}`));
      }
      // Whoever asked shows what it asked for; tell it once it has heard the error
      this.later(100, this.refresh);
      throw error;
    }
  }

  later(ms: number, what: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      what();
    }, ms);
    this.timers.add(timer);
  }

  stop(): void {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }
}
