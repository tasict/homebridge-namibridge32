import { describe, expect, it } from 'vitest';

import { deviceName, thingsOf } from '../../src/model/things';
import { hostOf } from '../src/logic/host';
import { agoOf, blocksOf, columnsOf, countsOf, found, foundBy, foundDevice, isClimate, keyNumber, linesIn, namesOnBridge, passes, thingsIn } from '../src/logic/view';
import { stringsFor } from '../src/strings';
import type { WireDevice } from '../../src/model/wire';
import { CLIMATE, WALL, devices, plain } from './home';

const settings = { accessories: [{ id: `${WALL}/2`, show: 'light' as const }, { id: CLIMATE, hide: true }] };
const things = thingsOf(devices, settings);
const blocks = blocksOf(devices, things, 'en');

describe('blocksOf', () => {
  it('has a block per device, by name', () => {
    expect(blocks.map((b) => b.name)).toEqual(['Ceiling lamp', 'Climate', 'Desk lamp', 'Hall motion', 'Hall switch', 'Plug']);
  });

  it('has those that can’t be accessories as well, and says why', () => {
    const repeater: WireDevice = { ieee: 'FADEC0DE000000F1', name: 'Repeater', eps: [{ id: 1, in: [0, 3], out: [25] }] };
    const fresh: WireDevice = { ieee: 'FADEC0DE000000F2', name: 'Remote', ready: false, eps: [{ id: 1 }] };
    const all = [...devices, repeater, fresh];
    const none = blocksOf(all, thingsOf(all, settings), 'en').filter((b) => b.none);
    expect(none.map((b) => [b.name, b.none, thingsIn(b)])).toEqual([
      ['Remote', 'learning', []],
      ['Repeater', 'nothing', []],
    ]);
  });

  it('puts the keys of a wall switch side by side and everything else in rows', () => {
    const wall = blocks.find((b) => b.name === 'Hall switch')!;
    expect(wall.keys.map((t) => t.name)).toEqual(['Hall light', 'Porch']);
    expect(wall.rows).toEqual([]);
    expect(keyNumber(wall, wall.keys[1])).toBe(2);
    const plug = blocks.find((b) => b.name === 'Plug')!;
    expect(plug.keys).toEqual([]);
    expect(thingsIn(plug)).toHaveLength(1);
    expect(keyNumber(plug, plug.rows[0])).toBe(0);
  });

  it('names a device that has no name as the plugin does', () => {
    expect(deviceName({ ieee: 'FADEC0DE0000ABCD', model: 'TS0001', eps: [] })).toBe('TS0001 ABCD');
    expect(deviceName({ ieee: 'FADEC0DE0000ABCD', eps: [] })).toBe('Zigbee ABCD');
    const nameless = { ieee: 'FADEC0DE0000ABCD', model: 'TS0001', eps: [{ id: 1, in: [6] }] };
    expect(thingsOf([nameless], {})[0].name).toBe(deviceName(nameless));
  });
});

describe('finding', () => {
  it('counts what each filter leaves, a kind with those that aren’t in HomeKit', () => {
    expect(countsOf(things)).toEqual({ all: 7, light: 3, switch: 1, outlet: 1, fan: 0, curtain: 0, sensor: 2, buttons: 0, out: 2 });
  });

  it('counts devices that are no accessory among all, and among what isn’t in HomeKit', () => {
    expect(countsOf(things, 3)).toMatchObject({ all: 10, out: 5, sensor: 2 });
    expect(countsOf([], 1)).toMatchObject({ all: 1, out: 1 });
  });

  it('filters by kind whether in HomeKit or not, so that nothing leaves the list as it is unticked', () => {
    const porch = things.find((t) => t.id === `${WALL}/2`)!;
    const climate = things.find((t) => t.id === CLIMATE)!;
    expect(passes(porch, 'light')).toBe(true);
    expect(passes(porch, 'switch')).toBe(false);
    expect(passes(porch, 'out')).toBe(false);
    expect(passes(climate, 'sensor')).toBe(true);
    expect(passes(climate, 'out')).toBe(true);
    expect(passes(climate, 'all')).toBe(true);
  });

  it('knows what has a temperature or humidity to keep, as long as it is in HomeKit', () => {
    const all = thingsOf(devices, {});
    expect(all.filter(isClimate).map((t) => t.id)).toEqual([CLIMATE]);
    // the same sensor left out of HomeKit
    expect(things.some(isClimate)).toBe(false);
    expect(thingsOf(devices, { devices: [{ id: CLIMATE, split: true }] }).filter(isClimate)).toHaveLength(2);
  });

  it('searches names, devices and more, whatever the case or the width', () => {
    const wall = blocks.find((b) => b.name === 'Hall switch')!;
    const porch = wall.keys[1];
    expect(found(porch, wall, '')).toBe(true);
    expect(found(porch, wall, 'PORCH')).toBe(true);
    expect(found(porch, wall, 'hall sw')).toBe(true);
    expect(found(porch, wall, 'ｔｓ0002')).toBe(true);
    expect(found(porch, wall, 'porch kitchen')).toBe(false);
    expect(found(porch, wall, 'upstairs', ['Upstairs'])).toBe(true);
  });

  it('finds a device that is no accessory by its name or model', () => {
    const repeater: WireDevice = { ieee: 'FADEC0DE000000F1', name: 'Attic repeater', model: 'TS0207', eps: [{ id: 1, in: [0, 3], out: [25] }] };
    const [block] = blocksOf([repeater], [], 'en');
    expect(foundDevice(block, '')).toBe(true);
    expect(foundDevice(block, 'attic rep')).toBe(true);
    expect(foundDevice(block, 'ts0207')).toBe(true);
    expect(foundDevice(block, 'nothing', ['It has nothing the Home app can show.'])).toBe(true);
    expect(foundDevice(block, 'cellar')).toBe(false);
  });

  it('knows what the bridge calls each thing, whatever it is called here', () => {
    const renamed = { accessories: [{ id: `${WALL}/2`, name: 'Front porch' }, { id: CLIMATE, name: 'Weather' }], devices: [{ id: CLIMATE, split: true }] };
    const names = namesOnBridge(devices, renamed);
    expect(names.get(`${WALL}/2`)).toBe('Porch');
    expect(names.get(`${WALL}/1`)).toBe('Hall light');
    // as the settings split it, so that every thing on the page has its name
    expect(thingsOf(devices, renamed).every((t) => names.has(t.id))).toBe(true);
    expect(names.get(`${CLIMATE}/1/Temperature`)).toBe('Climate');
  });
});

describe('columnsOf', () => {
  const many = blocksOf(plain, thingsOf(plain, {}), 'en');

  it('is one column when asked for one', () => {
    expect(columnsOf(many, 1)).toEqual([many]);
  });

  it('shares blocks out in their order, about evenly', () => {
    const columns = columnsOf(many, 2);
    expect(columns).toHaveLength(2);
    expect(columns.flat()).toEqual(many);
    expect(Math.abs(columns[0].length - columns[1].length)).toBeLessThanOrEqual(1);
    expect(columnsOf(many, 3).flat()).toEqual(many);
  });

  it('goes by lines where they are a list, and keeps the keys of a switch together', () => {
    expect(many.map((b) => [b.name, linesIn(b)])).toEqual([
      ['Climate', 1],
      ['Desk lamp', 1],
      ['Hall motion', 1],
      ['Hall switch', 2.6],
      ['Plug', 1],
    ]);
    const repeater: WireDevice = { ieee: 'FADEC0DE000000F1', name: 'Repeater', eps: [{ id: 1, in: [0, 3], out: [25] }] };
    expect(linesIn(blocksOf([repeater], [], 'en')[0])).toBe(1);
    const columns = columnsOf(many, 2, linesIn);
    expect(columns.map((column) => column.map((b) => b.name))).toEqual([
      ['Climate', 'Desk lamp', 'Hall motion'],
      ['Hall switch', 'Plug'],
    ]);
    // whatever the weight, nothing is left out and nothing changes its place
    expect(columnsOf(many, 2, (b) => (b.name === 'Climate' ? 9 : 1)).map((column) => column.map((b) => b.name))).toEqual([['Climate'], ['Desk lamp', 'Hall motion', 'Hall switch', 'Plug']]);
  });
});

describe('foundBy', () => {
  const shown = ['Kitchen floor leak', 'Sensor for water leak'];
  const more = ['On the bridge: Sink leak sensor', 'TS0207'];

  it('is nothing when what the line shows was what was looked for', () => {
    expect(foundBy('kitchen', shown, more)).toBeUndefined();
    expect(foundBy('LEAK  floor', shown, more)).toBeUndefined();
    expect(foundBy('', shown, more)).toBeUndefined();
  });

  it('is what else was found by, so that the line can say why it is here', () => {
    expect(foundBy('sink', shown, more)).toBe('On the bridge: Sink leak sensor');
    expect(foundBy('kitchen ts0207', shown, more)).toBe('TS0207');
    expect(foundBy('ｔｓ０２０７', shown, more)).toBe('TS0207');
  });

  it('is nothing where nothing here has the word', () => {
    expect(foundBy('garage', shown, more)).toBeUndefined();
  });
});

describe('agoOf', () => {
  const now = 1_800_000_000_000;
  it('counts in minutes, hours and days, from seconds or milliseconds', () => {
    expect(agoOf(now - 10_000, now)).toEqual({ n: 1, unit: 'minute' });
    expect(agoOf(now - 45 * 60_000, now)).toEqual({ n: 45, unit: 'minute' });
    expect(agoOf(now - 3 * 3_600_000, now)).toEqual({ n: 3, unit: 'hour' });
    expect(agoOf((now - 3 * 3_600_000) / 1000, now)).toEqual({ n: 3, unit: 'hour' });
    expect(agoOf(now - 72 * 3_600_000, now)).toEqual({ n: 3, unit: 'day' });
  });
});

describe('hostOf', () => {
  it.each([
    ['192.0.2.7', '192.0.2.7'],
    [' 192.0.2.7 ', '192.0.2.7'],
    ['http://192.0.2.7/', '192.0.2.7'],
    ['HTTP://Nami-Hall.local/devices?x=1', 'nami-hall.local'],
    ['nami-hall.local.', 'nami-hall.local'],
    ['admin@192.0.2.7:8080', '192.0.2.7:8080'],
    ['hall', 'hall'],
  ])('reads "%s" as %s', (text, host) => {
    expect(hostOf(text)).toBe(host);
  });
  it.each(['', '   ', '192.0.2', '192.0.2.300', '1.2.3.4.5', 'a b', 'nami_hall', '-x.local', 'a..b', '192.0.2.7:99999', 'http://'])('refuses "%s"', (text) => {
    expect(hostOf(text)).toBeUndefined();
  });
});

describe('stringsFor', () => {
  it('speaks Traditional Chinese where the Homebridge UI does, and English everywhere else', () => {
    for (const language of ['zh-TW', 'zh-tw', 'zh-HK', 'zh', 'zh-Hant', 'zh-Hant-TW']) {
      expect(stringsFor(language).save).toBe('儲存');
    }
    for (const language of ['en', 'de', 'ja', 'zh-CN', 'zh-Hans', '']) {
      expect(stringsFor(language).save).toBe('Save');
    }
  });

  it('counts in English', () => {
    const en = stringsFor('en');
    expect(en.accessories(1)).toBe('1 accessory');
    expect(en.accessories(12)).toBe('12 accessories');
    expect(en.ago(1, 'hour')).toBe('1 hour ago');
    expect(en.duration(300)).toBe('5 minutes');
  });
});
