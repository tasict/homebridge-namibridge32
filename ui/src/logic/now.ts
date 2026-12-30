// How an accessory is at this moment, told as HomeKit is told: by the rules
// the plugin itself goes by (src/bridge/home.ts), so that this page, the Home
// app and the bridge's own page agree.
import type { Away, BridgeHome } from '../../../src/bridge/home.js';
import type { Reading, ReadingKind, Thing } from '../../../src/model/things.js';
import { openOf, percentOf } from '../../../src/model/values.js';

export interface ReadingNow {
  kind: ReadingKind;
  /** As the bridge has it: degrees, percent, lux, ppm, or 0 and 1. Undefined while nobody knows. */
  value: number | undefined;
  /** Its place on the device, where that has several of the same. */
  name?: string;
}

export interface Now {
  /**
   * Why it shows No Response in the Home app: see `Away`, and `unheard` when
   * the device is there but hasn't said how it is since the bridge started.
   */
  why?: Away | 'unheard';
  /** A light, a key, a socket, a fan. */
  on?: boolean;
  /** In percent, of a light that can be dimmed; also while it is off. */
  level?: number;
  /** A lamp whose wall switch is off, so that it has no power. It counts as off. */
  cut?: true;
  /** How far a curtain is open, in percent. */
  open?: number;
  readings?: ReadingNow[];
  /** In percent. */
  battery?: number;
  /** When the device was last heard, in milliseconds. */
  seen?: number;
}

function readingNow(home: BridgeHome, { dev, ep, attr, kind, name, dark }: Reading): ReadingNow {
  let value = home.value({ dev, ep }, attr);
  if (value && dark) {
    const light = home.value({ dev, ep: dark.ep }, dark.attr);
    value = light === undefined ? undefined : light <= dark.max ? value : 0;
  }
  return { kind, value, ...(name ? { name } : {}) };
}

export function nowOf(thing: Thing, home: BridgeHome): Now {
  const device = home.live.get(thing.device);
  const now: Now = {};
  if (typeof device?.battery === 'number') {
    now.battery = device.battery;
  }
  if (device?.seen) {
    now.seen = device.seen * 1000;
  }
  // What a wall switch turns on and off is as the switch is
  const why = home.away((thing.power ?? thing.cover)?.dev ?? thing.device);
  if (why) {
    return { ...now, why };
  }
  let known = true;
  if (thing.power) {
    const power = home.value(thing.power, 'Power');
    known = power !== undefined;
    if (known) {
      now.on = power !== 0;
    }
    const level = thing.dimmer && home.value(thing.dimmer, 'Dimmer');
    if (level !== undefined) {
      now.level = percentOf(level);
    }
    if (device?.power) {
      now.cut = true;
    }
  } else if (thing.cover) {
    const closed = home.value(thing.cover, 'CurrentPositionLiftPercentage');
    known = closed !== undefined;
    if (closed !== undefined) {
      now.open = openOf(closed);
    }
  } else if (thing.readings) {
    now.readings = thing.readings.map((reading) => readingNow(home, reading));
    known = now.readings.some((reading) => reading.value !== undefined);
  }
  return known ? now : { ...now, why: 'unheard' };
}
