// The accessories as the page lays them out: one block per device, the keys
// of a wall switch side by side as on the wall, everything else a row each.
import type { Settings } from '../../../src/model/settings.js';
import { deviceName, isKnown, thingsOf, type Thing, type ThingType } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';

/** What the list can be narrowed to: a kind, in HomeKit or not, or `out` for all that isn't in HomeKit. */
export type Filter = 'all' | ThingType | 'out';

export const FILTERS: readonly Filter[] = ['all', 'light', 'switch', 'outlet', 'fan', 'curtain', 'sensor', 'buttons', 'out'];

/** The two ways the accessories are laid out: a card per device, or a line per accessory. */
export type View = 'cards' | 'list';

export const VIEWS: readonly View[] = ['cards', 'list'];

export interface Block {
  device: WireDevice;
  /** The device's name, as the bridge would show it. */
  name: string;
  /** Keys or sockets that sit side by side on the device; two or more, or none. */
  keys: Thing[];
  rows: Thing[];
  /**
   * Why there are neither keys nor rows: the bridge is still finding out what
   * the device is, or there is nothing about it that HomeKit could show.
   */
  none?: 'learning' | 'nothing';
}

/** A plain key or socket: something HomeKit can show in several ways. */
const isKey = (thing: Thing) => thing.type !== 'sensor' && thing.choices.includes('light');

/** `language`: whose order of names to go by. */
export function blocksOf(devices: WireDevice[], things: Thing[], language?: string): Block[] {
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
  const byDevice = new Map<string, Thing[]>();
  for (const thing of things) {
    byDevice.set(thing.device, [...(byDevice.get(thing.device) ?? []), thing]);
  }
  const blocks: Block[] = [];
  for (const device of devices) {
    const own = byDevice.get(device.ieee);
    if (!own) {
      blocks.push({ device, name: deviceName(device), keys: [], rows: [], none: isKnown(device) ? 'nothing' : 'learning' });
      continue;
    }
    const keys = own.filter(isKey);
    const plate = keys.length >= 2;
    blocks.push({
      device,
      name: deviceName(device),
      keys: plate ? keys : [],
      rows: plate ? own.filter((thing) => !isKey(thing)) : own,
    });
  }
  return blocks.sort((a, b) => collator.compare(a.name, b.name));
}

export const thingsIn = (block: Block): Thing[] => [...block.keys, ...block.rows];

/**
 * A kind has those that are left out as well: what somebody takes out of
 * HomeKit while looking at the lights stays where it is.
 */
export function passes(thing: Thing, filter: Filter): boolean {
  if (filter === 'all') {
    return true;
  }
  return filter === 'out' ? !!thing.hidden : thing.type === filter;
}

/** An accessory whose temperature or humidity can be kept for the Eve app. */
export const isClimate = (thing: Thing) => !thing.hidden && !!thing.readings?.some((r) => r.kind === 'temperature' || r.kind === 'humidity');

/**
 * How many each filter would leave. `bare`: devices that are no accessory at
 * all, which aren't in HomeKit either.
 */
export function countsOf(things: Thing[], bare = 0): Record<Filter, number> {
  const counts = Object.fromEntries(FILTERS.map((filter) => [filter, 0])) as Record<Filter, number>;
  counts.all = bare;
  counts.out = bare;
  for (const thing of things) {
    counts.all += 1;
    counts[thing.type] += 1;
    if (thing.hidden) {
      counts.out += 1;
    }
  }
  return counts;
}

const fold = (text: string) => text.normalize('NFKC').toLowerCase();

/**
 * Whether a thing is what somebody looks for. Every word has to be found, in
 * its name, its device's, the model, or one of `more` (its bridge, its kind).
 */
export function found(thing: Thing, block: Block, query: string, more: string[] = []): boolean {
  return foundDevice(block, query, [thing.name, ...more]);
}

/** The same for a device that is no accessory: by its name, its model, or one of `more`. */
export function foundDevice(block: Block, query: string, more: string[] = []): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return true;
  }
  const hay = fold([block.name, block.device.model ?? '', ...more].join('\n'));
  return words.every((word) => hay.includes(word));
}

/**
 * What the bridge's own page calls each thing, by its id: its name as it
 * would be had nobody given it another in the settings.
 */
export function namesOnBridge(devices: WireDevice[], settings: Pick<Settings, 'devices'>): Map<string, string> {
  return new Map(thingsOf(devices, { devices: settings.devices }).map((thing) => [thing.id, thing.name]));
}

/** Roughly how tall a block is as a card, in rows, to share blocks out evenly. */
const cardWeight = (block: Block) => (block.keys.length > 0 ? 2.5 : 0) + block.rows.length || 1;

/**
 * How tall a block is in the list, in lines: one for each accessory and a
 * lower one for the name of a device that has several, or one for a device
 * that is no accessory.
 */
export function linesIn(block: Block): number {
  const count = thingsIn(block).length;
  return count > 1 ? count + 0.6 : 1;
}

/**
 * Blocks in `count` columns of about the same height, read down the first
 * column and then down the next. Only the blocks decide, never what is open,
 * so nothing changes its column while somebody works on it. `weight`: how
 * tall a block is; a device is never spread over two columns.
 */
export function columnsOf(blocks: Block[], count: number, weight: (block: Block) => number = cardWeight): Block[][] {
  if (count <= 1 || blocks.length <= 1) {
    return [blocks];
  }
  const total = blocks.reduce((sum, block) => sum + weight(block), 0);
  const columns: Block[][] = [];
  let column: Block[] = [];
  let height = 0;
  let done = 0;
  for (const block of blocks) {
    const share = (total - done) / (count - columns.length);
    if (column.length > 0 && columns.length < count - 1 && height + weight(block) / 2 > share) {
      columns.push(column);
      done += height;
      column = [];
      height = 0;
    }
    column.push(block);
    height += weight(block);
  }
  columns.push(column);
  return columns;
}

/**
 * What a search found a thing by, where the line it is on doesn't show it: the
 * first of `more` with a word of the query that nothing in `shown` has. So
 * that nobody wonders why a line is still there.
 */
export function foundBy(query: string, shown: string[], more: string[]): string | undefined {
  const seen = fold(shown.join('\n'));
  const words = fold(query).split(/\s+/).filter((word) => word && !seen.includes(word));
  return words.length === 0 ? undefined : more.find((text) => words.some((word) => fold(text).includes(word)));
}

/** Which key of its device a thing is, counted from 1 as on the wall; 0 if none. */
export function keyNumber(block: Block, thing: Thing): number {
  return block.keys.indexOf(thing) + 1;
}

/** `3 hours`, as a number and a unit, for how long ago something was. */
export function agoOf(at: number, now: number): { n: number; unit: 'minute' | 'hour' | 'day' } {
  // seconds as well as milliseconds
  const then = at < 1e11 ? at * 1000 : at;
  const minutes = Math.max(1, Math.round((now - then) / 60000));
  if (minutes < 60) {
    return { n: minutes, unit: 'minute' };
  }
  const hours = Math.round(minutes / 60);
  return hours < 48 ? { n: hours, unit: 'hour' } : { n: Math.round(hours / 24), unit: 'day' };
}
