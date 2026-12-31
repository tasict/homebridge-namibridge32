// What a thing is over Matter, and which things can't be there. Pure, and used
// by the plugin and by its settings page alike, as things.ts is.
import type { Reading, ReadingKind, Ref, Thing } from './things.js';

/** The first Homebridge whose Matter has what the plugin needs. */
export const MATTER_HOMEBRIDGE = '2.5.1';

/** An endpoint of a Matter accessory. */
export interface MatterPart {
  /** Never changes: it is what the part is known by. */
  id: string;
  name: string;
  reading?: Reading;
  button?: Ref;
}

/**
 * To Matter, carbon dioxide is a part of the quality of the air, which is a
 * device of its own kind. The plugin doesn't make one yet.
 */
const MISSING: ReadonlySet<ReadingKind> = new Set(['co2']);

/** What Matter has and Apple doesn't name among what the Home app supports. */
const UNLISTED: ReadonlySet<ReadingKind> = new Set(['leak', 'smoke', 'co']);

/**
 * Why a thing can't be in Matter: the readings the plugin doesn't bring there. It then
 * stays in HomeKit as a whole, since half a sensor in either place helps nobody.
 */
export function missingInMatter({ readings }: Pick<Thing, 'readings'>): ReadingKind[] {
  return [...new Set((readings ?? []).map((r) => r.kind).filter((kind) => MISSING.has(kind)))];
}

/** What of a thing the Home app may not show over Matter, by Apple's own list. */
export function unlistedByApple({ type, readings }: Pick<Thing, 'type' | 'readings'>): Array<ReadingKind | 'fan' | 'remote'> {
  if (type === 'buttons') {
    return ['remote'];
  }
  return type === 'fan' ? ['fan'] : [...new Set((readings ?? []).map((r) => r.kind).filter((kind) => UNLISTED.has(kind)))];
}

/** The parts of a thing that is several in one; none for a thing that is just itself. */
export function matterParts(thing: Thing): MatterPart[] {
  const { name, readings = [], buttons = [] } = thing;
  const parts: MatterPart[] = [
    ...readings.map((reading) => ({
      id: `${reading.attr}-${reading.ep}`,
      name: reading.name ? `${name} ${reading.name}` : name,
      reading,
    })),
    ...buttons.map((button, index) => ({ id: `button-${button.ep}`, name: `${name} ${index + 1}`, button })),
  ];
  return parts.length > 1 ? parts : [];
}
