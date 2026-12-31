// What a home's devices are in HomeKit.
//
// thingsOf() is the one place that decides it, for the plugin and for its
// settings page alike, so that the page shows what will be there. It is pure:
// the devices as a bridge tells them and the settings in, a list out.
//
// Its rules, for those who change them:
// - A key, a socket, a lamp and a curtain is an accessory each: the keys of
//   one wall switch often light different rooms, and HomeKit gives rooms to
//   accessories.
// - What only measures, and a remote with all its keys, is one accessory per
//   device, unless its setting says `split`.
// - The default never goes by a device's name: somebody may change that at any
//   time, and a service that changes its kind loses its automations.
import type { AccessorySetting, Settings, Show } from './settings.js';
import type { WireDevice, WireEndpoint } from './wire.js';

/** An endpoint of a device: where values come from and commands go to. */
export interface Ref {
  dev: string;
  ep: number;
}

export type ReadingKind =
  'temperature' | 'humidity' | 'contact' | 'motion' | 'occupancy' | 'leak' | 'smoke' | 'co' | 'co2' | 'light';

export interface Reading extends Ref {
  kind: ReadingKind;
  attr: string;
  /** Its place on the device, where that has several of the same. */
  name?: string;
  /**
   * Tells its service from others of the accessory, on a device with several
   * endpoints. Never depends on what was heard so far, since it is part of
   * what HomeKit knows the service by.
   */
  subtype?: string;
  /** It counts only while this value of the same device is no more than `max`. */
  dark?: { ep: number; attr: string; max: number };
}

export type ThingType = 'light' | 'switch' | 'outlet' | 'fan' | 'curtain' | 'buttons' | 'sensor';

/** One accessory in HomeKit. */
export interface Thing {
  /** `<ieee>/<ep>`, `<ieee>`, or `<ieee>/<ep>/<reading>`. Never changes. */
  id: string;
  /** The device it is named after and belongs to on the settings page. */
  device: string;
  name: string;
  type: ThingType;
  /** What else it can be shown as, itself included; empty without a choice. */
  choices: Show[];
  /** Why it is not in HomeKit. `key`: a lamp has this key as its switch. */
  hidden?: 'setting' | 'key' | 'new';
  /** What switches it. For a lamp behind a wall switch, the wall switch. */
  power?: Ref;
  dimmer?: Ref;
  white?: Ref & { min: number; max: number };
  colour?: Ref;
  cover?: Ref;
  buttons?: Ref[];
  readings?: Reading[];
  /**
   * Set where a motion or presence sensor knows how light it is, so that it
   * can be told to count only in the dark. `measured`: in lux. `told`: it says
   * dark or bright and nothing in between.
   */
  light?: 'measured' | 'told';
  /** What it says is kept for the Eve app. */
  history?: true;
  /** The device whose battery it shows. */
  battery?: string;
  /** The HomeKit accessory it has to be, in the place of one of its own. */
  uuid?: string;
}

const ON_OFF = 6;
const LEVEL = 8;
const COVERING = 258;
const COLOUR = 768;
const ELECTRICAL = 2820;
const METERING = 1794;

/** Zigbee device types that press rather than switch. */
const CONTROLLERS = new Set([0x0000, 0x0001, 0x0004, 0x0005, 0x0006, 0x0103, 0x0104, 0x0105, 0x0800, 0x0810, 0x0820, 0x0830]);
/** Zigbee device types of lamps for white only. */
const WHITE_ONLY = new Set([0x010c, 0x0220]);

/** What HomeKit takes for a lamp's white when the lamp doesn't say: 6500 to 2000 K. */
export const WHITE_RANGE: readonly [number, number] = [153, 500];

const READINGS: ReadonlyArray<readonly [attr: string, kind: ReadingKind]> = [
  ['Temperature', 'temperature'],
  ['LocalTemperature', 'temperature'],
  ['Humidity', 'humidity'],
  ['Contact', 'contact'],
  ['Occupancy', 'motion'],
  ['Water', 'leak'],
  ['Fire', 'smoke'],
  ['CO', 'co'],
  ['CO2', 'co2'],
  ['Lux', 'light'],
];

/** What alarm sensors watch, by their zone type. */
const ZONES: Readonly<Record<number, string>> = {
  0x000d: 'Occupancy',
  0x0015: 'Contact',
  0x0028: 'Fire',
  0x002a: 'Water',
  0x002b: 'CO',
};
const ALARM = 1280;
const TEMPERATURE = 1026;
const HUMIDITY = 1029;
const OCCUPANCY = 1030;
const TEMPERATURE_SENSOR = 0x0302;
const OCCUPANCY_SENSOR = 0x0107;
const ILLUMINANCE = 1024;

/** Up to so many lux it is dark, if the settings don't say how many. */
export const DARK_LUX = 10;

const serves = (ep: WireEndpoint, cluster: number) => !!ep.in?.includes(cluster);
const sends = (ep: WireEndpoint, cluster: number) => !!ep.out?.includes(cluster);

/** Endpoint 242 and its like belong to the radio, not to a person. */
const real = (ep: WireEndpoint) => ep.id <= 240;

/** What people are warned of. Such a sensor may say nothing at all until it happens. */
const ALARMS = new Set(['Water', 'Fire', 'CO']);

/** Whether `attr` is the alarm that a sensor is there for. */
export function isAlarm(device: WireDevice, ep: WireEndpoint, attr: string): boolean {
  return ALARMS.has(attr) && device.zone !== undefined && ZONES[device.zone] === attr && serves(ep, ALARM);
}

/** Whether the bridge knows enough of a device to say what it is. */
export function isKnown(device: WireDevice): boolean {
  const beingAsked = device.ready === false && !!device.step && !device.asleep;
  return (
    device.eps.length > 0 &&
    !beingAsked &&
    device.eps.every((ep) => ep.in !== undefined || ep.out !== undefined)
  );
}

function isRemote(device: WireDevice): boolean {
  return device.eps.some(
    (ep) =>
      (ep.device !== undefined && CONTROLLERS.has(ep.device)) ||
      (!!device.sleepy && sends(ep, ON_OFF) && !serves(ep, ON_OFF)),
  );
}

function canColour(device: WireDevice, ep: WireEndpoint): boolean {
  if (!serves(ep, COLOUR) || (ep.device !== undefined && WHITE_ONLY.has(ep.device))) {
    return false;
  }
  // Tuya's lamps give the same device type to all; the model tells.
  return !/^TS0502/.test(device.model ?? '');
}

function canWhite(device: WireDevice, ep: WireEndpoint): boolean {
  // TS0503 is red, green and blue alone
  return serves(ep, COLOUR) && !/^TS0503/.test(device.model ?? '');
}

export function deviceName(device: WireDevice): string {
  return device.name || `${device.model || 'Zigbee'} ${device.ieee.slice(-4)}`;
}

function keyName(device: WireDevice, ep: WireEndpoint, index: number, count: number): string {
  return ep.name || (count > 1 ? `${deviceName(device)} ${index + 1}` : deviceName(device));
}

const idOf = (ref: Ref) => `${ref.dev}/${ref.ep}`;

export function parseRef(text: string | undefined): Ref | undefined {
  const match = /^([0-9A-Fa-f]{16})\/(\d{1,3})$/.exec(text ?? '');
  return match ? { dev: match[1].toUpperCase(), ep: Number(match[2]) } : undefined;
}

/** A device's keys, sockets, lamps and curtains. */
function outputs(device: WireDevice): Thing[] {
  const eps = device.eps.filter((ep) => real(ep) && (serves(ep, ON_OFF) || serves(ep, COVERING)));
  return eps.map((ep, index) => {
    const ref: Ref = { dev: device.ieee, ep: ep.id };
    const thing: Thing = {
      id: idOf(ref),
      device: device.ieee,
      name: keyName(device, ep, index, eps.length),
      type: 'switch',
      choices: [],
    };
    if (serves(ep, COVERING)) {
      return { ...thing, type: 'curtain', cover: ref };
    }
    thing.power = ref;
    if (serves(ep, LEVEL) || serves(ep, COLOUR)) {
      thing.type = 'light';
      thing.dimmer = ref;
      if (canWhite(device, ep)) {
        thing.white = { ...ref, min: WHITE_RANGE[0], max: WHITE_RANGE[1] };
      }
      if (canColour(device, ep)) {
        thing.colour = ref;
      }
      return thing;
    }
    thing.type = serves(ep, ELECTRICAL) || serves(ep, METERING) ? 'outlet' : 'switch';
    thing.choices = ['switch', 'light', 'outlet', 'fan'];
    return thing;
  });
}

function remotes(device: WireDevice, split: boolean): Thing[] {
  const eps = device.eps.filter(
    (ep) => real(ep) && (sends(ep, ON_OFF) || sends(ep, 5) || serves(ep, ON_OFF) || serves(ep, 18) || serves(ep, 1)),
  );
  if (eps.length === 0) {
    return [];
  }
  const base = { device: device.ieee, type: 'buttons' as const, choices: [], battery: batteryOf(device) };
  if (split) {
    return eps.map((ep, index) => {
      const ref = { dev: device.ieee, ep: ep.id };
      return { ...base, id: idOf(ref), name: keyName(device, ep, index, eps.length), buttons: [ref] };
    });
  }
  return [
    { ...base, id: device.ieee, name: deviceName(device), buttons: eps.map((ep) => ({ dev: device.ieee, ep: ep.id })) },
  ];
}

/**
 * What a sensor will say though it hasn't yet. A leak sensor may be silent for
 * weeks, and one nobody has heard must not be missing without a word.
 */
function promised(device: WireDevice, ep: WireEndpoint): string[] {
  const attrs: string[] = [];
  if (device.zone !== undefined && ZONES[device.zone] && serves(ep, ALARM)) {
    attrs.push(ZONES[device.zone]);
  }
  // Other devices have these for their own use, and never fill them
  if (ep.device === TEMPERATURE_SENSOR || device.ble) {
    if (serves(ep, TEMPERATURE)) {
      attrs.push('Temperature');
    }
    if (serves(ep, HUMIDITY)) {
      attrs.push('Humidity');
    }
  }
  if (ep.device === OCCUPANCY_SENSOR && serves(ep, OCCUPANCY)) {
    attrs.push('Occupancy');
  }
  return attrs;
}

interface Light {
  ep: number;
  attr: 'Lux' | 'Illuminance';
  how: NonNullable<Thing['light']>;
}

/** Where a device says how light it is, if it does. */
function lightOf(device: WireDevice): Light | undefined {
  const eps = device.eps.filter(real);
  for (const attr of ['Lux', 'Illuminance'] as const) {
    const ep = eps.find((e) => typeof e.values?.[attr] === 'number');
    if (ep) {
      // 0 for dark and 255 for bright, which would be 1 lux
      return { ep: ep.id, attr, how: device.model === 'SNZB-06P' ? 'told' : 'measured' };
    }
  }
  const ep = eps.find((e) => serves(e, ILLUMINANCE));
  return ep && { ep: ep.id, attr: device.ble ? 'Lux' : 'Illuminance', how: 'measured' };
}

/** The value up to which it is dark. Zigbee's own `Illuminance` is 10000 · log10(lux) + 1. */
function darkUpTo(light: Light | undefined, wish: true | number): number {
  if (light?.how === 'told') {
    return 0;
  }
  const lux = typeof wish === 'number' && wish > 0 ? wish : DARK_LUX;
  return light?.attr === 'Lux' ? lux : Math.max(0, Math.round(10_000 * Math.log10(lux) + 1));
}

const watches = (reading: Reading) => reading.kind === 'motion' || reading.kind === 'occupancy';

function sensors(device: WireDevice, split: boolean): Thing[] {
  const readings: Reading[] = [];
  const several = device.eps.filter(real).length > 1;
  for (const [attr, kind] of READINGS) {
    const eps = device.eps.filter(
      (ep) => real(ep) && (typeof ep.values?.[attr] === 'number' || promised(device, ep).includes(attr)),
    );
    for (const ep of eps) {
      if (readings.some((other) => other.ep === ep.id && other.kind === kind)) {
        continue; // a thermostat that says its temperature twice
      }
      readings.push({
        dev: device.ieee,
        ep: ep.id,
        attr,
        // a sensor on mains power that watches a room sees who sits still
        kind: kind === 'motion' && !device.sleepy ? 'occupancy' : kind,
        ...(eps.length > 1 ? { name: ep.name || String(ep.id) } : {}),
        ...(several && !split ? { subtype: `${attr}-${ep.id}` } : {}),
      });
    }
  }
  if (readings.length === 0) {
    return [];
  }
  const base = { device: device.ieee, type: 'sensor' as const, battery: batteryOf(device) };
  const light = lightOf(device)?.how;
  const more = (list: Reading[]): Pick<Thing, 'choices' | 'light'> =>
    list.some(watches) ? { choices: ['motion', 'occupancy'], ...(light ? { light } : {}) } : { choices: [] };
  if (split) {
    // Also where only one is known yet: its id must not change with the next
    return readings.map((reading) => ({
      ...base,
      id: `${device.ieee}/${reading.ep}/${reading.attr}`,
      name: reading.name ? `${deviceName(device)} ${reading.name}` : deviceName(device),
      ...more([reading]),
      readings: [reading],
    }));
  }
  return [{ ...base, id: device.ieee, name: deviceName(device), ...more(readings), readings }];
}

function batteryOf(device: WireDevice): string | undefined {
  return typeof device.battery === 'number' ? device.ieee : undefined;
}

/**
 * The one lamp of a key that has nothing else on it: key and lamp are one
 * light to whoever lives there. With several lamps, or ordinary bulbs beside
 * them, each stays an accessory of its own.
 */
function onlyLampOf(devices: WireDevice[]): Map<string, string> {
  const lamps = new Map<string, string[]>();
  for (const device of devices) {
    if (device.fed?.dev && device.fed.ep) {
      const key = idOf({ dev: device.fed.dev, ep: device.fed.ep });
      lamps.set(key, [...(lamps.get(key) ?? []), device.ieee]);
    }
  }
  const only = new Map<string, string>();
  for (const [key, fed] of lamps) {
    const source = parseRef(key);
    const device = devices.find((d) => d.ieee === source?.dev);
    if (source && device && fed.length === 1 && !device.others?.includes(source.ep)) {
      only.set(fed[0], key);
    }
  }
  return only;
}

function apply(thing: Thing, setting: AccessorySetting | undefined, light: () => Light | undefined): void {
  if (!setting) {
    return;
  }
  if (setting.name) {
    thing.name = setting.name;
  }
  if (setting.uuid) {
    thing.uuid = setting.uuid;
  }
  if (setting.show && thing.choices.includes(setting.show)) {
    if (thing.type === 'sensor') {
      const kind = setting.show as ReadingKind;
      thing.readings = thing.readings?.map((r) => (watches(r) ? { ...r, kind } : r));
    } else {
      thing.type = setting.show as ThingType;
    }
  }
  if (setting.dark === true || typeof setting.dark === 'number') {
    // Without a word about the light nobody knows whether it counts, and it
    // shows no response rather than somebody in broad daylight.
    const { dark: wish } = setting;
    const where = light();
    thing.readings = thing.readings?.map((r) =>
      watches(r) ? { ...r, dark: { ep: where?.ep ?? r.ep, attr: where?.attr ?? 'Lux', max: darkUpTo(where, wish) } } : r,
    );
  }
  if (thing.type === 'light') {
    if (setting.colour === false) {
      delete thing.colour;
    }
    const [min, max] = setting.white ?? [];
    if (thing.white && typeof min === 'number' && typeof max === 'number' && min < max) {
      thing.white = { ...thing.white, min, max };
    }
  }
}

/** Every accessory the devices of one bridge can be, hidden ones included. */
export function thingsOf(devices: WireDevice[], settings: Pick<Settings, 'accessories' | 'devices' | 'addNew' | 'history'>): Thing[] {
  const wishes = new Map((settings.accessories ?? []).map((a) => [a.id, a]));
  const split = new Set((settings.devices ?? []).filter((d) => d.split).map((d) => d.id));

  const things = devices.filter(isKnown).flatMap((device) => {
    if (isRemote(device)) {
      return remotes(device, split.has(device.ieee));
    }
    return [...outputs(device), ...sensors(device, split.has(device.ieee))];
  });

  // Lamps that a key of a wall switch turns on and off
  const byId = new Map(things.map((thing) => [thing.id, thing]));
  const usedKeys = new Set<string>();
  const only = onlyLampOf(devices);
  for (const thing of things) {
    if (thing.type !== 'light' || !thing.power) {
      continue;
    }
    const wish = wishes.get(thing.id)?.power;
    const source = parseRef(wish ?? only.get(thing.device));
    if (source && idOf(source) !== thing.id && byId.get(idOf(source))?.power) {
      thing.power = source;
      usedKeys.add(idOf(source));
    }
  }

  for (const thing of things) {
    const wish = wishes.get(thing.id);
    apply(thing, wish, () => {
      const device = devices.find((d) => d.ieee === thing.device);
      return device && lightOf(device);
    });
    if (settings.history === true && thing.readings?.some((r) => r.kind === 'temperature' || r.kind === 'humidity')) {
      thing.history = true;
    }
    if (wish?.hide === true) {
      thing.hidden = 'setting';
    } else if (wish?.hide !== false && usedKeys.has(thing.id)) {
      thing.hidden = 'key';
    } else if (settings.addNew === false && !wish) {
      thing.hidden = 'new';
    }
  }
  return things;
}

/** Whether a thing shows anything of the devices in `changed`. */
export function touches(thing: Thing, changed: Set<string>): boolean {
  return [thing.device, thing.power?.dev, thing.dimmer?.dev, thing.white?.dev, thing.colour?.dev].some(
    (dev) => dev !== undefined && changed.has(dev),
  );
}
