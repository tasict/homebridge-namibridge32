import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { thingsOf, type Thing } from '../../src/model/things';
import type { WireDevice } from '../../src/model/wire';
import type { StoredThing } from '../src/api';
import { changesOf, countsByBridge, existing, kindDiffers, storedOf, type Move } from '../src/logic/changes';
import { addBridge, editAccessory, removeBridge, setHistory, setMatter, setSplit } from '../src/logic/edit';
import { CLIMATE, CO2, COLOUR, LAMP, MOTION, PLUG, RADAR, WALL, co2, devices, radar, wall } from './home';

const saved: Settings = { platform: 'NamiBridge32', bridges: [{ id: '7F3A', host: '192.0.2.21' }] };
const homes = [{ id: '7F3A', devices }];
const K2 = `${WALL}/2`;

describe('changesOf', () => {
  it('finds nothing when nothing changed', () => {
    expect(changesOf(saved, saved, homes)).toEqual({ dirty: false, bridgesAdded: 0, bridgesRemoved: 0, arriving: 0, renamed: 0, broken: [], toMatter: 0, toHomeKit: 0 });
    // settings that were never saved and have nothing in them yet
    expect(changesOf(undefined, { platform: 'NamiBridge32', name: 'NamiBridge32' }, []).dirty).toBe(false);
  });

  it('finds nothing when something was changed and changed back', () => {
    const all = [...devices, radar];
    const there = [{ id: '7F3A', devices: all }];
    const before: Settings = {
      ...saved,
      addNew: false,
      accessories: [{ id: RADAR, dark: true, name: 'Desk' }, { id: K2, uuid: 'u' }],
      history: true,
    };
    const hidden = editAccessory(before, all, RADAR, { visible: false });
    expect(changesOf(before, hidden, there).dirty).toBe(true);
    expect(changesOf(before, editAccessory(hidden, all, RADAR, { visible: true }), there).dirty).toBe(false);
    const plainer: Settings = { ...saved, accessories: [{ id: K2, show: 'light' }, { id: RADAR, name: 'Desk' }] };
    const back = editAccessory(editAccessory(plainer, all, K2, { show: 'switch' }), all, K2, { show: 'light' });
    expect(back.accessories?.map((a) => a.id)).toEqual([RADAR, K2]);
    expect(changesOf(plainer, back, there).dirty).toBe(false);
  });

  it('takes a rename for harmless', () => {
    const now = editAccessory(saved, devices, K2, { name: 'Door' });
    expect(changesOf(saved, now, homes)).toMatchObject({ dirty: true, renamed: 1, broken: [] });
  });

  it('warns of another kind, and no longer when it is changed back', () => {
    const now = editAccessory(saved, devices, K2, { show: 'light' });
    expect(changesOf(saved, now, homes).broken).toEqual([{ id: K2, name: 'Porch', why: 'kind' }]);
    expect(changesOf(saved, editAccessory(now, devices, K2, { show: 'switch' }), homes).broken).toEqual([]);
  });

  it('warns of motion that becomes occupancy', () => {
    const now = editAccessory(saved, devices, MOTION, { show: 'occupancy' });
    expect(changesOf(saved, now, homes).broken).toEqual([{ id: MOTION, name: 'Hall motion', why: 'kind' }]);
  });

  it('warns of what is taken out, and counts what comes in', () => {
    const hidden = editAccessory(saved, devices, K2, { visible: false });
    expect(changesOf(saved, hidden, homes).broken).toEqual([{ id: K2, name: 'Porch', why: 'gone' }]);
    expect(changesOf(hidden, saved, homes)).toMatchObject({ arriving: 1, broken: [] });
  });

  it('warns of the key a lamp takes for its switch', () => {
    const now = editAccessory(saved, devices, `${LAMP}/1`, { power: K2 });
    const changes = changesOf(saved, now, homes);
    expect(changes.broken).toEqual([{ id: K2, name: 'Porch', why: 'gone' }]);
    // and the key it had before is an accessory now
    expect(changes.arriving).toBe(1);
  });

  it('warns of the accessory that splitting replaces', () => {
    const changes = changesOf(saved, setSplit(saved, CLIMATE, true), homes);
    expect(changes.broken).toEqual([{ id: CLIMATE, name: 'Climate', why: 'gone' }]);
    expect(changes.arriving).toBe(2);
  });

  it('does not warn of a lamp that only loses its colours', () => {
    const now = editAccessory(saved, devices, `${COLOUR}/1`, { colour: false, white: [200, 400] });
    expect(changesOf(saved, now, homes)).toMatchObject({ dirty: true, broken: [], renamed: 0 });
  });

  it('has nothing to warn of on a bridge that was just added', () => {
    const fresh: Settings = { platform: 'NamiBridge32' };
    const added: Settings = { ...fresh, bridges: saved.bridges };
    const now = editAccessory(editAccessory(added, devices, K2, { show: 'light' }), devices, MOTION, { visible: false });
    expect(existing(fresh, homes).size).toBe(0);
    expect(changesOf(fresh, now, homes)).toMatchObject({ dirty: true, bridgesAdded: 1, arriving: 5, broken: [] });
    expect(changesOf(undefined, now, homes).broken).toEqual([]);
  });

  it('warns of everything a removed bridge had', () => {
    const changes = changesOf(saved, removeBridge(saved, '7F3A'), homes);
    expect(changes.bridgesRemoved).toBe(1);
    expect(changes.broken).toHaveLength(6);
    expect(changes.broken.every((b) => b.why === 'gone')).toBe(true);
  });
});

// What Homebridge has stored is what HomeKit knows, whatever the settings say.
describe('with the accessories Homebridge has stored', () => {
  /** As the plugin stores them after a start with these settings. */
  const storedBy = (settings: Settings, of = devices, bridge = '7F3A'): StoredThing[] =>
    thingsOf(of, settings)
      .filter((thing) => !thing.hidden)
      .map((thing) => ({ thing, bridge }));
  const stored = storedBy(saved);
  const quiet = { dirty: false, bridgesAdded: 0, bridgesRemoved: 0, arriving: 0, renamed: 0, broken: [], toMatter: 0, toHomeKit: 0 };

  it('finds nothing when the settings come to what is stored', () => {
    expect(changesOf(saved, saved, homes, stored)).toEqual(quiet);
    expect(existing(saved, homes, stored).size).toBe(6);
  });

  it('warns as it does by the saved settings, and no longer when it is changed back', () => {
    const lit = editAccessory(saved, devices, K2, { show: 'light' });
    expect(changesOf(saved, lit, homes, stored).broken).toEqual([{ id: K2, name: 'Porch', why: 'kind' }]);
    expect(changesOf(saved, editAccessory(lit, devices, K2, { show: 'switch' }), homes, stored).broken).toEqual([]);
    const hidden = editAccessory(saved, devices, K2, { visible: false });
    expect(changesOf(saved, hidden, homes, stored).broken).toEqual([{ id: K2, name: 'Porch', why: 'gone' }]);
    const split = changesOf(saved, setSplit(saved, CLIMATE, true), homes, stored);
    expect(split.broken).toEqual([{ id: CLIMATE, name: 'Climate', why: 'gone' }]);
    expect(split.arriving).toBe(2);
    const keyed = changesOf(saved, editAccessory(saved, devices, `${LAMP}/1`, { power: K2 }), homes, stored);
    expect(keyed.broken).toEqual([{ id: K2, name: 'Porch', why: 'gone' }]);
    expect(changesOf(saved, editAccessory(saved, devices, K2, { name: 'Door' }), homes, stored)).toMatchObject({ renamed: 1, broken: [] });
  });

  it('takes an empty list for an answer: nothing is in HomeKit yet', () => {
    // by the saved settings six accessories would be there, and changing one a loss
    const lit = editAccessory(saved, devices, K2, { show: 'light' });
    expect(changesOf(saved, lit, homes).broken).toHaveLength(1);
    expect(changesOf(saved, lit, homes, [])).toMatchObject({ dirty: true, arriving: 6, broken: [] });
    expect(existing(saved, homes, []).size).toBe(0);
    expect(changesOf(saved, removeBridge(saved, '7F3A'), homes, [])).toMatchObject({ bridgesRemoved: 1, broken: [] });
  });

  it('goes by the saved settings where Homebridge can’t tell', () => {
    const lit = editAccessory(saved, devices, K2, { show: 'light' });
    expect(changesOf(saved, lit, homes, undefined)).toEqual(changesOf(saved, lit, homes));
    expect(existing(saved, homes, undefined)).toEqual(existing(saved, homes));
  });

  // (a)
  it('does not take an accessory for gone because its bridge’s devices aren’t known now', () => {
    const two: Settings = { ...saved, bridges: [...saved.bridges!, { id: 'C41D', host: '192.0.2.24' }] };
    const attic = storedBy(two, [radar], 'C41D');
    // the bridge C41D didn't answer, and nothing is stored of it
    const now = editAccessory(two, devices, K2, { name: 'Door' });
    expect(changesOf(two, now, homes, [...stored, ...attic])).toMatchObject({ dirty: true, renamed: 1, broken: [] });
    // it is still something HomeKit has
    expect(existing(two, homes, [...stored, ...attic]).has(RADAR)).toBe(true);
    // and a bridge that says it has no devices at all is no reason either
    expect(changesOf(two, now, [...homes, { id: 'C41D', devices: [] }], [...stored, ...attic]).broken).toEqual([]);
  });

  // (b)
  it('takes the accessories of a bridge that is out of the settings for gone', () => {
    const changes = changesOf(saved, removeBridge(saved, '7F3A'), homes, stored);
    expect(changes.bridgesRemoved).toBe(1);
    expect(changes.broken).toHaveLength(6);
    expect(changes.broken.every((b) => b.why === 'gone')).toBe(true);
    // also when the bridge can't be read, which the saved settings alone couldn't tell
    expect(changesOf(saved, removeBridge(saved, '7F3A'), [], stored).broken).toHaveLength(6);
    expect(changesOf(saved, removeBridge(saved, '7F3A'), []).broken).toHaveLength(0);
    // and whatever way its id is spelled
    const lower = stored.map((one) => ({ ...one, bridge: '7f3a' }));
    expect(changesOf(saved, saved, homes, lower).broken).toEqual([]);
    expect(changesOf(saved, removeBridge(saved, '7F3A'), homes, lower).broken).toHaveLength(6);
  });

  it('keeps an accessory whose device is on another bridge of the settings now', () => {
    const two: Settings = { ...saved, bridges: [...saved.bridges!, { id: 'C41D', host: '192.0.2.24' }] };
    const moved = [{ id: 'C41D', devices }];
    expect(changesOf(two, removeBridge(two, '7F3A'), moved, stored).broken).toEqual([]);
  });

  // (c)
  it('does not blame the page for an accessory whose device was removed at the bridge', () => {
    const without = devices.filter((device) => device.ieee !== PLUG);
    const here = [{ id: '7F3A', devices: without }];
    expect(changesOf(saved, saved, here, stored)).toEqual(quiet);
    const now = editAccessory(saved, without, K2, { show: 'light' });
    expect(changesOf(saved, now, here, stored).broken).toEqual([{ id: K2, name: 'Porch', why: 'kind' }]);
    // a device the bridge is still asking what it is makes nothing for now, which isn't the page's doing either
    const asked = devices.map((device) => (device.ieee === PLUG ? { ...device, ready: false, step: 2 } : device));
    expect(changesOf(saved, saved, [{ id: '7F3A', devices: asked }], stored).broken).toEqual([]);
    // but it goes with its bridge
    expect(changesOf(saved, removeBridge(saved, '7F3A'), here, stored).broken.map((b) => b.id)).toContain(`${PLUG}/1`);
  });

  // (d)
  it('still tells dirty, and bridges added and removed, by the saved settings', () => {
    const added = addBridge(saved, { id: 'C41D', host: '192.0.2.24' }, [radar]);
    const both = [...homes, { id: 'C41D', devices: [radar] }];
    expect(changesOf(saved, added, both, stored)).toMatchObject({ dirty: true, bridgesAdded: 1, bridgesRemoved: 0, arriving: 1, broken: [] });
    // a list that knows nothing of the settings changes neither
    expect(changesOf(saved, saved, homes, [])).toMatchObject({ dirty: false, bridgesAdded: 0, bridgesRemoved: 0 });
    expect(changesOf(undefined, { platform: 'NamiBridge32' }, [], stored).dirty).toBe(false);
    expect(changesOf(saved, setHistory(saved, true), homes, stored)).toEqual({ ...quiet, dirty: true });
  });

  // (e)
  it('goes on by what is stored after the settings were saved without a restart', () => {
    const lit = editAccessory(editAccessory(saved, devices, K2, { show: 'light' }), devices, MOTION, { visible: false });
    const breaks = [
      { id: K2, name: 'Porch', why: 'kind' },
      { id: MOTION, name: 'Hall motion', why: 'gone' },
    ];
    // just saved: nothing is unsaved, and HomeKit still has what it had
    expect(changesOf(lit, lit, homes, stored)).toMatchObject({ dirty: false, arriving: 0, broken: breaks });
    expect(kindsOf(existing(lit, homes, stored))).toEqual(kindsOf(existing(saved, homes)));
    // by the saved settings alone the page would take the light for what is there
    expect(changesOf(lit, lit, homes).broken).toEqual([]);
    // changed back on a later visit: nothing breaks after all
    expect(changesOf(lit, saved, homes, stored)).toMatchObject({ dirty: true, arriving: 0, broken: [] });
    expect(changesOf(lit, saved, homes).broken).toHaveLength(1);
  });

  // (f)
  it('reads a thing of an earlier version of the plugin, and one of a later', () => {
    const key = thingsOf(devices, saved).find((thing) => thing.id === K2)!;
    const early = { id: key.id, type: key.type, name: key.name } as Thing;
    const late = { ...thingsOf(devices, saved).find((thing) => thing.id === CLIMATE)!, kept: { days: 28 }, readings: undefined } as unknown as Thing;
    const list: StoredThing[] = [{ thing: early }, { thing: late, bridge: '7F3A' }];
    const one = [{ id: '7F3A', devices }];
    // both are what they were, as far as they say
    expect(changesOf(saved, saved, one, list).broken).toEqual([]);
    const lit = editAccessory(saved, devices, K2, { show: 'light' });
    expect(changesOf(saved, lit, one, list).broken).toEqual([{ id: K2, name: 'Porch', why: 'kind' }]);
    // hidden, its device is still there: that is the page's doing, also without a word on its bridge
    const hidden = editAccessory(saved, devices, K2, { visible: false });
    expect(changesOf(saved, hidden, one, [{ thing: key }]).broken).toEqual([{ id: K2, name: 'Porch', why: 'gone' }]);
    // an accessory that doesn't say where it came from isn't gone for being nowhere
    expect(changesOf(saved, saved, [], list).broken).toEqual([]);
  });

  // The plugin remembers every reading a sensor ever told; a bridge that just started lists what it has heard since.
  describe('of a sensor whose bridge hasn’t heard everything again', () => {
    const AIR = 'FADEC0DE0000000A';
    const air = (values: Record<string, number>): WireDevice => ({ ieee: AIR, name: 'Air', eps: [{ id: 1, device: 770, in: [0, 1026, 1029], values }] });
    const full = air({ Temperature: 24, Humidity: 47, CO2: 812 });
    const fresh = [{ id: '7F3A', devices: [air({ Temperature: 24 })] }];
    const said = (settings: Settings, id: string) => thingsOf(fresh[0].devices, settings).find((thing) => thing.id === id);

    it('doesn’t take the missing reading for another kind', () => {
      const whole = storedBy(saved, [full]);
      expect(whole[0].thing.readings!.map((r) => r.kind)).toEqual(['temperature', 'humidity', 'co2']);
      expect(said(saved, AIR)!.readings!.map((r) => r.kind)).toEqual(['temperature', 'humidity']);
      expect(changesOf(saved, saved, fresh, whole)).toEqual(quiet);
      // and the other way round: a reading HomeKit doesn't have yet
      expect(changesOf(saved, saved, [{ id: '7F3A', devices: [full] }], storedBy(saved, [air({})]))).toEqual(quiet);
    });

    it('doesn’t take the accessory of the missing reading for gone', () => {
      const split = setSplit(saved, AIR, true);
      const parts = storedBy(split, [full]);
      expect(parts.map((one) => one.thing.id)).toContain(`${AIR}/1/CO2`);
      expect(said(split, `${AIR}/1/CO2`)).toBeUndefined();
      expect(changesOf(split, split, fresh, parts)).toEqual(quiet);
    });

    it('still takes all of them for gone when the device is joined or split', () => {
      const split = setSplit(saved, AIR, true);
      const joined = changesOf(split, saved, fresh, storedBy(split, [full]));
      expect(joined.broken.map((b) => `${b.id} ${b.why}`)).toEqual([`${AIR}/1/Temperature gone`, `${AIR}/1/Humidity gone`, `${AIR}/1/CO2 gone`]);
      expect(joined.arriving).toBe(1);
      const parted = changesOf(saved, split, fresh, storedBy(saved, [full]));
      expect(parted.broken).toEqual([{ id: AIR, name: 'Air', why: 'gone' }]);
      expect(parted.arriving).toBe(2);
    });

    it('still warns of what a setting does to it', () => {
      expect(changesOf(saved, editAccessory(saved, fresh[0].devices, AIR, { visible: false }), fresh, storedBy(saved, [full])).broken).toEqual([
        { id: AIR, name: 'Air', why: 'gone' },
      ]);
    });
  });

  it('takes a reading that is shown as something else for another kind, and a reading more for none', () => {
    const both = [{ id: '7F3A', devices: [...devices, radar] }];
    const before = storedBy(saved, [...devices, radar]);
    const now = editAccessory(saved, both[0].devices, RADAR, { show: 'motion' });
    expect(changesOf(saved, now, both, before).broken).toEqual([{ id: RADAR, name: 'Study presence', why: 'kind' }]);
    expect(changesOf(saved, editAccessory(saved, both[0].devices, RADAR, { dark: 25 }), both, before)).toMatchObject({ dirty: true, broken: [] });
    const [key] = thingsOf([wall], {});
    expect(kindDiffers(key, { ...key, type: 'light' })).toBe(true);
    expect(kindDiffers(key, { ...key, name: 'Other', hidden: 'setting' })).toBe(false);
  });

  it('counts what each bridge has in HomeKit', () => {
    const both = [...stored, ...storedBy(saved, [radar], 'c41d'), { thing: thingsOf([wall], {})[0] }];
    expect([...countsByBridge(both)]).toEqual([
      ['7F3A', 6],
      ['C41D', 1],
    ]);
  });
});

// An accessory is in the Home app by HomeKit or over Matter. Going from one to the other makes it new there.
describe('with Matter', () => {
  const all = [...devices, co2];
  const here = [{ id: '7F3A', devices: all }];
  const storedBy = (settings: Settings, keep: (thing: Thing) => boolean = () => true): StoredThing[] =>
    thingsOf(all, settings)
      .filter((thing) => !thing.hidden && keep(thing))
      .map((thing) => ({ thing, bridge: '7F3A' }));
  const quiet = { dirty: false, bridgesAdded: 0, bridgesRemoved: 0, arriving: 0, renamed: 0, broken: [], toMatter: 0, toHomeKit: 0 };
  const inHomeKit = storedBy(saved);
  const wanted = setMatter(saved, true);
  /** All that can be is over Matter; the sensor for carbon dioxide stays. */
  const stays = storedBy(wanted, (thing) => thing.id === CO2);
  const moved = storedBy(wanted, (thing) => thing.id !== CO2);
  const over = moved.map((one) => one.thing.id);
  const there: Move = { over, able: true };
  const both = [...stays, ...moved];

  it('counts what leaves HomeKit for Matter, and takes none of it for new or broken', () => {
    expect(inHomeKit).toHaveLength(7);
    expect(changesOf(saved, wanted, here, inHomeKit, { over: [], able: true })).toEqual({ ...quiet, dirty: true, toMatter: 6 });
    // another kind or name on the way makes it no newer than it is
    const lit = editAccessory(editAccessory(wanted, all, K2, { show: 'light' }), all, MOTION, { name: 'Stairs' });
    expect(changesOf(saved, lit, here, inHomeKit, { over: [], able: true })).toEqual({ ...quiet, dirty: true, toMatter: 6 });
  });

  it('moves nothing as long as Matter isn’t there', () => {
    expect(changesOf(saved, wanted, here, inHomeKit, { over: [], able: false })).toEqual({ ...quiet, dirty: true });
  });

  it('goes on saying what will move until Homebridge has started again', () => {
    expect(changesOf(wanted, wanted, here, inHomeKit, { over: [], able: true })).toEqual({ ...quiet, toMatter: 6 });
    // and one left out since is gone, not moved
    const hidden = editAccessory(wanted, all, K2, { visible: false });
    expect(changesOf(wanted, hidden, here, inHomeKit, { over: [], able: true })).toMatchObject({ toMatter: 5, broken: [{ id: K2, name: 'Porch', why: 'gone' }] });
  });

  it('finds nothing when all is where it is meant to be', () => {
    expect(both).toHaveLength(7);
    expect(changesOf(wanted, wanted, here, both, there)).toEqual(quiet);
    expect(existing(wanted, here, both).size).toBe(7);
    // by what HomeKit has alone, all of Matter would be new
    expect(changesOf(wanted, wanted, here, stays, there).arriving).toBe(6);
  });

  it('warns of one over Matter as of one in HomeKit', () => {
    const hidden = editAccessory(wanted, all, K2, { visible: false });
    expect(changesOf(wanted, hidden, here, both, there)).toMatchObject({ broken: [{ id: K2, name: 'Porch', why: 'gone' }], toMatter: 0, toHomeKit: 0 });
    const lit = editAccessory(wanted, all, K2, { show: 'light' });
    expect(changesOf(wanted, lit, here, both, there).broken).toEqual([{ id: K2, name: 'Porch', why: 'kind' }]);
    expect(changesOf(wanted, editAccessory(wanted, all, K2, { name: 'Door' }), here, both, there)).toMatchObject({ renamed: 1, broken: [] });
    expect(changesOf(wanted, removeBridge(wanted, '7F3A'), here, both, there).broken).toHaveLength(7);
  });

  it('lets the readings beside carbon dioxide move once they are apart', () => {
    const split = setSplit(wanted, CO2, true);
    const changes = changesOf(wanted, split, here, both, there);
    expect(changes.broken).toEqual([{ id: CO2, name: 'Air', why: 'gone' }]);
    expect(changes).toMatchObject({ arriving: 3, toMatter: 0, toHomeKit: 0 });
  });

  it('counts what comes back to HomeKit', () => {
    const back = setMatter(wanted, false, wanted, true);
    expect(changesOf(wanted, back, here, both, there)).toEqual({ ...quiet, dirty: true, toHomeKit: 6 });
    // saved, and Homebridge not started since
    expect(changesOf(back, back, here, both, there)).toEqual({ ...quiet, toHomeKit: 6 });
    // and asked for again before that: nothing happens after all
    expect(changesOf(back, wanted, here, both, there)).toEqual({ ...quiet, dirty: true });
  });

  it('counts them as coming back when Matter is gone from under them', () => {
    expect(changesOf(wanted, wanted, here, both, { over, able: false })).toEqual({ ...quiet, toHomeKit: 6 });
  });

  it('goes by the saved settings where nobody can tell', () => {
    expect(changesOf(wanted, wanted, here)).toEqual(quiet);
    expect(changesOf(wanted, setMatter(wanted, false, wanted), here)).toEqual({ ...quiet, dirty: true, toHomeKit: 6 });
    expect(changesOf(saved, wanted, here)).toEqual({ ...quiet, dirty: true, toMatter: 6 });
  });
});

describe('storedOf', () => {
  const [key] = thingsOf([wall], {});
  const cached = (context: unknown, more: Record<string, unknown> = {}) => ({
    plugin: 'homebridge-namibridge32',
    platform: 'NamiBridge32',
    displayName: 'Shown name',
    UUID: '6f1c2d6e-0f0e-4a51-9f6e-2d1f6b6f0a11',
    category: 8,
    services: [],
    context,
    ...more,
  });

  it('takes the plugin’s accessories with their things', () => {
    expect(storedOf([cached({ thing: key, bridge: '7F3A' })])).toEqual([{ thing: key, bridge: '7F3A' }]);
    expect(storedOf([])).toEqual([]);
  });

  it('leaves out what belongs to another platform', () => {
    expect(storedOf([cached({ some: 'thing' }, { platform: 'Other' }), cached({ thing: key, bridge: '7F3A' })])).toHaveLength(1);
    expect(storedOf([cached(undefined, { platform: 'Other' }), null, 'text'])).toEqual([]);
  });

  it('can’t go by a list with an accessory that has no thing', () => {
    expect(storedOf([cached({ thing: key, bridge: '7F3A' }), cached({})])).toBeUndefined();
    expect(storedOf([cached(undefined)])).toBeUndefined();
    expect(storedOf([cached({ thing: 'a lamp' })])).toBeUndefined();
    expect(storedOf([cached({ thing: { name: 'No id' } })])).toBeUndefined();
    expect(storedOf([cached({ thing: { id: key.id } })])).toBeUndefined();
    expect(storedOf(undefined)).toBeUndefined();
    expect(storedOf({ accessories: [] })).toBeUndefined();
  });

  it('fills in what an earlier version left out, and keeps what a later one added', () => {
    const [one] = storedOf([cached({ thing: { id: key.id, type: 'switch', future: [1] } })])!;
    expect(one).toEqual({ thing: { id: key.id, type: 'switch', name: 'Shown name', device: WALL, choices: [], readings: undefined, future: [1] } });
    expect(one.bridge).toBeUndefined();
    const odd = storedOf([cached({ thing: { id: CLIMATE, type: 'sensor', name: '', readings: [null, 5, { ep: 1, kind: 'temperature' }] }, bridge: 7 }, { displayName: 9 })])!;
    expect(odd[0].thing.name).toBe(CLIMATE);
    expect(odd[0].thing.readings).toEqual([{ ep: 1, kind: 'temperature' }]);
    expect(odd[0].bridge).toBeUndefined();
    expect(storedOf([cached({ thing: { id: CLIMATE, type: 'sensor', readings: 'many' } })])![0].thing.readings).toBeUndefined();
  });
});

function kindsOf(things: Map<string, Thing>): string[] {
  return [...things.values()].map((thing) => `${thing.id} ${thing.type}`).sort();
}
