import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { thingsOf } from '../../src/model/things';
import {
  addBridge,
  canSplit,
  editAccessory,
  editMany,
  isSplit,
  keysFor,
  plainOf,
  removeBridge,
  setAddNew,
  setHistory,
  setMatter,
  setSplit,
  updateBridge,
} from '../src/logic/edit';
import { CLIMATE, COLOUR, LAMP, LUX, MOTION, PLUG, RADAR, TOLD, WALL, climate, colour, devices, lux, plain, radar, told, wall } from './home';

const empty: Settings = { platform: 'NamiBridge32' };
const K1 = `${WALL}/1`;
const K2 = `${WALL}/2`;
const thing = (settings: Settings, id: string, of = devices) => thingsOf(of, settings).find((t) => t.id === id)!;
const visible = (settings: Settings, of = devices) =>
  thingsOf(of, settings)
    .filter((t) => !t.hidden)
    .map((t) => t.id)
    .sort();

describe('editAccessory', () => {
  it('writes what differs from the default, and nothing else', () => {
    const next = editAccessory(empty, devices, K2, { show: 'light' });
    expect(next).toEqual({ platform: 'NamiBridge32', accessories: [{ id: K2, show: 'light' }] });
    expect(thing(next, K2).type).toBe('light');
  });

  it('takes the entry out again when everything is back to the default', () => {
    const lit = editAccessory(empty, devices, K2, { show: 'light' });
    const back = editAccessory(lit, devices, K2, { show: 'switch' });
    expect(back).toEqual(empty);
    expect('accessories' in back).toBe(false);
  });

  it('gives the same settings back when nothing changes', () => {
    expect(editAccessory(empty, devices, K2, { show: 'switch' })).toBe(empty);
    expect(editAccessory(empty, devices, K2, { name: 'Porch' })).toBe(empty);
    expect(editAccessory(empty, devices, K2, { visible: true })).toBe(empty);
    expect(editAccessory(empty, devices, 'FFFFFFFFFFFFFFFF/1', { name: 'x' })).toBe(empty);
  });

  it('renames, and drops a name that is the default or empty', () => {
    const named = editAccessory(empty, devices, K2, { name: '  Front porch ' });
    expect(named.accessories).toEqual([{ id: K2, name: 'Front porch' }]);
    expect(editAccessory(named, devices, K2, { name: 'Porch' })).toEqual(empty);
    expect(editAccessory(named, devices, K2, { name: '' })).toEqual(empty);
    expect(editAccessory(named, devices, K2, { name: null })).toEqual(empty);
  });

  it('keeps a uuid and keys it does not know, and with them the entry', () => {
    const settings = { ...empty, accessories: [{ id: K2, show: 'light', uuid: 'u-1', later: { a: 1 } }] } as unknown as Settings;
    const back = editAccessory(settings, devices, K2, { show: 'switch' });
    expect(back.accessories).toEqual([{ id: K2, uuid: 'u-1', later: { a: 1 } }]);
    const renamed = editAccessory(back, devices, K2, { name: 'Door' });
    expect(renamed.accessories).toEqual([{ id: K2, uuid: 'u-1', later: { a: 1 }, name: 'Door' }]);
  });

  it('keeps the other entries, their order, and keys of the settings it does not know', () => {
    const settings = { ...empty, future: [1, 2], accessories: [{ id: 'AAAAAAAAAAAAAAAA/1', name: 'Away' }, { id: K2, name: 'x' }] } as unknown as Settings;
    const next = editAccessory(settings, devices, K2, { name: null }) as unknown as Record<string, unknown>;
    expect(next.future).toEqual([1, 2]);
    expect(next.accessories).toEqual([{ id: 'AAAAAAAAAAAAAAAA/1', name: 'Away' }]);
  });

  it('only touches what was asked for', () => {
    // `show` has no effect on a lamp, but nobody asked to tidy it away
    const settings: Settings = { ...empty, accessories: [{ id: `${COLOUR}/1`, show: 'fan' }] };
    const next = editAccessory(settings, devices, `${COLOUR}/1`, { name: 'Desk' });
    expect(next.accessories).toEqual([{ id: `${COLOUR}/1`, show: 'fan', name: 'Desk' }]);
  });

  it('hides and shows', () => {
    const hidden = editAccessory(empty, devices, K2, { visible: false });
    expect(hidden.accessories).toEqual([{ id: K2, hide: true }]);
    expect(thing(hidden, K2).hidden).toBe('setting');
    expect(editAccessory(hidden, devices, K2, { visible: true })).toEqual(empty);
  });

  it('shows a key that a lamp uses only with `hide: false`, and needs nothing to leave it out', () => {
    expect(thing(empty, K1).hidden).toBe('key');
    const shown = editAccessory(empty, devices, K1, { visible: true });
    expect(shown.accessories).toEqual([{ id: K1, hide: false }]);
    expect(thing(shown, K1).hidden).toBeUndefined();
    expect(editAccessory(shown, devices, K1, { visible: false })).toEqual(empty);
  });

  it('does not bring a key into HomeKit by renaming it', () => {
    const named = editAccessory(empty, devices, K1, { name: 'Lamp key' });
    expect(thing(named, K1).hidden).toBe('key');
    expect(named.accessories).toEqual([{ id: K1, name: 'Lamp key' }]);
  });

  describe('while new devices stay out', () => {
    const closed: Settings = { ...empty, addNew: false };

    it('lets something in with `hide: false`', () => {
      expect(thing(closed, K2).hidden).toBe('new');
      const next = editAccessory(closed, devices, K2, { visible: true });
      expect(next.accessories).toEqual([{ id: K2, hide: false }]);
      expect(thing(next, K2).hidden).toBeUndefined();
    });

    it('does not let something in by renaming it', () => {
      const next = editAccessory(closed, devices, K2, { name: 'Door' });
      expect(thing(next, K2).hidden).toBeTruthy();
      expect(thing(next, K2).name).toBe('Door');
    });

    it('does not throw something out when its last wish goes', () => {
      const settings: Settings = { ...closed, accessories: [{ id: K2, name: 'Door' }] };
      expect(thing(settings, K2).hidden).toBeUndefined();
      const next = editAccessory(settings, devices, K2, { name: null });
      expect(thing(next, K2).hidden).toBeUndefined();
      expect(next.accessories).toEqual([{ id: K2, hide: false }]);
    });

    it('takes something out again without leaving an entry', () => {
      const settings: Settings = { ...closed, accessories: [{ id: K2, hide: false }] };
      const next = editAccessory(settings, devices, K2, { visible: false });
      expect(next).toEqual(closed);
    });
  });

  it('sets which key turns a lamp on, and takes the bridge’s own choice as the default', () => {
    const lampId = `${LAMP}/1`;
    expect(thing(empty, lampId).power).toEqual({ dev: WALL, ep: 1 });
    // the key the bridge says anyway
    expect(editAccessory(empty, devices, lampId, { power: K1 })).toBe(empty);
    const other = editAccessory(empty, devices, lampId, { power: K2 });
    expect(other.accessories).toEqual([{ id: lampId, power: K2 }]);
    expect(thing(other, K2).hidden).toBe('key');
    expect(thing(other, K1).hidden).toBeUndefined();
    const itself = editAccessory(other, devices, lampId, { power: lampId });
    expect(itself.accessories).toEqual([{ id: lampId, power: lampId }]);
    expect(thing(itself, lampId).power).toEqual({ dev: LAMP, ep: 1 });
    expect(editAccessory(itself, devices, lampId, { power: null })).toEqual(empty);
  });

  it('sets a white range and white only', () => {
    const id = `${COLOUR}/1`;
    const next = editAccessory(empty, devices, id, { white: [200, 400], colour: false });
    expect(next.accessories).toEqual([{ id, white: [200, 400], colour: false }]);
    expect(thing(next, id).colour).toBeUndefined();
    expect(editAccessory(next, devices, id, { white: [153, 500], colour: null })).toEqual(empty);
    // `colour: true` says nothing a lamp doesn't say itself
    expect(editAccessory(empty, devices, id, { colour: true })).toBe(empty);
  });

  it('shows a sensor as motion or occupancy', () => {
    const next = editAccessory(empty, devices, MOTION, { show: 'occupancy' });
    expect(next.accessories).toEqual([{ id: MOTION, show: 'occupancy' }]);
    expect(editAccessory(next, devices, MOTION, { show: 'motion' })).toEqual(empty);
  });
});

describe('only while it is dark', () => {
  const sensors = [radar, told, lux];
  const darkOf = (settings: Settings, id: string) => thing(settings, id, sensors).readings!.find((r) => r.dark)?.dark;

  it('writes `true` for the usual limit, and a number only if it differs', () => {
    const on = editAccessory(empty, sensors, RADAR, { dark: true });
    expect(on.accessories).toEqual([{ id: RADAR, dark: true }]);
    expect(darkOf(on, RADAR)).toEqual({ ep: 1, attr: 'Illuminance', max: 10_001 });
    expect(editAccessory(on, sensors, RADAR, { dark: 10 })).toBe(on);
    expect(editAccessory(empty, sensors, RADAR, { dark: 10 }).accessories).toEqual([{ id: RADAR, dark: true }]);
    const more = editAccessory(on, sensors, RADAR, { dark: 25 });
    expect(more.accessories).toEqual([{ id: RADAR, dark: 25 }]);
    expect(editAccessory(more, sensors, RADAR, { dark: 10 })).toEqual(on);
    expect(editAccessory(more, sensors, RADAR, { dark: true })).toEqual(on);
  });

  it('takes decimals as they are', () => {
    expect(editAccessory(empty, sensors, LUX, { dark: 2.5 }).accessories).toEqual([{ id: LUX, dark: 2.5 }]);
  });

  it('removes the key when it is turned off, and the entry with it if nothing else is in it', () => {
    const on = editAccessory(empty, sensors, RADAR, { dark: 25 });
    expect(editAccessory(on, sensors, RADAR, { dark: null })).toEqual(empty);
    const named = editAccessory(on, sensors, RADAR, { name: 'Desk' });
    expect(editAccessory(named, sensors, RADAR, { dark: null }).accessories).toEqual([{ id: RADAR, name: 'Desk' }]);
    // turning off what is off changes nothing
    expect(editAccessory(empty, sensors, RADAR, { dark: null })).toBe(empty);
  });

  it('writes `true` whatever the number for a sensor that only says dark or bright', () => {
    expect(editAccessory(empty, sensors, TOLD, { dark: 50 }).accessories).toEqual([{ id: TOLD, dark: true }]);
    expect(editAccessory(empty, sensors, TOLD, { dark: true }).accessories).toEqual([{ id: TOLD, dark: true }]);
  });

  it('takes what can’t be a limit for the usual one', () => {
    for (const odd of [0, -4, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(editAccessory(empty, sensors, RADAR, { dark: odd }).accessories, String(odd)).toEqual([{ id: RADAR, dark: true }]);
    }
  });

  it('keeps a huge number, which the page never sends, as what it is', () => {
    expect(editAccessory(empty, sensors, LUX, { dark: 1e9 }).accessories).toEqual([{ id: LUX, dark: 1e9 }]);
  });

  it('leaves the accessory what it is and where it is', () => {
    const before = thing(empty, RADAR, sensors);
    const after = thing(editAccessory(empty, sensors, RADAR, { dark: 25 }), RADAR, sensors);
    expect([after.type, after.hidden, after.readings!.map((r) => r.kind)]).toEqual([before.type, before.hidden, before.readings!.map((r) => r.kind)]);
    // also while new devices stay out
    const closed: Settings = { ...empty, addNew: false };
    expect(thing(editAccessory(closed, sensors, RADAR, { dark: true }), RADAR, sensors).hidden).toBeTruthy();
    const shown = editAccessory(closed, sensors, RADAR, { visible: true });
    const dark = editAccessory(shown, sensors, RADAR, { dark: true });
    expect(dark.accessories).toEqual([{ id: RADAR, dark: true }]);
    expect(thing(dark, RADAR, sensors).hidden).toBeUndefined();
    expect(editAccessory(dark, sensors, RADAR, { dark: null }).accessories).toEqual([{ id: RADAR, hide: false }]);
  });

  it('goes to many at once', () => {
    const next = editMany(empty, [sensors], [RADAR, LUX], { dark: true });
    expect(next.accessories).toEqual([
      { id: RADAR, dark: true },
      { id: LUX, dark: true },
    ]);
  });
});

describe('the history for the Eve app', () => {
  it('is written only when it is on', () => {
    const on = setHistory(empty, true);
    expect(on).toEqual({ platform: 'NamiBridge32', history: true });
    expect(thing(on, CLIMATE).history).toBe(true);
    expect(setHistory(on, true)).toBe(on);
    expect(setHistory(on, false)).toEqual(empty);
    expect('history' in setHistory(on, false)).toBe(false);
    expect(setHistory(empty, false)).toBe(empty);
  });

  it('takes a `false` somebody wrote by hand for off, and leaves it alone', () => {
    const off: Settings = { ...empty, history: false };
    expect(setHistory(off, false)).toBe(off);
    expect(setHistory(off, true)).toEqual({ platform: 'NamiBridge32', history: true });
  });

  it('keeps everything else, keys it does not know included', () => {
    const settings = { ...empty, addNew: false, later: [1], accessories: [{ id: K2, name: 'Door' }] } as unknown as Settings;
    const on = setHistory(settings, true);
    expect(on).toEqual({ ...settings, history: true });
    expect(setHistory(on, false)).toEqual(settings);
  });
});

describe('Matter for the whole plugin', () => {
  it('is written only when it is on', () => {
    const on = setMatter(empty, true);
    expect(on).toEqual({ platform: 'NamiBridge32', matter: true });
    expect(setMatter(on, true)).toBe(on);
    expect(setMatter(on, false)).toEqual(empty);
    expect(setMatter(empty, false)).toBe(empty);
    const off = { ...empty, matter: false };
    expect(setMatter(off, false)).toBe(off);
  });

  it('turns Matter on for a bridge of the plugin’s own, and keeps what else is said of it', () => {
    const own = (matter?: unknown) => ({ ...empty, _bridge: { username: '0E:5C:9A:21:7F:3A', port: 51999, later: [1], ...(matter === undefined ? {} : { matter }) } }) as Settings;
    expect(setMatter(own(), true)).toEqual({ ...own({ enabled: true }), matter: true });
    expect(setMatter(own(false), true)).toEqual({ ...own({ enabled: true }), matter: true });
    expect(setMatter(own({ enabled: false, port: 5541 }), true)).toEqual({ ...own({ enabled: true, port: 5541 }), matter: true });
    // what is on already is left as it is written
    expect(setMatter(own(true), true)).toEqual({ ...own(true), matter: true });
    expect(setMatter(own({ port: 5541 }), true)).toEqual({ ...own({ port: 5541 }), matter: true });
    // asked for, with Matter off for the bridge since: on again
    const stuck = { ...own({ enabled: false }), matter: true } as Settings;
    expect(setMatter(stuck, true)).toEqual({ ...own({ enabled: true }), matter: true });
  });

  it('leaves nothing to save when it is turned on and off again', () => {
    for (const matter of [undefined, false, { enabled: false, port: 5541 }, true]) {
      const saved = { ...empty, addNew: false, _bridge: { username: '0E:5C:9A:21:7F:3A', ...(matter === undefined ? {} : { matter }) } } as Settings;
      expect(setMatter(setMatter(saved, true), false, saved)).toEqual(saved);
    }
  });

  it('leaves Matter on for the bridge when the accessories go back, so that they can be taken out of it', () => {
    const saved = { ...empty, matter: true, _bridge: { username: '0E:5C:9A:21:7F:3A', matter: { enabled: true, port: 5541 } } } as Settings;
    const back = setMatter(saved, false, saved, true);
    expect(back).toEqual({ platform: 'NamiBridge32', _bridge: saved._bridge });
    // saved so, and not restarted: the accessories are still over Matter
    expect(setMatter(setMatter(back, true, back, true), false, back, true)).toEqual(back);
    // asked for and saved, but Homebridge never started with it: Matter stays on all the same, since nobody knows that
    expect(setMatter(saved, false, saved)._bridge).toEqual(saved._bridge);
  });
});

describe('editMany', () => {
  it('changes many at once, each on its own bridge', () => {
    const next = editMany(empty, [[wall], [colour, climate]], [K1, K2, `${COLOUR}/1`, 'FFFFFFFFFFFFFFFF/9'], { show: 'light' });
    // the lamp has no choice, and the unknown one is nobody's
    expect(next.accessories).toEqual([
      { id: K1, show: 'light' },
      { id: K2, show: 'light' },
    ]);
  });

  it('twenty-five wall switches become lights, and switches again', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ ...wall, ieee: `FADEC0DE1000${String(i).padStart(4, '0')}` }));
    const ids = thingsOf(many, empty).map((t) => t.id);
    expect(ids).toHaveLength(50);
    const lit = editMany(empty, [many], ids, { show: 'light' });
    expect(lit.accessories).toHaveLength(50);
    expect(thingsOf(many, lit).every((t) => t.type === 'light')).toBe(true);
    expect(editMany(lit, [many], ids, { show: 'switch' })).toEqual(empty);
  });
});

describe('split', () => {
  it('is offered where it makes a difference', () => {
    expect(canSplit(climate)).toBe(true);
    expect(canSplit(wall)).toBe(false);
    expect(canSplit(colour)).toBe(false);
  });

  it('is written per device and taken out again', () => {
    const on = setSplit(empty, CLIMATE, true);
    expect(on.devices).toEqual([{ id: CLIMATE, split: true }]);
    expect(isSplit(on, CLIMATE)).toBe(true);
    expect(thingsOf(devices, on).filter((t) => t.device === CLIMATE)).toHaveLength(2);
    expect(setSplit(on, CLIMATE, true)).toBe(on);
    expect(setSplit(on, CLIMATE, false)).toEqual(empty);
  });

  it('keeps what else a device entry says, and the wishes for the accessories that go away', () => {
    const settings = { ...empty, accessories: [{ id: CLIMATE, name: 'Air' }], devices: [{ id: CLIMATE, split: true, later: 1 }] } as unknown as Settings;
    const off = setSplit(settings, CLIMATE, false);
    expect(off.devices).toEqual([{ id: CLIMATE, later: 1 }]);
    expect(off.accessories).toEqual([{ id: CLIMATE, name: 'Air' }]);
  });
});

describe('setAddNew', () => {
  it('leaves everything where it is when it is turned off', () => {
    const settings: Settings = { ...empty, accessories: [{ id: `${PLUG}/1`, hide: true }, { id: K2, name: 'Door' }] };
    const before = visible(settings);
    const closed = setAddNew(settings, [devices], false);
    expect(closed.addNew).toBe(false);
    expect(visible(closed)).toEqual(before);
    // what was out stays out without a word, what is in is held in
    expect(closed.accessories).toContainEqual({ id: K2, name: 'Door' });
    expect(closed.accessories).toContainEqual({ id: CLIMATE, hide: false });
    expect(closed.accessories?.find((a) => a.id === K1)).toBeUndefined();
  });

  it('leaves everything where it is when it is turned on again', () => {
    const closed: Settings = { ...empty, addNew: false, accessories: [{ id: K2, hide: false }, { id: CLIMATE, name: 'Air' }] };
    const before = visible(closed);
    const open = setAddNew(closed, [devices], true);
    expect('addNew' in open).toBe(false);
    expect(visible(open)).toEqual(before);
    expect(open.accessories).toContainEqual({ id: CLIMATE, name: 'Air' });
    expect(open.accessories).toContainEqual({ id: MOTION, hide: true });
    // no entry is needed any more for what is in by itself
    expect(open.accessories?.find((a) => a.id === K2)).toBeUndefined();
  });

  it('comes back to where it started', () => {
    const closed = setAddNew(empty, [devices], false);
    expect(setAddNew(closed, [devices], true)).toEqual(empty);
    expect(setAddNew(empty, [devices], true)).toBe(empty);
  });
});

describe('bridges', () => {
  const hall = { id: '7F3A', host: '192.0.2.21', name: 'Hall' };

  it('adds a bridge, without an empty password', () => {
    const next = addBridge(empty, { ...hall, password: '' });
    expect(next.bridges).toEqual([hall]);
    expect(addBridge(next, { id: 'C41D', host: '192.0.2.24', password: 'p' }).bridges).toEqual([hall, { id: 'C41D', host: '192.0.2.24', password: 'p' }]);
  });

  it('brings the one with the same id up to date rather than adding it twice', () => {
    const next = addBridge({ ...empty, bridges: [hall] }, { id: '7F3A', host: '192.0.2.57' });
    expect(next.bridges).toEqual([{ ...hall, host: '192.0.2.57' }]);
  });

  it('lets a new bridge’s accessories in while new devices stay out', () => {
    const closed: Settings = { ...empty, addNew: false };
    const next = addBridge(closed, hall, devices);
    expect(visible(next)).toEqual(visible(empty));
    expect(thing(next, K1).hidden).toBeTruthy();
  });

  it('changes address and password, and takes an empty password out', () => {
    const settings: Settings = { ...empty, bridges: [{ ...hall, password: 'old' }] };
    expect(updateBridge(settings, '7F3A', { host: '192.0.2.57' }).bridges).toEqual([{ ...hall, host: '192.0.2.57', password: 'old' }]);
    expect(updateBridge(settings, '7F3A', { password: '' }).bridges).toEqual([hall]);
    expect(updateBridge(settings, '7F3A', { password: 'old' })).toBe(settings);
    expect(updateBridge(settings, 'XXXX', { host: 'a' })).toBe(settings);
  });

  it('removes a bridge and keeps what was said about its accessories', () => {
    const settings: Settings = { ...empty, bridges: [hall], accessories: [{ id: K2, uuid: 'u-1' }] };
    const next = removeBridge(settings, '7F3A');
    expect(next.bridges).toEqual([]);
    expect(next.accessories).toEqual([{ id: K2, uuid: 'u-1' }]);
    expect(removeBridge(next, '7F3A')).toBe(next);
  });
});

describe('what an editor needs to know', () => {
  it('knows a thing as it would be by itself', () => {
    const settings: Settings = { ...empty, accessories: [{ id: K2, name: 'Door', show: 'light' }] };
    expect(plainOf(settings, devices, K2)).toMatchObject({ name: 'Porch', type: 'switch' });
    expect(thing(settings, K2)).toMatchObject({ name: 'Door', type: 'light' });
  });

  it('offers the keys and sockets of the bridge as a lamp’s switch', () => {
    const things = thingsOf(plain, empty);
    const lampThing = things.find((t) => t.id === `${COLOUR}/1`)!;
    expect(keysFor(things, lampThing).map((t) => t.id)).toEqual([K1, K2, `${PLUG}/1`]);
  });
});
