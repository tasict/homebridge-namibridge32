import { describe, expect, it } from 'vitest';

import { planLight, type LightNow, type LightWish } from '../src/device/plan.js';
import { WhiteWatch } from '../src/hap/white.js';
import { thingsOf } from '../src/model/things.js';
import { COLOUR_LAMP, colourLamp, LAMP, lamp, SWITCH, wallSwitch } from './fake-bridge.js';

const things = thingsOf([lamp(), colourLamp()], {});
const [white, colour] = things;
const behindKey = thingsOf([wallSwitch(), lamp()], { accessories: [{ id: `${LAMP}/1`, power: `${SWITCH}/1` }] }).at(-1)!;
const key = thingsOf([wallSwitch()], { accessories: [{ id: `${SWITCH}/1`, show: 'light' }] })[0];

const plan = (thing: typeof white, wish: LightWish, now: Partial<LightNow> = {}) =>
  planLight(thing, wish, { on: true, hue: 0, sat: 0, ...now }).map((s) => `${s.ref.dev.slice(-2)}/${s.ref.ep} ${s.cmd} ${s.v}`);

describe('planLight', () => {
  it('needs one command for on and a brightness', () => {
    expect(plan(white, { on: true, brightness: 50 }, { on: false })).toEqual(['A3/1 Dimmer 127']);
    expect(plan(white, { brightness: 50 }, { on: false })).toEqual(['A3/1 Dimmer 127']);
    expect(plan(white, { on: true }, { on: false })).toEqual(['A3/1 Power 1']);
  });

  it('switches off and does nothing else', () => {
    expect(plan(white, { on: false, brightness: 50, ct: 200 })).toEqual(['A3/1 Power 0']);
    expect(plan(white, { brightness: 0 })).toEqual(['A3/1 Power 0']);
  });

  it('switches at the key and dims at the lamp', () => {
    expect(plan(behindKey, { on: true, brightness: 50 }, { on: false })).toEqual(['A1/1 Power 1', 'A3/1 Dimmer 127']);
    expect(plan(behindKey, { brightness: 50 }, { on: true })).toEqual(['A3/1 Dimmer 127']);
    expect(plan(behindKey, { on: false })).toEqual(['A1/1 Power 0']);
  });

  it('keeps a white within what the lamp can do', () => {
    expect(plan({ ...white, white: { ...white.white!, min: 250, max: 454 } }, { ct: 160 })).toEqual(['A3/1 CT 250']);
  });

  it('fills in the half of a colour that was not sent', () => {
    expect(plan(colour, { hue: 180 }, { sat: 100 })).toEqual([`A4/11 HueSat 127,254`]);
    expect(plan(colour, { hue: 180, sat: 50, ct: 300 })).toEqual([`A4/11 HueSat 127,127`]);
    expect(COLOUR_LAMP.endsWith('A4')).toBe(true);
  });

  it('never lights a lamp for adaptive lighting', () => {
    expect(plan(white, { ct: 300, adaptive: true }, { on: false })).toEqual([]);
    expect(plan(white, { ct: 300, adaptive: true }, { on: undefined })).toEqual([]);
    expect(plan(white, { ct: 300, adaptive: true }, { on: true })).toEqual(['A3/1 CT 300']);
  });

  it('knows a light that only goes on and off', () => {
    expect(plan(key, { on: true }, { on: false })).toEqual(['A1/1 Power 1']);
  });
});

describe('WhiteWatch', () => {
  const S = 1000;
  it('sees a person choose another white or a colour', () => {
    const watch = new WhiteWatch();
    watch.take({ on: true, ct: 300, mode: 2 }, 0);
    expect(watch.take({ on: true, ct: 305, mode: 2 }, 100 * S).chosen).toBe(false);
    expect(watch.take({ on: true, ct: 400, mode: 2 }, 101 * S).chosen).toBe(true);
    expect(watch.take({ on: true, ct: 400, mode: 0 }, 102 * S).chosen).toBe(true);
    expect(watch.take({ on: true, ct: 400, mode: 0 }, 103 * S).chosen).toBe(false);
  });

  it('takes nothing for a choice after a command or a start', () => {
    const watch = new WhiteWatch();
    watch.take({ on: true, ct: 200, mode: undefined }, 0);
    watch.told(100 * S);
    expect(watch.take({ on: true, ct: 250, mode: undefined }, 102 * S)).toEqual({ lit: false, chosen: false }); // can't do 230
    expect(watch.take({ on: true, ct: 250, mode: undefined }, 200 * S).chosen).toBe(false);
    watch.take({ on: false, ct: 250, mode: undefined }, 201 * S);
    expect(watch.take({ on: true, ct: 370, mode: undefined }, 300 * S)).toEqual({ lit: true, chosen: false });
    expect(watch.take({ on: true, ct: 370, mode: undefined }, 400 * S).chosen).toBe(false);
  });
});
