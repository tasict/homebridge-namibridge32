import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { thingsOf, type Thing } from '../../src/model/things';
import type { MatterState } from '../src/api';
import { editAccessory, setMatter, setSplit } from '../src/logic/edit';
import { asks, awaits, isOlder, isOn, matterOf, openedWith, overOnly, pointsTo, unlistedOf, type MatterInput, type Opened } from '../src/logic/matter';
import { CO2, REMOTE, WALL, co2, devices, leak, remote } from './home';

const all = [...devices, co2, leak, remote];
const K2 = `${WALL}/2`;
const bridges = [{ id: '7F3A', host: '192.0.2.21' }];
/** In HomeKit: a key shown as a fan, and one of every kind beside it. */
const saved: Settings = { platform: 'NamiBridge32', bridges, accessories: [{ id: K2, show: 'fan' }] };
const wanted = setMatter(saved, true);
const shown = (settings: Settings) => thingsOf(all, settings).filter((thing) => !thing.hidden);
const ids = (things: Thing[]) => things.map((thing) => thing.id);
const moved = shown(wanted)
  .filter((thing) => thing.id !== CO2)
  .map((thing) => ({ thing }));

const homebridge = (more: Partial<MatterState> = {}): MatterState => ({ homebridge: '2.6.0', own: false, on: true, over: [], ...more });
const pairing = (homes: number) => ({ code: '3497-011-2332', qr: '<svg></svg>', homes });
/** As the page asks: what HomeKit has is everything that isn't over Matter. */
const ask = (now: Settings, state: MatterState | undefined, more: Partial<MatterInput> = {}) => {
  const things = shown(now);
  const over = (state?.over ?? []).map((one) => one.thing.id);
  return matterOf({ saved, now, state, things, over, exists: new Map(ids(shown(saved)).map((id) => [id, true])), ...more });
};

describe('isOlder', () => {
  it('compares versions as Homebridge does', () => {
    expect(isOlder('2.5.1')).toBe(false);
    expect(isOlder('2.6.0')).toBe(false);
    expect(isOlder('3.0.0')).toBe(false);
    expect(isOlder('2.10.0')).toBe(false);
    expect(isOlder('2.5.0')).toBe(true);
    expect(isOlder('1.8.5')).toBe(true);
    expect(isOlder('v2.4.2')).toBe(true);
    // a beta comes before its release, and after the release before it
    expect(isOlder('2.5.1-beta.3')).toBe(true);
    expect(isOlder('2.6.0-beta.1')).toBe(false);
  });

  it('takes a version nobody tells for new enough', () => {
    expect(isOlder('')).toBe(false);
    expect(isOlder('latest')).toBe(false);
  });
});

describe('what the page warns of', () => {
  it('names the accessories that stay in HomeKit, and those the Home app may not show', () => {
    const view = ask(saved, homebridge());
    expect(view.staying).toEqual(['Air']);
    expect(view.unlisted).toEqual({ kinds: ['leak', 'fan', 'remote'], names: ['Porch', 'Sink', 'Remote'] });
    // of those that are ticked, as the page has them now
    const fewer = editAccessory(editAccessory(saved, all, K2, { show: 'switch' }), all, REMOTE, { visible: false });
    expect(ask(fewer, homebridge()).unlisted).toEqual({ kinds: ['leak'], names: ['Sink'] });
  });

  it('lets the other readings of a sensor for carbon dioxide move once they are apart', () => {
    const view = ask(setSplit(saved, CO2, true), homebridge());
    expect(view.staying).toEqual(['Air']);
    expect(shown(setSplit(saved, CO2, true)).filter((thing) => thing.device === CO2)).toHaveLength(3);
  });

  it('warns of a remote whatever it has of keys, and of nothing that stays in HomeKit', () => {
    const [whole] = thingsOf([remote], {});
    expect(unlistedOf(whole)).toEqual(['remote']);
    const keys = thingsOf([remote], { devices: [{ id: REMOTE, split: true }] });
    expect(keys).toHaveLength(4);
    expect(new Set(keys.flatMap(unlistedOf))).toEqual(new Set(['remote']));
    const both: Thing = { ...thingsOf([co2], {})[0], readings: [...thingsOf([co2], {})[0].readings!, ...thingsOf([leak], {})[0].readings!] };
    expect(ask(saved, homebridge(), { things: [both] })).toMatchObject({ staying: ['Air'], unlisted: { kinds: [], names: [] } });
  });

  it('counts what would leave HomeKit', () => {
    expect(ask(saved, homebridge())).toMatchObject({ movable: 8, over: 0 });
    // nothing of a home that isn't in the Home app yet
    expect(ask(saved, homebridge(), { exists: new Map() }).movable).toBe(0);
    // nor what is over Matter already
    expect(ask(wanted, homebridge({ over: moved }), { saved: wanted }).movable).toBe(0);
  });
});

describe('how far it is', () => {
  it('is off for those who never asked', () => {
    expect(ask(saved, homebridge())).toMatchObject({ phase: 'off', wanted: false, tooOld: false, able: true, own: false });
    expect(ask(saved, homebridge({ on: false }))).toMatchObject({ phase: 'off', able: false });
    expect(ask(saved, undefined)).toMatchObject({ phase: 'off', able: true, homebridge: '' });
  });

  it('can’t be turned on with a Homebridge from before it, but off', () => {
    expect(ask(saved, homebridge({ homebridge: '2.4.2' }))).toMatchObject({ phase: 'off', tooOld: true, homebridge: '2.4.2' });
    expect(ask(wanted, homebridge({ homebridge: '2.4.2' }), { saved: wanted })).toMatchObject({ phase: 'old', wanted: true, able: false });
    expect(ask(saved, homebridge({ homebridge: '' })).tooOld).toBe(false);
  });

  it('is to be saved, then waits for the restart', () => {
    expect(ask(wanted, homebridge()).phase).toBe('unsaved');
    expect(ask(wanted, homebridge(), { saved: wanted }).phase).toBe('restart');
    // a bridge that was paired for something else before doesn't say that Homebridge has started with this
    expect(ask(wanted, homebridge({ pairing: pairing(1) }), { saved: wanted }).phase).toBe('restart');
  });

  it('is to be paired once accessories are over Matter', () => {
    expect(ask(wanted, homebridge({ over: moved, pairing: pairing(0) }), { saved: wanted })).toMatchObject({ phase: 'pair', over: 8, pairing: { code: '3497-011-2332' } });
    expect(ask(wanted, homebridge({ over: moved, pairing: pairing(2) }), { saved: wanted }).phase).toBe('paired');
    // the code isn't there yet
    const early = ask(wanted, homebridge({ over: moved }), { saved: wanted });
    expect(early.phase).toBe('pair');
    expect(early.pairing).toBeUndefined();
  });

  it('doesn’t wait for one that Matter didn’t take', () => {
    expect(ask(wanted, homebridge({ over: moved.slice(1), pairing: pairing(1) }), { saved: wanted }).phase).toBe('paired');
  });

  it('goes by the pairing where nothing can move', () => {
    const things = shown(saved).filter((thing) => thing.id === CO2);
    expect(ask(wanted, homebridge(), { saved: wanted, things }).phase).toBe('restart');
    expect(ask(wanted, homebridge({ pairing: pairing(0) }), { saved: wanted, things }).phase).toBe('pair');
    expect(ask(wanted, homebridge({ pairing: pairing(1) }), { saved: wanted, things: [] }).phase).toBe('paired');
  });

  it('is blocked while Matter is off for Homebridge’s main bridge', () => {
    expect(ask(wanted, homebridge({ on: false }))).toMatchObject({ phase: 'blocked', able: false, own: false });
    expect(ask(wanted, homebridge({ on: false, over: moved }), { saved: wanted })).toMatchObject({ phase: 'blocked', over: 8 });
  });

  it('goes back by the same steps', () => {
    const back = setMatter(wanted, false, wanted, true);
    expect(ask(back, homebridge({ over: moved, pairing: pairing(1) }), { saved: wanted }).phase).toBe('back');
    expect(ask(back, homebridge({ over: moved, pairing: pairing(1) }), { saved: back }).phase).toBe('backRestart');
    expect(ask(back, homebridge({ pairing: pairing(1) }), { saved: back }).phase).toBe('off');
    // asked for, saved and taken back before Homebridge ever started with it
    expect(ask(saved, homebridge(), { saved: wanted }).phase).toBe('off');
  });

  it('says so when nobody can tell', () => {
    expect(ask(wanted, undefined, { saved: wanted })).toMatchObject({ phase: 'unknown', able: true });
    expect(ask(wanted, undefined).phase).toBe('unsaved');
  });

  it('asks Homebridge again only while a restart or a pairing is awaited', () => {
    expect((['restart', 'backRestart', 'pair'] as const).map(awaits)).toEqual([true, true, true]);
    expect((['off', 'unsaved', 'paired', 'old', 'blocked', 'back', 'unknown'] as const).map(awaits)).toEqual([false, false, false, false, false, false, false]);
  });
});

describe('the switch', () => {
  const paired = homebridge({ over: moved, pairing: pairing(1) });

  it('asks before a turn that costs what the home app has', () => {
    // from HomeKit to Matter
    expect(asks(ask(saved, homebridge()))).toBe(true);
    // and back
    expect(asks(ask(wanted, paired, { saved: wanted }))).toBe(true);
    expect(asks(ask(wanted, homebridge({ over: moved }), { saved: wanted }))).toBe(true);
  });

  it('takes back at once what hasn’t happened yet', () => {
    expect(asks(ask(wanted, homebridge()))).toBe(false);
    expect(asks(ask(wanted, homebridge(), { saved: wanted }))).toBe(false);
    expect(asks(ask(wanted, homebridge({ on: false }), { saved: wanted }))).toBe(false);
    expect(asks(ask(wanted, homebridge({ homebridge: '2.4.2' }), { saved: wanted }))).toBe(false);
    // on the way back, saved or not: the accessories are over Matter still
    expect(asks(ask(saved, paired, { saved: wanted }))).toBe(false);
    expect(asks(ask(saved, paired))).toBe(false);
  });

  it('asks as well when nobody can tell, as long as nothing is known to be over', () => {
    expect(asks(ask(saved, undefined))).toBe(true);
    expect(asks(ask(wanted, undefined, { saved: wanted }))).toBe(false);
  });
});

describe('the pointer at the top', () => {
  const toPair = ask(wanted, homebridge({ over: moved, pairing: pairing(0) }), { saved: wanted });
  const blocked = ask(wanted, homebridge({ on: false }), { saved: wanted });
  const off = ask(saved, homebridge({ on: false }), { saved: wanted });

  it('is there for somebody who opens the page with something left to do', () => {
    expect(pointsTo(toPair, 'pair')).toBe('pair');
    expect(pointsTo(blocked, 'blocked')).toBe('blocked');
    // the accessories are over, and the code isn’t there yet
    expect(pointsTo(ask(wanted, homebridge({ over: moved }), { saved: wanted }), 'pair')).toBeUndefined();
    for (const quiet of [ask(saved, homebridge()), ask(wanted, homebridge(), { saved: wanted }), ask(wanted, homebridge({ over: moved, pairing: pairing(1) }), { saved: wanted })]) {
      expect(pointsTo(quiet, quiet.phase)).toBeUndefined();
    }
  });

  it('isn’t there when it comes to that while the page is open', () => {
    // saved on this visit, and Homebridge has started again since
    expect(pointsTo(toPair, 'restart')).toBeUndefined();
    expect(pointsTo(toPair, null)).toBeUndefined();
    // Homebridge hasn’t said anything yet
    expect(pointsTo(blocked, undefined)).toBeUndefined();
  });

  it('remembers what the visit began with, once Homebridge has said', () => {
    let opened: Opened;
    opened = openedWith(opened, 'unknown', false);
    expect(opened).toBeUndefined();
    opened = openedWith(opened, 'blocked', true);
    expect(opened).toBe('blocked');
    expect(openedWith(opened, 'blocked', true)).toBe('blocked');
  });

  it('is gone for good once the page has left where it began', () => {
    // turned off and on again in the same visit
    let opened: Opened = openedWith(undefined, blocked.phase, true);
    expect(pointsTo(blocked, opened)).toBe('blocked');
    opened = openedWith(opened, off.phase, true);
    expect(opened).toBeNull();
    opened = openedWith(opened, blocked.phase, true);
    expect(opened).toBeNull();
    expect(pointsTo(blocked, opened)).toBeUndefined();
  });
});

describe('on a bridge of the plugin’s own', () => {
  const child = (more: Record<string, unknown> = {}): Settings => ({ ...saved, _bridge: { username: '0E:5C:9A:21:7F:3A', ...more } });
  const own = (more: Partial<MatterState> = {}) => homebridge({ own: true, on: false, ...more });

  it('reads the bridge’s settings as Homebridge does', () => {
    expect([true, {}, { enabled: true }, { port: 5541 }].map(isOn)).toEqual([true, true, true, true]);
    expect([undefined, false, null, { enabled: false }, 'yes'].map(isOn)).toEqual([false, false, false, false, false]);
  });

  it('turns Matter on for the bridge with the switch, to be saved with it', () => {
    const before = child();
    expect(ask(before, own(), { saved: before })).toMatchObject({ phase: 'off', own: true, able: false });
    const now = setMatter(before, true, before);
    expect(ask(now, own(), { saved: before })).toMatchObject({ phase: 'unsaved', able: true });
    expect(ask(now, own({ on: true }), { saved: now }).phase).toBe('restart');
  });

  it('is blocked when Matter was turned off for the bridge since, until it is on again and saved', () => {
    const stuck = { ...child({ matter: { enabled: false } }), matter: true };
    expect(ask(stuck, own(), { saved: stuck })).toMatchObject({ phase: 'blocked', able: false });
    const on = setMatter(stuck, true, stuck);
    expect(ask(on, own(), { saved: stuck })).toMatchObject({ phase: 'unsaved', able: true });
  });

  it('knows its bridge by the settings when Homebridge says nothing', () => {
    expect(ask(child(), undefined, { saved: child() })).toMatchObject({ own: true, able: false });
  });

  it('warns that what is in HomeKit shows up nowhere while HomeKit is off for the bridge', () => {
    for (const hap of [false, { enabled: false }]) {
      const off = child({ hap, matter: true });
      expect(ask(off, own({ on: true }), { saved: off })).toMatchObject({ hapOff: true, nowhere: 'all' });
      const on = setMatter(off, true, off);
      expect(ask(on, own({ on: true, over: moved, pairing: pairing(1) }), { saved: on })).toMatchObject({ hapOff: true, nowhere: 'some' });
      // nothing stays: nothing to warn of
      const things = shown(on).filter((thing) => thing.id !== CO2);
      expect(ask(on, own({ on: true, over: moved }), { saved: on, things }).nowhere).toBeUndefined();
    }
    for (const hap of [undefined, true, { enabled: true }, {}]) {
      expect(ask(child({ hap }), own(), { saved: child({ hap }) })).toMatchObject({ hapOff: false });
    }
    // on the main bridge that isn't the plugin's to know
    expect(ask(saved, homebridge()).hapOff).toBe(false);
  });
});

describe('overOnly', () => {
  it('takes what HomeKit has as well for HomeKit’s', () => {
    const state = homebridge({ over: moved });
    expect(overOnly(state)).toEqual(moved);
    expect(overOnly(state, [moved[0]])).toEqual(moved.slice(1));
    expect(overOnly(state, shown(wanted).map((thing) => ({ thing })))).toEqual([]);
    expect(overOnly(undefined)).toEqual([]);
  });
});
