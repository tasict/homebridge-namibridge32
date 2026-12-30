// How an accessory is now, in the few words and the one light the list has
// for it. The words are those of the bridge's own page, so that somebody who
// has both open reads the same on each.
import type { Thing } from '../../../src/model/things.js';
import type { Strings } from '../strings.js';
import type { Now, ReadingNow } from './now.js';
import { agoOf } from './view.js';

/** From here down a battery is worth a word. */
export const LOW_BATTERY = 20;

export interface Said {
  /** It is on: the only thing that is drawn lit. */
  lit: boolean;
  /** Nobody knows how it is, so it is drawn as neither on nor off. */
  unknown: boolean;
  /** Empty where there is nothing to say: a remote, or a bridge that says why itself. */
  text: string;
  /** Something to look after: no answer, silent for days, water on the floor. */
  bad: boolean;
  /** A battery that is nearly empty, in words. */
  battery?: string;
}

const ALARMS = new Set(['leak', 'smoke', 'co']);

/**
 * What an accessory is, in a word or two. It stands where the state does
 * while that isn't known, so of a sensor it can't be read as one: "water leak"
 * alone would be an alarm.
 */
export function kindOf(t: Strings, thing: Thing): string {
  switch (thing.type) {
    case 'buttons':
      return t.buttons(thing.buttons?.length ?? 1);
    case 'sensor':
      return t.senses([...new Set((thing.readings ?? []).map((r) => t.readings[r.kind]))]);
    default:
      return t.kind[thing.type];
  }
}

const number = (t: Strings, value: number, digits = 1) => value.toLocaleString(t.lang, { maximumFractionDigits: digits });

function readingText(t: Strings, { kind, value }: ReadingNow & { value: number }): string {
  switch (kind) {
    case 'temperature':
      return `${number(t, value)}\u00a0°C`;
    case 'humidity':
      return `${number(t, value)}%`;
    case 'co2':
      return `${number(t, value, 0)}\u00a0ppm`;
    case 'light':
      return `${number(t, value, value < 10 ? 1 : 0)}\u00a0lux`;
    default:
      return t.now.is[kind][value ? 1 : 0];
  }
}

/** `at`: the time to count from, in milliseconds. */
export function sayOf(t: Strings, thing: Thing, now: Now, at: number): Said {
  const said: Said = { lit: false, unknown: false, text: '', bad: false };
  if (thing.battery && now.battery !== undefined && now.battery <= LOW_BATTERY) {
    said.battery = t.now.battery(Math.round(now.battery));
  }
  if (now.why) {
    said.unknown = true;
    if (now.why === 'failed') {
      said.text = t.now.failed;
    } else if (now.why === 'silent' && now.seen !== undefined) {
      const { n, unit } = agoOf(now.seen, at);
      said.text = t.now.silent(t.span(n, unit));
    } else if (now.why === 'unheard') {
      said.text = t.now.unheard;
    }
    said.bad = now.why === 'failed' || now.why === 'silent';
    return said;
  }
  if (now.cut) {
    said.text = t.now.cut;
  } else if (now.on !== undefined) {
    said.lit = now.on;
    said.text = !now.on ? t.now.off : now.level !== undefined ? t.now.level(now.level) : t.now.on;
  } else if (now.open !== undefined) {
    said.text = now.open >= 100 ? t.now.open : now.open <= 0 ? t.now.closed : t.now.part(now.open);
  } else if (now.readings) {
    const told = now.readings.filter((reading): reading is ReadingNow & { value: number } => reading.value !== undefined);
    said.text = told.map((reading) => (reading.name ? `${reading.name} ` : '') + readingText(t, reading)).join(t.sep);
    said.bad = told.some((reading) => ALARMS.has(reading.kind) && reading.value !== 0);
  }
  return said;
}
