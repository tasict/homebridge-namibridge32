// Changes to the plugin's settings, as the page makes them.
//
// Every function takes settings and gives new ones back; nothing is changed in
// place. The rules they keep:
// - Only what differs from the defaults is written. Whether a value is the
//   default isn't decided here: thingsOf() is asked whether leaving it out
//   comes to the same, so that the page and the plugin can't disagree.
// - A change to one accessory never moves it into or out of HomeKit by the
//   way, which could happen as its entry comes or goes while `addNew` is off.
// - Entries of things that can't be seen now (their bridge is away) and keys
//   this page doesn't know stay as they are.
import type { AccessorySetting, BridgeSetting, DeviceSetting, Settings, Show } from '../../../src/model/settings.js';
import { thingsOf, type Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import { isOn } from './matter.js';

/** What can be asked of one accessory. `null` means: as it would be by itself. */
export interface Edit {
  name?: string | null;
  show?: Show | null;
  white?: [number, number] | null;
  colour?: boolean | null;
  power?: string | null;
  /** Up to how many lux a sensor tells of somebody; `true` for the usual limit, or for what the sensor itself calls dark. */
  dark?: true | number | null;
  /** In HomeKit or not. Left out: as it is now. */
  visible?: boolean;
}

const FIELDS = ['name', 'show', 'white', 'colour', 'power', 'dark'] as const;

const sameList = (a: Thing[], b: Thing[]) => JSON.stringify(a) === JSON.stringify(b);

/** The settings with one accessory's entry put in, taken out or replaced. */
function withEntry(settings: Settings, id: string, entry: AccessorySetting | undefined): Settings {
  const list = settings.accessories ?? [];
  const at = list.findIndex((a) => a.id === id);
  // an entry with nothing but its id says nothing
  const keep = entry && Object.keys(entry).some((key) => key !== 'id') ? entry : undefined;
  const next = keep
    ? at < 0
      ? [...list, keep]
      : list.map((a, index) => (index === at ? keep : a))
    : list.filter((_, index) => index !== at);
  const rest = without(settings, 'accessories');
  return next.length > 0 ? { ...rest, accessories: next } : rest;
}

function without<T extends object>(entry: T, key: string): T {
  const copy = { ...entry } as Record<string, unknown>;
  delete copy[key];
  return copy as T;
}

/**
 * Changes one accessory of the bridge that has `devices`. Asking for what is
 * there already changes nothing, and gives the same settings back.
 */
export function editAccessory(settings: Settings, devices: WireDevice[], id: string, edit: Edit): Settings {
  const before = thingsOf(devices, settings).find((thing) => thing.id === id);
  if (!before) {
    return settings;
  }
  const visible = edit.visible ?? !before.hidden;
  const old = settings.accessories?.find((a) => a.id === id);
  let entry: AccessorySetting = { ...(old ?? { id }) };

  const touched: string[] = [];
  for (const field of FIELDS) {
    if (!(field in edit) || edit[field] === undefined) {
      continue;
    }
    touched.push(field);
    let value = field === 'name' ? (edit.name ?? '').trim() || null : edit[field];
    if (field === 'dark' && typeof value === 'number' && !Number.isFinite(value)) {
      value = true; // nothing a config file can hold
    }
    entry = value === null ? without(entry, field) : { ...entry, [field]: value };
  }

  // Which of the touched values say more than the default? While asking,
  // `hide` is spelled out, so that an entry about to disappear can't take the
  // accessory out of HomeKit and make every answer "it differs".
  entry = { ...entry, hide: !visible };
  const things = (one: AccessorySetting) => thingsOf(devices, withEntry(settings, id, one));
  if (touched.includes('dark') && typeof entry.dark === 'number') {
    // `true` is the usual limit: a number that comes to the same isn't written
    const usual: AccessorySetting = { ...entry, dark: true };
    if (sameList(things(entry), things(usual))) {
      entry = usual;
    }
  }
  for (const field of touched) {
    if (!(field in entry)) {
      continue;
    }
    const lean = without(entry, field);
    if (sameList(things(entry), things(lean))) {
      entry = lean;
    }
  }

  // And `hide` itself: only where the accessory wouldn't be so by itself.
  const lean = without(entry, 'hide');
  const leanSettings = withEntry(settings, id, lean);
  const asItFalls = thingsOf(devices, leanSettings).find((thing) => thing.id === id);
  const next = asItFalls && !asItFalls.hidden === visible ? leanSettings : withEntry(settings, id, entry);
  return JSON.stringify(next) === JSON.stringify(settings) ? settings : next;
}

/** The devices that have the thing `id`, out of several bridges'. */
export function listOf(lists: WireDevice[][], id: string): WireDevice[] | undefined {
  const ieee = id.split('/')[0];
  return lists.find((devices) => devices.some((device) => device.ieee === ieee));
}

/** The same change to many accessories, of any bridge. */
export function editMany(settings: Settings, lists: WireDevice[][], ids: string[], edit: Edit): Settings {
  return ids.reduce((result, id) => {
    const devices = listOf(lists, id);
    return devices ? editAccessory(result, devices, id, edit) : result;
  }, settings);
}

/** Whether a device's readings or keys can be accessories of their own. */
export function canSplit(device: WireDevice): boolean {
  const count = (split: boolean) => thingsOf([device], { devices: [{ id: device.ieee, split }] }).length;
  return count(true) > count(false);
}

export function isSplit(settings: Settings, ieee: string): boolean {
  return !!settings.devices?.find((d) => d.id === ieee)?.split;
}

/**
 * Every reading or key an accessory of its own, or all in one. Entries of the
 * accessories that go away with it are kept: they count again when it is
 * turned back.
 */
export function setSplit(settings: Settings, ieee: string, split: boolean): Settings {
  const list = settings.devices ?? [];
  const old = list.find((d) => d.id === ieee);
  if (!!old?.split === split) {
    return settings;
  }
  const entry: DeviceSetting = split ? { ...(old ?? { id: ieee }), split: true } : without(old ?? { id: ieee }, 'split');
  const keep = Object.keys(entry).some((key) => key !== 'id');
  const next = keep
    ? old
      ? list.map((d) => (d === old ? entry : d))
      : [...list, entry]
    : list.filter((d) => d !== old);
  const rest = without(settings, 'devices');
  return next.length > 0 ? { ...rest, devices: next } : rest;
}

/**
 * Whether devices that join later get into HomeKit by themselves. What is in
 * HomeKit now, and what isn't, stays exactly so: accessories that would come
 * or go with the switch get an entry that holds them where they are.
 */
export function setAddNew(settings: Settings, lists: WireDevice[][], addNew: boolean): Settings {
  if ((settings.addNew !== false) === addNew) {
    return settings;
  }
  const rest = without(settings, 'addNew');
  let next: Settings = addNew ? rest : { ...rest, addNew: false };
  for (const devices of lists) {
    for (const thing of thingsOf(devices, settings)) {
      next = editAccessory(next, devices, thing.id, { visible: !thing.hidden });
    }
  }
  return next;
}

/**
 * Whether temperature and humidity are kept for the Eve app. Only that they
 * are is written; what was kept so far is the plugin's to keep or drop.
 */
export function setHistory(settings: Settings, history: boolean): Settings {
  if ((settings.history === true) === history) {
    return settings;
  }
  const rest = without(settings, 'history');
  return history ? { ...rest, history: true } : rest;
}

/**
 * All accessories over Matter, or all in HomeKit. Where the plugin runs on a
 * bridge of its own, Matter is turned on for that bridge with it; whatever
 * else is said of the bridge, a port of its Matter included, is kept.
 *
 * Going back leaves Matter on for the bridge: the plugin needs it at the next
 * start to take its accessories out of Matter. Only where they never got
 * there, since the saved settings didn't ask for it and nothing is `over`,
 * the bridge is put back as it was saved, and nothing is left to save.
 */
export function setMatter(settings: Settings, on: boolean, saved?: Settings, over = false): Settings {
  const bridge = settings._bridge;
  if ((settings.matter === true) === on && (!on || !bridge || isOn(bridge.matter))) {
    return settings;
  }
  const rest = without(settings, 'matter');
  const next: Settings = on ? { ...rest, matter: true } : rest;
  if (!bridge) {
    return next;
  }
  if (on) {
    const before = bridge.matter;
    return isOn(before) ? next : { ...next, _bridge: { ...bridge, matter: { ...(typeof before === 'object' ? before : {}), enabled: true } } };
  }
  if (over || saved?.matter === true) {
    return next;
  }
  const was = saved?._bridge;
  return { ...next, _bridge: was && 'matter' in was ? { ...bridge, matter: was.matter } : without(bridge, 'matter') };
}

/**
 * Puts a bridge into the settings, or brings the one with this id up to date.
 * It was added to be used, so with `addNew` off its accessories get in all the
 * same, except those that would be left out anyway.
 */
export function addBridge(settings: Settings, bridge: BridgeSetting, devices: WireDevice[] = []): Settings {
  const list = settings.bridges ?? [];
  const old = list.find((b) => b.id === bridge.id);
  const entry = clean({ ...old, ...bridge });
  let next: Settings = { ...settings, bridges: old ? list.map((b) => (b === old ? entry : b)) : [...list, entry] };
  if (!old && settings.addNew === false) {
    for (const thing of thingsOf(devices, { ...next, addNew: true })) {
      next = editAccessory(next, devices, thing.id, { visible: !thing.hidden });
    }
  }
  return next;
}

function clean(bridge: BridgeSetting): BridgeSetting {
  let entry = bridge;
  for (const key of ['name', 'password'] as const) {
    if (!entry[key]) {
      entry = without(entry, key);
    }
  }
  return entry;
}

/** A new address, name or password for a bridge. An empty one is taken out. */
export function updateBridge(settings: Settings, id: string, change: Partial<Omit<BridgeSetting, 'id'>>): Settings {
  const list = settings.bridges ?? [];
  const old = list.find((b) => b.id === id);
  if (!old) {
    return settings;
  }
  const entry = clean({ ...old, ...change });
  return JSON.stringify(entry) === JSON.stringify(old)
    ? settings
    : { ...settings, bridges: list.map((b) => (b === old ? entry : b)) };
}

/**
 * Takes a bridge out. What was said about its accessories stays, for the day
 * it is added again, and because a `uuid` among it can't be made up anew.
 */
export function removeBridge(settings: Settings, id: string): Settings {
  const list = settings.bridges ?? [];
  const next = list.filter((b) => b.id !== id);
  if (next.length === list.length) {
    return settings;
  }
  // An empty list, not none: only so the plugin knows that this was meant,
  // and lets go of the accessories
  return { ...settings, bridges: next };
}

/** The keys that can turn a lamp on and off instead of the lamp itself. */
export function keysFor(things: Thing[], lamp: Thing): Thing[] {
  return things.filter((thing) => thing.id !== lamp.id && /^[0-9A-F]{16}\/\d+$/i.test(thing.id) && thing.choices.includes('light'));
}

/** A thing as it would be had nobody said anything about it. */
export function plainOf(settings: Settings, devices: WireDevice[], id: string): Thing | undefined {
  const { accessories, ...rest } = settings;
  const others = (accessories ?? []).filter((a) => a.id !== id);
  return thingsOf(devices, { ...rest, accessories: others }).find((thing) => thing.id === id);
}

/** Kelvin for people, mired for lamps; the same sum both ways. */
export const whiteOf = (value: number) => Math.round(1e6 / value);
