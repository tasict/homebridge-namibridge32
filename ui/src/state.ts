// What the page holds of each bridge, and small things its sections share.
import { BridgeHome } from '../../src/bridge/home.js';
import type { WireDevice } from '../../src/model/wire.js';
import type { BridgeContents, BridgeNews, ReadResult } from './api.js';

/** What is known of one bridge, in the settings or only offered. */
export interface Known {
  reading: boolean;
  /** Its last answer. */
  result?: ReadResult;
  /** Its devices: what they are by all that was ever heard, and not how they are now. */
  devices?: WireDevice[];
  /** How they are now, by the same rules as in HomeKit. Undefined as long as the bridge hasn't told. */
  home?: BridgeHome;
  /** To ask the bridge for what is new. */
  rev?: number;
  /** When `devices` are from, if the bridge didn't tell them just now. */
  at?: number;
  /** Until when it takes no password, after too many wrong ones. */
  lockedUntil?: number;
  /** The password its last answer was given to. */
  password?: string;
}

/** What a bridge told, as it is held. */
export function homeOf(contents: BridgeContents): Pick<Known, 'home' | 'devices' | 'rev'> {
  const home = new BridgeHome(contents.bridge.id, { id: contents.bridge.id, at: 0, devices: contents.before, gone: {} });
  home.online = true;
  home.take(contents.devices, true, contents.state);
  return { home, devices: devicesOf(home), rev: contents.rev };
}

/** Takes news in. The same object comes back when there was none. */
export function withNews(known: Known, news: BridgeNews): Known {
  if (!known.home) {
    return known;
  }
  const { changed, shape } = known.home.take(news.devices, news.all, news.state);
  return changed.size === 0 && news.rev === known.rev
    ? known
    : { ...known, rev: news.rev, devices: shape || news.all ? devicesOf(known.home) : known.devices };
}

/** All that are on the bridge, those it is still asking what they are included. */
const devicesOf = (home: BridgeHome) => [...home.live.values()].map((device) => home.remembered.get(device.ieee) ?? device);

/** Something that was just done, said where it happened. */
export interface Note {
  text: string;
  undo?: () => void;
}

/** What a rejected request says, in words. */
export function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return typeof error === 'string' ? error : '';
}
