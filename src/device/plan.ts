// Which commands make a lamp what somebody wants. Pure, for the tests.
//
// HomeKit sends "on" and "50 %" as two wishes at once. Zigbee's Dimmer
// switches a lamp on by itself, so one command does for both, without the
// flash of the old brightness in between.
import type { Ref, Thing } from '../model/things.js';
import { hueOf, levelOf } from '../model/values.js';

export interface LightWish {
  on?: boolean;
  brightness?: number;
  hue?: number;
  sat?: number;
  ct?: number;
  /** The white comes from adaptive lighting, not from a person. */
  adaptive?: boolean;
}

export interface LightNow {
  on: boolean | undefined;
  /** As HomeKit has them, for the half of a colour that isn't sent. */
  hue: number;
  sat: number;
}

export interface Step {
  ref: Ref;
  cmd: string;
  v: number[];
  /** What the bridge will say of it once it is done, by attribute. */
  expect: Record<string, number>;
}

const power = (ref: Ref, on: boolean): Step => ({ ref, cmd: 'Power', v: [on ? 1 : 0], expect: { Power: on ? 1 : 0 } });

/** The same wish in Zigbee's own numbers, 0…254, which are Matter's as well. */
export interface LevelWish {
  on?: boolean;
  level?: number;
  hue?: number;
  sat?: number;
  ct?: number;
  adaptive?: boolean;
}

export function planLight(thing: Thing, wish: LightWish, now: LightNow): Step[] {
  const { brightness, hue, sat, ...rest } = wish;
  const coloured = hue !== undefined || sat !== undefined;
  return planLevels(
    thing,
    {
      ...rest,
      ...(brightness !== undefined ? { level: levelOf(brightness) } : {}),
      ...(coloured ? { hue: hueOf(hue ?? now.hue), sat: levelOf(sat ?? now.sat) } : {}),
    },
    now.on,
  );
}

/** `lit`: whether it is on now. A colour needs both its hue and its saturation. */
export function planLevels(thing: Thing, wish: LevelWish, lit: boolean | undefined): Step[] {
  const { power: key, dimmer, white, colour } = thing;
  if (!key) {
    return [];
  }
  if (wish.on === false || (wish.on === undefined && wish.level === 0)) {
    return [power(key, false)]; // whatever else was wished for would light it again
  }
  const willBeOn = wish.on ?? (lit === true || !!wish.level);
  if (wish.adaptive && !willBeOn) {
    return []; // adaptive lighting goes on in the dark, and must not light it
  }

  const steps: Step[] = [];
  const bright = wish.level && dimmer ? wish.level : undefined;
  const own = !!dimmer && dimmer.dev === key.dev && dimmer.ep === key.ep;
  if (willBeOn && (wish.on === true || lit !== true) && !(own && bright !== undefined)) {
    steps.push(power(key, true));
  }
  if (dimmer && bright !== undefined) {
    steps.push({
      ref: dimmer,
      cmd: 'Dimmer',
      v: [bright],
      expect: own ? { Dimmer: bright, Power: 1 } : { Dimmer: bright },
    });
  }
  const { hue, sat } = wish;
  if (colour && hue !== undefined && sat !== undefined) {
    steps.push({ ref: colour, cmd: 'HueSat', v: [hue, sat], expect: { Hue: hue, Sat: sat, ColorMode: 0 } });
  } else if (white && wish.ct !== undefined) {
    const ct = Math.round(Math.min(white.max, Math.max(white.min, wish.ct)));
    steps.push({ ref: white, cmd: 'CT', v: [ct], expect: { CT: ct, ColorMode: 2 } });
  }
  return steps;
}
