// How an accessory is now, in the few words and the one light the list has
// for it. The words are those of the bridge's own page, so that somebody who
// has both open reads the same on each.
import type { Thing } from '../../../src/model/things.js';
import type { Strings } from '../strings.js';
import { countsInDark } from './dark.js';
import type { Now, ReadingNow } from './now.js';
import { agoOf, keyNumber, thingsIn, type Block } from './view.js';

/** From here down a battery is worth a word. */
export const LOW_BATTERY = 20;

export interface Said {
  /** It is on: the only thing that is drawn lit. */
  lit: boolean;
  /** Nobody knows how it is, so it is drawn as neither on nor off. */
  unknown: boolean;
  /** Empty where there is nothing to say: a remote, or a bridge that says why itself. */
  text: string;
  /** The same for where there is little room, if it can be said in fewer words. */
  brief?: string;
  /** Something to look after: no answer, silent for days, water on the floor. */
  bad: boolean;
  /** A battery that is nearly empty, in words. */
  battery?: string;
  /** The same as a number, for beside a picture of one. */
  low?: number;
}

const ALARMS = new Set(['leak', 'smoke', 'co']);

const refId = (ref: { dev: string; ep: number } | undefined) => (ref ? `${ref.dev}/${ref.ep}` : '');

/** What else is said of a thing that stays as it is whatever the device does. `things`: all on its bridge. */
export function notesOf(t: Strings, thing: Thing, things: Thing[]): string[] {
  const notes: string[] = [];
  if (thing.hidden === 'key') {
    const lamp = things.find((other) => other.id !== thing.id && other.type === 'light' && refId(other.power) === thing.id);
    notes.push(t.outKey(lamp?.name ?? ''));
  }
  if (thing.type === 'light' && refId(thing.power) !== thing.id) {
    const key = things.find((other) => other.id === refId(thing.power));
    if (key) {
      notes.push(t.switchedBy(key.name));
    }
  }
  if (countsInDark(thing)) {
    notes.push(t.onlyDarkShort);
  }
  return notes;
}

/**
 * The device a thing is a part of, and which key of it: what a card shows by
 * putting the keys of a wall switch side by side, in words for where they
 * aren't. Nothing for a thing that is its device.
 */
export function whereOf(t: Strings, block: Block, thing: Thing): string | undefined {
  if (thingsIn(block).length < 2) {
    return undefined;
  }
  const key = keyNumber(block, thing);
  return key > 0 ? t.keyOn(block.name, key) : block.name;
}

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

/** `brief`: without the decimals nobody misses. */
function readingText(t: Strings, { kind, value }: ReadingNow & { value: number }, brief = false): string {
  switch (kind) {
    case 'temperature':
      return `${number(t, value)}\u00a0°C`;
    case 'humidity':
      return `${number(t, value, brief ? 0 : 1)}%`;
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
    said.low = Math.round(now.battery);
    said.battery = t.now.battery(said.low);
  }
  if (now.why) {
    said.unknown = true;
    if (now.why === 'failed') {
      said.text = t.now.failed;
    } else if (now.why === 'silent' && now.seen !== undefined) {
      const { n, unit } = agoOf(now.seen, at);
      said.text = t.now.silent(t.span(n, unit));
      said.brief = t.now.silentBrief(t.span(n, unit));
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
    const all = (brief: boolean) => told.map((reading) => (reading.name ? `${reading.name} ` : '') + readingText(t, reading, brief)).join(t.sep);
    said.text = all(false);
    if (told.length > 1 && all(true) !== said.text) {
      said.brief = all(true);
    }
    said.bad = told.some((reading) => ALARMS.has(reading.kind) && reading.value !== 0);
  }
  return said;
}
