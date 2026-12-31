// What the changes on the page come to: which accessories arrive in the Home
// app, which leave, and which of those that are there already lose their
// automations and scenes.
//
// What is there already is what Homebridge has stored, where the Homebridge UI
// can tell. Where it can't, the settings as they were when the page was opened
// are taken for it, which is right as long as Homebridge was restarted after
// they were saved.
//
// With Matter an accessory is in the Home app by one way or the other. Going
// from one to the other makes a new accessory of it there, which costs it its
// room as well: that is counted by itself, and said once for all of them.
import { missingInMatter } from '../../../src/model/matter.js';
import { PLATFORM_NAME, type Settings } from '../../../src/model/settings.js';
import { thingsOf, type Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import type { StoredThing } from '../api.js';
import { isSplit } from './edit.js';

/** A bridge's devices, as far as they are known. */
export interface Home {
  id: string;
  devices: WireDevice[];
}

export interface Broken {
  id: string;
  name: string;
  /** `kind`: it becomes something else. `gone`: it leaves HomeKit. */
  why: 'kind' | 'gone';
}

export interface Changes {
  /** The settings differ from those on disk. */
  dirty: boolean;
  bridgesAdded: number;
  bridgesRemoved: number;
  /** Accessories that weren't in HomeKit and will be. */
  arriving: number;
  renamed: number;
  /** Accessories that are in HomeKit now and won't be the same after. */
  broken: Broken[];
  /** Accessories that leave HomeKit for Matter, and those that come back. Either way they are new to the Home app. */
  toMatter: number;
  toHomeKit: number;
}

/** How the accessories stand with Matter, by Homebridge's word. */
export interface Move {
  /** The ids of those over Matter that HomeKit doesn't have as well. */
  over: readonly string[];
  /** Matter will be there at the next start of Homebridge, as far as anybody can tell. */
  able: boolean;
}

/**
 * Whether the Home app would take a thing for something else than it was: a
 * thing that changes its kind is a new service there. Only what a setting can
 * change counts, which is its type and what a reading is shown as. A reading
 * that only one of the two has is no change of kind: the plugin remembers
 * every reading a sensor ever told, while a bridge that just started lists
 * only those it has heard again.
 */
export function kindDiffers(old: Thing, thing: Thing): boolean {
  if (old.type !== thing.type) {
    return true;
  }
  const kinds = new Map((old.readings ?? []).map((r) => [`${r.ep}/${r.attr}`, r.kind]));
  return (thing.readings ?? []).some((r) => {
    const before = kinds.get(`${r.ep}/${r.attr}`);
    return before !== undefined && before !== r.kind;
  });
}

/**
 * Whether a thing was made of a device whose readings or keys are accessories
 * of their own, by the shape of its id (things.ts). Undefined for what is the
 * same either way.
 */
function madeSplit(thing: Thing): boolean | undefined {
  const parts = thing.id.split('/').length;
  return thing.type === 'sensor' ? parts === 3 : thing.type === 'buttons' ? parts === 2 : undefined;
}

const same = (id: string) => id.toUpperCase();
const ids = (settings: Settings | undefined) => new Set((settings?.bridges ?? []).map((b) => same(b.id)));

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

/**
 * The plugin's accessories out of what Homebridge has stored, each with the
 * thing it was made from. Only what the page compares is asked of a thing: an
 * earlier version of the plugin may have left members out that are known
 * today, and a later one may have added some. Undefined if the list can't be
 * read, or if an accessory of the plugin has no thing: then it says too little
 * to go by.
 */
export function storedOf(list: unknown): StoredThing[] | undefined {
  if (!Array.isArray(list)) {
    return undefined;
  }
  const result: StoredThing[] = [];
  for (const one of list as unknown[]) {
    if (!isRecord(one) || one.platform !== PLATFORM_NAME) {
      continue;
    }
    const context = isRecord(one.context) ? one.context : {};
    const { thing } = context;
    if (!isRecord(thing) || typeof thing.id !== 'string' || !thing.id || typeof thing.type !== 'string') {
      return undefined;
    }
    const name = [thing.name, one.displayName].find((text) => typeof text === 'string' && text !== '');
    const readings = Array.isArray(thing.readings) ? (thing.readings as unknown[]).filter(isRecord) : undefined;
    result.push({
      thing: {
        ...thing,
        name: typeof name === 'string' ? name : thing.id,
        device: typeof thing.device === 'string' ? thing.device : thing.id.split('/')[0],
        choices: Array.isArray(thing.choices) ? thing.choices : [],
        readings,
      } as unknown as Thing,
      ...(typeof context.bridge === 'string' && context.bridge ? { bridge: context.bridge } : {}),
    });
  }
  return result;
}

/**
 * The accessories HomeKit has by now, by id. `stored` is what Homebridge says
 * it has. Without it: those of bridges that were in the saved settings, since
 * whatever a bridge added on this visit brings is new, and nobody has an
 * automation with it yet.
 */
export function existing(saved: Settings | undefined, homes: Home[], stored?: StoredThing[]): Map<string, Thing> {
  if (stored) {
    return new Map(stored.map((one) => [one.thing.id, one.thing]));
  }
  const known = ids(saved);
  const result = new Map<string, Thing>();
  for (const home of homes) {
    if (!saved || !known.has(same(home.id))) {
      continue;
    }
    for (const thing of thingsOf(home.devices, saved)) {
      if (!thing.hidden) {
        result.set(thing.id, thing);
      }
    }
  }
  return result;
}

/** How many accessories of each bridge the Home app has, by the bridge's id in capitals. */
export function countsByBridge(stored: StoredThing[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { bridge } of stored) {
    if (bridge) {
      counts.set(same(bridge), (counts.get(same(bridge)) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * `stored` is what the Home app has, in HomeKit or over Matter; `move` says
 * which of it is over Matter. Without `move` nobody can tell, and the saved
 * settings are taken to be in effect.
 */
export function changesOf(saved: Settings | undefined, now: Settings, homes: Home[], stored?: StoredThing[], move?: Move): Changes {
  const before = existing(saved, homes, stored);
  const over = new Set(move?.over ?? []);
  const fits = (thing: Thing) => missingInMatter(thing).length === 0;
  const isOver = (old: Thing) => (move ? over.has(old.id) : saved?.matter === true && fits(old));
  const willBeOver = (thing: Thing) => now.matter === true && (move?.able ?? true) && fits(thing);
  const was = ids(saved);
  const is = ids(now);
  const after = new Map<string, Thing>();
  /** Things the settings keep out of HomeKit. */
  const hidden = new Set<string>();
  /** Devices that are known now, and are something, on a bridge of the settings. */
  const here = new Set<string>();
  for (const home of homes) {
    if (is.has(same(home.id))) {
      for (const thing of thingsOf(home.devices, now)) {
        here.add(thing.device);
        if (thing.hidden) {
          hidden.add(thing.id);
        } else {
          after.set(thing.id, thing);
        }
      }
    }
  }

  // An accessory Homebridge has stored and the page can't find isn't gone for
  // that. Its bridge may not have answered, with nothing known of it from
  // earlier. Its device may have been removed at the bridge, and then the
  // plugin keeps the accessory for a week whatever the settings say. Or the
  // bridge hasn't heard that reading again since it started, which the plugin
  // remembers all the same. It leaves only where a setting is the reason: it
  // is kept out, its device is split or joined since, or its bridge is out of
  // the settings.
  const bridgeOf = new Map((stored ?? []).map((one) => [one.thing.id, one.bridge]));
  const leaves = (old: Thing) => {
    if (!stored || hidden.has(old.id)) {
      return true;
    }
    if (here.has(old.device)) {
      const split = madeSplit(old);
      return split !== undefined && split !== isSplit(now, old.device);
    }
    const bridge = bridgeOf.get(old.id);
    return bridge !== undefined && !is.has(same(bridge));
  };

  const broken: Broken[] = [];
  let renamed = 0;
  let toMatter = 0;
  let toHomeKit = 0;
  for (const [id, old] of before) {
    const thing = after.get(id);
    if (!thing) {
      if (leaves(old)) {
        broken.push({ id, name: old.name, why: 'gone' });
      }
    } else if (isOver(old) !== willBeOver(thing)) {
      // new to the Home app whatever else changes about it
      if (isOver(old)) {
        toHomeKit += 1;
      } else {
        toMatter += 1;
      }
    } else if (kindDiffers(old, thing)) {
      broken.push({ id, name: thing.name, why: 'kind' });
    } else if (thing.name !== old.name) {
      renamed += 1;
    }
  }
  let arriving = 0;
  for (const id of after.keys()) {
    if (!before.has(id)) {
      arriving += 1;
    }
  }

  return {
    dirty: saved === undefined ? !isEmpty(now) : plain(saved) !== plain(now),
    bridgesAdded: [...is].filter((id) => !was.has(id)).length,
    bridgesRemoved: [...was].filter((id) => !is.has(id)).length,
    arriving,
    renamed,
    broken,
    toMatter,
    toHomeKit,
  };
}

const byId = (list: { id: string }[] | undefined) =>
  list?.length ? [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) : undefined;

/**
 * Settings as text, the same for all that mean the same: an entry that was
 * taken out and put back is at another place, which is no change to save.
 */
function plain(settings: Settings): string {
  const sorted = (_key: string, value: unknown): unknown =>
    isRecord(value) && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
      : value;
  return JSON.stringify({ ...settings, accessories: byId(settings.accessories), devices: byId(settings.devices) }, sorted);
}

/** Settings nobody has put anything into yet. */
function isEmpty(settings: Settings): boolean {
  return Object.entries(settings).every(
    ([key, value]) => key === 'platform' || key === 'name' || (key === 'bridges' && Array.isArray(value) && value.length === 0),
  );
}
