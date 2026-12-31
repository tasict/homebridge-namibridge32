// Motion and presence sensors that are to count only while it is dark.
import type { Reading } from '../model/things.js';
import type { Orders } from './orders.js';

/**
 * A sensor tells of somebody and of the light in two messages, in no known
 * order. So long the light has time to follow, or a room in daylight would
 * count as dark for a moment, by what the light was the night before.
 */
const LIGHT_FOLLOWS_MS = 1200;

export class Dusk {
  /** What sensors that count only in the dark said last, and until when the light may still follow. */
  private readonly presence = new Map<string, { value: number | undefined; until: number }>();

  constructor(
    private readonly orders: Orders,
    private readonly refresh: () => void,
  ) {}

  /** What a reading says, somebody in daylight left out if that is wished for. */
  read({ dev, ep, attr, dark }: Reading): number | undefined {
    const value = this.orders.value({ dev, ep }, attr);
    if (!dark) {
      return value;
    }
    const key = `${ep}/${attr}`;
    const before = this.presence.get(key);
    if (!before || before.value !== value) {
      // Only for somebody who comes in: at a start it would look as if they had left
      const arrives = before?.value === 0 && !!value;
      this.presence.set(key, { value, until: arrives ? Date.now() + LIGHT_FOLLOWS_MS : 0 });
      if (arrives) {
        this.orders.later(LIGHT_FOLLOWS_MS + 20, this.refresh);
      }
    }
    if (!value) {
      return value;
    }
    const light = this.orders.value({ dev, ep: dark.ep }, dark.attr);
    if (light === undefined) {
      return undefined;
    }
    return light <= dark.max && Date.now() >= this.presence.get(key)!.until ? value : 0;
  }
}
