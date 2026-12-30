import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { thingsOf } from '../../src/model/things';
import type { WireDevice } from '../../src/model/wire';
import { nowOf } from '../src/logic/now';
import { homeOf, withNews, type Known } from '../src/state';
import { CLIMATE, LAMP, RADAR, WALL, climate, homeWith, lamp, radar, wall } from './home';

const T = Math.floor(Date.now() / 1000);
const now = (devices: WireDevice[], id: string, settings: Pick<Settings, 'accessories'> = {}, before: WireDevice[] = []) => {
  const home = homeWith(devices, before);
  return nowOf(thingsOf([...home.remembered.values()], settings).find((t) => t.id === id)!, home);
};
const values = (device: WireDevice, of: Record<string, unknown>, more: Partial<WireDevice> = {}): WireDevice => ({
  ...device,
  ...more,
  eps: [{ ...device.eps[0], values: of }, ...device.eps.slice(1)],
});

describe('nowOf', () => {
  it('has a key on or off', () => {
    expect(now([wall], `${WALL}/1`)).toEqual({ on: false });
    expect(now([values(wall, { Power: 1 })], `${WALL}/1`)).toEqual({ on: true });
  });

  it('goes by the wall switch of a lamp, as HomeKit does', () => {
    const lit = values(lamp, { Power: 1, Dimmer: 127 });
    expect(now([wall, lit], `${LAMP}/1`)).toEqual({ on: false, level: 50 });
    expect(now([values(wall, { Power: 1 }), lit], `${LAMP}/1`)).toEqual({ on: true, level: 50 });
    // cut off, it doesn't answer, and that is as it should be
    expect(now([wall, { ...lit, power: 'off', failed: true }], `${LAMP}/1`)).toEqual({ on: false, level: 50, cut: true });
  });

  it('has the readings of a sensor, with its battery and when it was heard', () => {
    expect(now([{ ...climate, battery: 28, seen: T }], CLIMATE)).toEqual({
      battery: 28,
      seen: T * 1000,
      readings: [
        { kind: 'temperature', value: 21 },
        { kind: 'humidity', value: 50 },
      ],
    });
  });

  it('counts somebody only while it is dark, where that is set', () => {
    const at = (Illuminance: number | undefined) =>
      now([values(radar, { Occupancy: 1, Illuminance })], RADAR, { accessories: [{ id: RADAR, dark: true }] }, [radar]);
    expect(at(1).readings).toEqual([{ kind: 'occupancy', value: 1 }]);
    expect(at(40_000).readings).toEqual([{ kind: 'occupancy', value: 0 }]);
    expect(at(undefined).why).toBe('unheard');
  });

  it('says why nobody knows', () => {
    expect(now([{ ...wall, failed: true }], `${WALL}/1`)).toEqual({ why: 'failed' });
    expect(now([{ ...climate, seen: T - 4 * 86400 }], CLIMATE)).toEqual({ why: 'silent', seen: (T - 4 * 86400) * 1000 });
    // remembered values are not how it is now
    expect(now([values(climate, {})], CLIMATE, {}, [climate])).toMatchObject({ why: 'unheard' });
    const away = homeWith([wall]);
    away.online = false;
    expect(nowOf(thingsOf([wall], {})[0], away)).toEqual({ why: 'bridge' });
  });
});

describe('what a bridge told', () => {
  const info = { product: 'NamiBridge32', version: '0.13.0', bridge_id: 'A1B2' };
  const bridge = { id: 'A1B2', host: '192.0.2.7', name: 'Hall', version: '0.13.0', locked: false, setup: false };
  const asked: WireDevice = { ...climate, name: 'Bath', ready: false, eps: [] };
  const start = (): Known => ({
    reading: false,
    ...homeOf({ bridge, info, rev: 7, all: true, state: 'online', devices: [wall, asked], before: [climate] }),
  });

  it('keeps what a device is, and those the bridge is still asking', () => {
    expect(start().devices).toEqual([wall, { ...climate, name: 'Bath' }]);
    const fresh = homeOf({ bridge, info, rev: 7, all: true, state: 'online', devices: [asked], before: [] });
    expect(fresh.devices).toEqual([asked]);
  });

  it('takes news in, and stays the same when there is none', () => {
    const known = start();
    expect(withNews(known, { rev: 7, all: false, state: 'online', devices: [] })).toBe(known);
    const next = withNews(known, { rev: 8, all: false, state: 'online', devices: [values(wall, { Power: 1 })] });
    expect(next).not.toBe(known);
    expect(next.rev).toBe(8);
    expect(nowOf(thingsOf(next.devices!, {})[0], next.home!).on).toBe(true);
    expect(withNews(next, { rev: 9, all: true, state: 'online', devices: [asked] }).devices).toHaveLength(1);
  });
});
