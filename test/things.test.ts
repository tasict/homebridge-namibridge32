import { describe, expect, it } from 'vitest';

import type { Settings } from '../src/model/settings.js';
import { thingsOf, type Thing } from '../src/model/things.js';
import { hueSatOfXy, levelOf, percentOf } from '../src/model/values.js';
import type { WireDevice } from '../src/model/wire.js';
import {
  CLIMATE,
  climate,
  COLOUR_LAMP,
  colourLamp,
  everything,
  LAMP,
  lamp,
  leak,
  MOTION,
  motion,
  RADAR,
  radar,
  REMOTE,
  remote,
  SWITCH,
  wallSwitch,
} from './fake-bridge.js';

const brief = (things: Thing[]) => things.map((t) => `${t.id} ${t.type} ${t.name}${t.hidden ? ` (${t.hidden})` : ''}`);
const one = (things: Thing[], id: string) => things.find((t) => t.id === id)!;
const withSettings = (settings: Partial<Settings>, devices = everything()) => thingsOf(devices, settings);

describe('thingsOf', () => {
  it('makes one accessory of each output, sensor device and remote', () => {
    expect(brief(withSettings({}))).toEqual([
      `${SWITCH}/1 switch Hall`,
      `${SWITCH}/2 switch Hall switch 2`,
      '00000000000000A2/1 outlet Desk plug',
      `${LAMP}/1 light Bedroom lamp`,
      `${COLOUR_LAMP}/11 light Shelf lamp`,
      '00000000000000A5/1 curtain Curtain',
      `${REMOTE} buttons Bed remote`,
      `${CLIMATE} sensor Bathroom`,
      '00000000000000A8 sensor Front door',
      '00000000000000A9 sensor Sink',
      `${RADAR} sensor Study`,
      `${MOTION} sensor Stairs`,
    ]);
  });

  it('knows white lamps from coloured ones', () => {
    const things = withSettings({});
    expect(one(things, `${LAMP}/1`).white).toMatchObject({ min: 153, max: 500 });
    expect(one(things, `${LAMP}/1`).colour).toBeUndefined();
    expect(one(things, `${COLOUR_LAMP}/11`).colour).toEqual({ dev: COLOUR_LAMP, ep: 11 });
  });

  it('takes a sensor on mains power for one that sees who sits still', () => {
    const kinds = withSettings({}, [radar(), motion()]).map((t) => t.readings![0].kind);
    expect(kinds).toEqual(['occupancy', 'motion']);
    const other = withSettings({ accessories: [{ id: MOTION, show: 'occupancy' }] }, [motion()]);
    expect(other[0].readings![0].kind).toBe('occupancy');
  });

  it('lets a presence sensor count only in the dark', () => {
    const darkOf = (device: WireDevice, dark?: true | number) =>
      withSettings({ accessories: [{ id: RADAR, dark }] }, [device])[0].readings![0].dark;
    const lux = (value: Record<string, number>, more: Partial<WireDevice> = {}): WireDevice => ({
      ...radar(more),
      eps: [{ id: 1, in: [0, 1030], values: { Occupancy: 0, ...value } }],
    });
    expect(darkOf(radar())).toBeUndefined();
    expect(darkOf(radar(), true)).toEqual({ ep: 1, attr: 'Illuminance', max: 10_001 });
    expect(darkOf(radar(), 100)?.max).toBe(20_001);
    expect(darkOf(lux({ Illuminance: 255 }, { model: 'SNZB-06P' }), 50)).toEqual({ ep: 1, attr: 'Illuminance', max: 0 });
    expect(darkOf(lux({ Lux: 7, Illuminance: 9000 }), 25)).toEqual({ ep: 1, attr: 'Lux', max: 25 });

    const lightOf = (device: WireDevice) => withSettings({}, [device])[0].light;
    expect([radar(), radar({ model: 'SNZB-06P' }), lux({ Lux: 7 }), lux({}), climate()].map(lightOf)).toEqual([
      'measured',
      'told',
      'measured',
      undefined,
      undefined,
    ]);
  });

  it('keeps a history of temperature and humidity only', () => {
    expect(withSettings({}).some((t) => t.history)).toBe(false);
    expect(withSettings({ history: true }).filter((t) => t.history).map((t) => t.name)).toEqual(['Bathroom']);
  });

  it('follows the settings of an accessory', () => {
    const things = withSettings({
      accessories: [
        { id: `${SWITCH}/1`, name: 'Hall light', show: 'light', uuid: 'u' },
        { id: `${SWITCH}/2`, hide: true },
        { id: `${LAMP}/1`, white: [250, 454] },
        { id: `${COLOUR_LAMP}/11`, colour: false },
        { id: CLIMATE, show: 'light' },
      ],
    });
    expect(one(things, `${SWITCH}/1`)).toMatchObject({ type: 'light', name: 'Hall light', uuid: 'u' });
    expect(one(things, `${SWITCH}/1`).dimmer).toBeUndefined();
    expect(one(things, `${SWITCH}/2`).hidden).toBe('setting');
    expect(one(things, `${LAMP}/1`).white).toMatchObject({ min: 250, max: 454 });
    expect(one(things, `${COLOUR_LAMP}/11`).colour).toBeUndefined();
    expect(one(things, CLIMATE).type).toBe('sensor'); // has no such choice
  });

  it('splits readings and keys, with ids that stay', () => {
    const things = withSettings({ devices: [{ id: CLIMATE, split: true }, { id: REMOTE, split: true }] }, [climate(), remote()]);
    expect(brief(things)).toEqual([
      `${CLIMATE}/1/Temperature sensor Bathroom`,
      `${CLIMATE}/1/Humidity sensor Bathroom`,
      `${REMOTE}/1 buttons Left`,
      `${REMOTE}/2 buttons Bed remote 2`,
    ]);
    expect(things.every((t) => t.battery === t.device)).toBe(true);
  });

  it('keeps the ids of a sensor that says one thing after the other', () => {
    const probes = (...eps: number[]): WireDevice => ({
      ieee: CLIMATE,
      name: 'Freezer',
      sleepy: true,
      eps: [1, 2].map((id) => ({ id, in: [0], values: eps.includes(id) ? { Temperature: -18 } : {} })),
    });
    const ids = (device: WireDevice, split: boolean) =>
      withSettings({ devices: [{ id: CLIMATE, split }] }, [device]).flatMap((t) => t.readings!.map((r) => `${t.id} ${r.subtype}`));
    const second = `${CLIMATE} Temperature-2`;
    expect(ids(probes(2), false)).toEqual([second]);
    expect(ids(probes(1, 2), false)).toEqual([`${CLIMATE} Temperature-1`, second]);
    const alone = `${CLIMATE}/2/Temperature undefined`;
    expect(ids(probes(2), true)).toEqual([alone]);
    expect(ids(probes(1, 2), true)).toEqual([`${CLIMATE}/1/Temperature undefined`, alone]);
  });

  it('makes one light of a lamp and the key that feeds it alone', () => {
    const fed = lamp({ fed: { dev: SWITCH, ep: 1 } });
    const things = withSettings({}, [wallSwitch(), fed]);
    expect(one(things, `${LAMP}/1`).power).toEqual({ dev: SWITCH, ep: 1 });
    expect(one(things, `${SWITCH}/1`).hidden).toBe('key');
    expect(one(things, `${SWITCH}/2`).hidden).toBeUndefined();

    const two = withSettings({}, [wallSwitch(), fed, { ...colourLamp(), fed: { dev: SWITCH, ep: 1 } }]);
    expect(two.some((t) => t.hidden)).toBe(false);
    const bulbs = withSettings({}, [{ ...wallSwitch(), others: [1] }, fed]);
    expect(bulbs.some((t) => t.hidden)).toBe(false);
  });

  it('lets a setting choose the key of a lamp, and show the key all the same', () => {
    const accessories = [{ id: `${LAMP}/1`, power: `${SWITCH}/2` }];
    const things = withSettings({ accessories }, [wallSwitch(), lamp()]);
    expect(one(things, `${LAMP}/1`).power).toEqual({ dev: SWITCH, ep: 2 });
    expect(one(things, `${SWITCH}/2`).hidden).toBe('key');
    const both = withSettings({ accessories: [...accessories, { id: `${SWITCH}/2`, hide: false }] }, [wallSwitch(), lamp()]);
    expect(one(both, `${SWITCH}/2`).hidden).toBeUndefined();
    const nowhere = withSettings({ accessories: [{ id: `${LAMP}/1`, power: '00000000000000FF/1' }] }, [lamp()]);
    expect(nowhere[0].power).toEqual({ dev: LAMP, ep: 1 });
  });

  it('has a sensor before it says anything', () => {
    const silent = { ...leak(), zone: 42 };
    silent.eps[0].values = {};
    expect(withSettings({}, [silent])[0].readings).toMatchObject([{ kind: 'leak', attr: 'Water' }]);
    const cold = climate();
    cold.eps[0].values = undefined;
    expect(withSettings({}, [cold])[0].readings!.map((r) => r.kind)).toEqual(['temperature', 'humidity']);
  });

  it('waits until a device is known, but not for the rest of one that sleeps', () => {
    const asked = { ...remote(), ready: false, step: 2 };
    expect(withSettings({}, [asked])).toEqual([]);
    expect(withSettings({}, [{ ...asked, asleep: true }])).toHaveLength(1);
    expect(withSettings({}, [{ ...asked, step: 0 }])).toHaveLength(1);
    const bare = { ...remote(), ready: false, asleep: true, eps: [{ id: 1 }, { id: 2 }] };
    expect(withSettings({}, [bare])).toEqual([]);
  });

  it('leaves out what is new, if that is wanted', () => {
    const things = withSettings({ addNew: false, accessories: [{ id: `${SWITCH}/1` }] }, [wallSwitch()]);
    expect(things.map((t) => t.hidden)).toEqual([undefined, 'new']);
  });
});

describe('values', () => {
  it('turns levels into percent and back without drifting', () => {
    for (let percent = 0; percent <= 100; percent++) {
      expect(percentOf(levelOf(percent))).toBe(percent);
    }
    expect(percentOf(1)).toBe(1);
  });

  it('finds the colour of a point', () => {
    const red = hueSatOfXy(0.64 * 65536, 0.33 * 65536)!;
    expect(red[0] <= 2 || red[0] >= 358).toBe(true);
    expect(red[1]).toBeGreaterThan(97);
    const white = hueSatOfXy(0.3127 * 65536, 0.329 * 65536)!;
    expect(white[1]).toBeLessThan(3);
    expect(hueSatOfXy(0, 0)).toBeUndefined();
  });
});
