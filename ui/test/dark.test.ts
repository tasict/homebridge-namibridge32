import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { DARK_LUX, thingsOf } from '../../src/model/things';
import type { WireDevice } from '../../src/model/wire';
import { countsInDark, lightNow, limitOf, luxOf, luxText } from '../src/logic/dark';
import { LUX, MOTION, RADAR, TOLD, homeWith, lux, motion, radar, told } from './home';

const sensors = [radar, told, lux, motion];
const thing = (settings: Pick<Settings, 'accessories'>, id: string, of: WireDevice[] = sensors) => thingsOf(of, settings).find((t) => t.id === id)!;
const dark = (id: string, value: true | number = true) => ({ accessories: [{ id, dark: value }] });
const saying = (device: WireDevice, values: Record<string, unknown>): WireDevice => ({ ...device, eps: [{ ...device.eps[0], values }] });

describe('what is typed as the limit', () => {
  it('takes whole numbers and decimals, with one decimal at most', () => {
    expect(luxOf('10')).toBe(10);
    expect(luxOf(' 25 ')).toBe(25);
    expect(luxOf('2.5')).toBe(2.5);
    expect(luxOf('2.')).toBe(2);
    expect(luxOf('12.34')).toBe(12.3);
    expect(luxOf('100000')).toBe(100000);
  });

  it('takes an empty field for the usual limit', () => {
    expect(luxOf('')).toBeNull();
    expect(luxOf('   ')).toBeNull();
  });

  it('takes nothing below 1 or above full sunlight, and nothing that is no number', () => {
    for (const text of ['0', '0.0', '0.4', '.5', '-5', '100001', '99999999999999999999', '1e3', '1.2.3', '.', 'ten', 'NaN', 'Infinity']) {
      expect(luxOf(text), text).toBeUndefined();
    }
  });

  it('lets only digits and one decimal point into the field, from any keyboard', () => {
    expect(luxText('-5')).toBe('5');
    expect(luxText('1e3')).toBe('13');
    expect(luxText('2,5')).toBe('2.5');
    expect(luxText('１２．５')).toBe('12.5');
    expect(luxText('1.2.3')).toBe('1.23');
    expect(luxText('12 lux')).toBe('12');
    expect(luxText('')).toBe('');
  });
});

describe('the limit in the settings', () => {
  it('is the usual one unless a number above 0 says otherwise', () => {
    expect(limitOf({}, RADAR)).toBe(DARK_LUX);
    expect(limitOf(dark(RADAR), RADAR)).toBe(DARK_LUX);
    expect(limitOf(dark(RADAR, 25), RADAR)).toBe(25);
    expect(limitOf(dark(RADAR, 2.5), RADAR)).toBe(2.5);
    // as the plugin takes them
    expect(limitOf(dark(RADAR, 0), RADAR)).toBe(DARK_LUX);
    expect(limitOf(dark(RADAR, -3), RADAR)).toBe(DARK_LUX);
    expect(limitOf(dark(RADAR, Number.NaN), RADAR)).toBe(DARK_LUX);
    expect(limitOf({ accessories: [{ id: RADAR, dark: '25' as unknown as number }] }, RADAR)).toBe(DARK_LUX);
  });
});

describe('how light it is now', () => {
  /** What the bridge that told these devices says of a thing that counts only in the dark. */
  const now = (devices: WireDevice[], id: string, settings: Partial<Settings>) => lightNow(thing(settings, id, devices), homeWith(devices));

  it('is nothing to tell of a thing that counts at any light', () => {
    expect(countsInDark(thing({}, RADAR))).toBe(false);
    expect(now(sensors, RADAR, {})).toBeUndefined();
    // a sensor that doesn't know the light can't be told to
    expect(countsInDark(thing(dark(MOTION), MOTION))).toBe(true);
    expect(now(sensors, MOTION, dark(MOTION))).toBeUndefined();
  });

  it('turns Zigbee’s measure into lux', () => {
    const bright = now(sensors, RADAR, dark(RADAR))!;
    expect(bright.lux).toBeCloseTo(34, 0);
    expect(bright.dark).toBe(false);
    expect(now(sensors, RADAR, dark(RADAR, 50))!.dark).toBe(true);
    expect(now([saying(radar, { Illuminance: 1 })], RADAR, dark(RADAR))).toEqual({ lux: 1, dark: true });
  });

  it('takes 0 for too dark to measure, not for 1 lux', () => {
    expect(now([saying(radar, { Occupancy: 1, Illuminance: 0 })], RADAR, dark(RADAR))).toEqual({ lux: 0, dark: true });
  });

  it('takes lux as it is', () => {
    expect(now(sensors, LUX, dark(LUX, 25))).toEqual({ lux: 42, dark: false });
    expect(now(sensors, LUX, dark(LUX, 42))).toEqual({ lux: 42, dark: true });
    expect(now([saying(lux, { Occupancy: 0, Lux: 3.25 })], LUX, dark(LUX))).toEqual({ lux: 3.25, dark: true });
  });

  it('knows only dark or bright of a sensor that says no more', () => {
    expect(now(sensors, TOLD, dark(TOLD))).toEqual({ lux: 255, dark: false });
    expect(now([saying(told, { Occupancy: 1, Illuminance: 0 })], TOLD, dark(TOLD))).toEqual({ lux: 0, dark: true });
  });

  it('says nothing while the sensor hasn’t said, or while the bridge is away', () => {
    const silent = [saying(radar, { Occupancy: 0 })];
    expect(thing(dark(RADAR), RADAR, silent).light).toBe('measured');
    expect(now(silent, RADAR, dark(RADAR))).toBeUndefined();
    expect(now([saying(radar, { Occupancy: 0, Illuminance: 'bright' })], RADAR, dark(RADAR))).toBeUndefined();
    expect(lightNow(thing(dark(RADAR), RADAR), undefined)).toBeUndefined();
    const away = homeWith(sensors);
    away.online = false;
    expect(lightNow(thing(dark(RADAR), RADAR), away)).toBeUndefined();
    // what is only remembered isn't how light it is now
    expect(lightNow(thing(dark(RADAR), RADAR), homeWith(silent, sensors))).toBeUndefined();
  });
});
