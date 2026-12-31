// HomeKit or Matter, for the whole plugin: how far the way from one to the
// other has been gone, and what the page has to warn of on it. Pure: the
// settings, Homebridge's word and the accessories in, a description out.
import { MATTER_HOMEBRIDGE, missingInMatter, unlistedByApple } from '../../../src/model/matter.js';
import type { Settings } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { MatterState, StoredThing } from '../api.js';

export type Phase =
  /** In HomeKit, and nothing is over Matter. */
  | 'off'
  /** Asked for on this visit, to be saved. */
  | 'unsaved'
  /** Saved; Homebridge hasn't started with it since. */
  | 'restart'
  /** Over Matter, and no home app has it yet. */
  | 'pair'
  | 'paired'
  /** Asked for, but Homebridge is from before Matter. */
  | 'old'
  /** Asked for, but Matter is off for the bridge of Homebridge the plugin runs on. */
  | 'blocked'
  /** On the way back to HomeKit, to be saved. */
  | 'back'
  /** The same, saved: the accessories are over Matter until Homebridge starts again. */
  | 'backRestart'
  /** Asked for and saved, and nobody can tell what came of it. */
  | 'unknown';

/** What Matter has a type for and Apple doesn't name among what the Home app shows. */
export type Unlisted = 'leak' | 'smoke' | 'co' | 'fan' | 'remote';
const UNLISTED: readonly Unlisted[] = ['leak', 'smoke', 'co', 'fan', 'remote'];

export interface MatterView {
  phase: Phase;
  /** The settings on the page ask for Matter. */
  wanted: boolean;
  /** Homebridge is from before Matter: it can be turned off here, and not on. */
  tooOld: boolean;
  /** Homebridge's version, or '' if nobody says. */
  homebridge: string;
  /** The plugin runs on a bridge of its own, whose Matter the page may turn on. */
  own: boolean;
  /** Matter will be there at the next start of Homebridge, as far as anybody can tell. */
  able: boolean;
  /** HomeKit is off for the plugin's own bridge: what is in HomeKit shows up nowhere. */
  hapOff: boolean;
  /** That is so for `some` accessories now, or for `all` of them. */
  nowhere?: 'some' | 'all';
  /** How many accessories are over Matter now. */
  over: number;
  /** How many are in HomeKit now and can be over Matter. */
  movable: number;
  /** Names of those that stay in HomeKit, since Matter has nothing for what they tell. */
  staying: string[];
  /** Those that move, and that the Home app may not show. */
  unlisted: { kinds: Unlisted[]; names: string[] };
  pairing?: MatterState['pairing'];
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

/** As Homebridge reads it: `true`, or settings that don't say `"enabled": false`. */
export const isOn = (flag: unknown): boolean => flag === true || (isRecord(flag) && flag.enabled !== false);
const isOff = (flag: unknown): boolean => flag === false || (isRecord(flag) && flag.enabled === false);

/**
 * Whether a version of Homebridge is from before `least`. One that says
 * nothing isn't; a beta of `least` itself is, as Homebridge sees it.
 */
export function isOlder(version: string, least: string = MATTER_HOMEBRIDGE): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-)?/.exec(version.trim());
  if (!match) {
    return false;
  }
  const wanted = least.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    const part = Number(match[index + 1]);
    if (part !== wanted[index]) {
      return part < wanted[index];
    }
  }
  return match[4] !== undefined;
}

/**
 * What is over Matter and HomeKit doesn't have as well. What both have is
 * HomeKit's: Homebridge's list of Matter goes on naming accessories after
 * Matter was turned off for the bridge, when the plugin has made them anew in
 * HomeKit and can't take them out of Matter.
 */
export function overOnly(state: MatterState | undefined, stored?: StoredThing[]): StoredThing[] {
  const here = new Set((stored ?? []).map((one) => one.thing.id));
  return (state?.over ?? []).filter(({ thing }) => !here.has(thing.id));
}

/** What of a thing the Home app may not show over Matter, always in the same order. */
export function unlistedOf(thing: Pick<Thing, 'type' | 'readings'>): Unlisted[] {
  const kinds: string[] = unlistedByApple(thing);
  return UNLISTED.filter((kind) => kinds.includes(kind));
}

export interface MatterInput {
  /** The settings on disk, and those on the page. */
  saved: Settings | undefined;
  now: Settings;
  /** Undefined when nobody can tell. */
  state: MatterState | undefined;
  /** The accessories the page's settings come to, without those kept out of the home app. */
  things: Thing[];
  /** The ids of overOnly(). */
  over: readonly string[];
  /** What the home app has by now, in HomeKit or over Matter, by id. */
  exists: ReadonlyMap<string, unknown>;
}

export function matterOf({ saved, now, state, things, over, exists }: MatterInput): MatterView {
  const wanted = now.matter === true;
  const own = now._bridge !== undefined;
  const homebridge = state?.homebridge ?? '';
  const tooOld = isOlder(homebridge);
  // Of a bridge of its own the settings on the page say it; of the main one only Homebridge does.
  const bridgeOn = own ? isOn(now._bridge?.matter) : (state?.on ?? true);
  const able = !tooOld && bridgeOn;

  const gone = new Set(over);
  const can = things.filter((thing) => missingInMatter(thing).length === 0);
  const staying = things.filter((thing) => missingInMatter(thing).length > 0).map((thing) => thing.name);
  const shy = can.filter((thing) => unlistedOf(thing).length > 0);
  const kinds = new Set(shy.flatMap(unlistedOf));

  const hapOff = own && isOff(now._bridge?.hap);
  const inHomeKit = wanted && able ? staying.length : things.length;
  const view: MatterView = {
    phase: 'off',
    wanted,
    tooOld,
    homebridge,
    own,
    able,
    hapOff,
    over: over.length,
    movable: can.filter((thing) => exists.has(thing.id) && !gone.has(thing.id)).length,
    staying,
    unlisted: { kinds: UNLISTED.filter((kind) => kinds.has(kind)), names: shy.map((thing) => thing.name) },
    ...(hapOff && inHomeKit > 0 ? { nowhere: inHomeKit < things.length ? ('some' as const) : ('all' as const) } : {}),
    ...(state?.pairing ? { pairing: state.pairing } : {}),
  };

  const was = saved?.matter === true;
  if (!wanted) {
    return { ...view, phase: over.length === 0 ? 'off' : was ? 'back' : 'backRestart' };
  }
  if (tooOld) {
    return { ...view, phase: 'old' };
  }
  if (!bridgeOn) {
    return { ...view, phase: 'blocked' };
  }
  if (!was || (own && !isOn(saved?._bridge?.matter))) {
    return { ...view, phase: 'unsaved' };
  }
  if (!state) {
    return { ...view, phase: 'unknown' };
  }
  // Whether Homebridge has started with it is seen by what is over Matter. Whether
  // all of it is there isn't asked: one that Matter didn't take would keep the page waiting.
  const started = over.length > 0 || (can.length === 0 && state.pairing !== undefined);
  if (!started) {
    return { ...view, phase: 'restart' };
  }
  return { ...view, phase: (state.pairing?.homes ?? 0) > 0 ? 'paired' : 'pair' };
}

/** Whether the page has to ask Homebridge again by itself: a restart or a pairing is awaited. */
export function awaits(phase: Phase): boolean {
  return phase === 'restart' || phase === 'backRestart' || phase === 'pair';
}

/**
 * Whether a press of the switch is asked about first. Only a turn that costs what the home app
 * has of the accessories is; one that takes back what was only asked for is done at once.
 */
export function asks(view: Pick<MatterView, 'wanted' | 'over'>): boolean {
  return view.wanted === (view.over > 0);
}

/** The phase a visit began with, `undefined` before Homebridge has said, `null` once the page has left it. */
export type Opened = Phase | null | undefined;

export function openedWith(was: Opened, phase: Phase, known: boolean): Opened {
  if (was === undefined) {
    return known ? phase : undefined;
  }
  return was === phase ? was : null;
}

/**
 * What the top of the page points down to: the switch is at its end, below every accessory. Only
 * for somebody who opens the page and finds it so. When it comes to that later, the reader is at
 * the end already, and a line at the top would push away what is being read.
 */
export function pointsTo(view: Pick<MatterView, 'phase' | 'pairing'>, opened: Opened): 'pair' | 'blocked' | undefined {
  if (opened !== view.phase) {
    return undefined;
  }
  if (view.phase === 'pair') {
    return view.pairing ? 'pair' : undefined;
  }
  return view.phase === 'blocked' ? 'blocked' : undefined;
}
