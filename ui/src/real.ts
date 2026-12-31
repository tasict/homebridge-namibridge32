// The Api of the page inside the Homebridge UI, by `window.homebridge`.
import '@homebridge/plugin-ui-utils/ui.interface';

import { PLATFORM_NAME, type Settings } from '../../src/model/settings.js';
import type { Api, FoundBridge, MatterState, NewsResult, ReadResult } from './api.js';
import { storedOf } from './logic/changes.js';

export function realApi(): Api {
  const hb = window.homebridge;
  /** The other blocks of this plugin, if config.json has several: they are kept, and in their places. */
  let others: Record<string, unknown>[] = [];
  let place = 0;
  /** All that has been in our block since the page was opened. */
  const members = new Set<string>();

  return {
    async find(onFound) {
      const listener = (event: Event) => onFound((event as MessageEvent<FoundBridge>).data);
      hb.addEventListener('bridge-found', listener);
      try {
        const all: unknown = await hb.request('/bridges/find');
        return Array.isArray(all) ? (all as FoundBridge[]) : [];
      } finally {
        hb.removeEventListener('bridge-found', listener);
      }
    },

    async read(at) {
      try {
        return (await hb.request('/bridges/read', at)) as ReadResult;
      } catch {
        // the plugin's own server didn't answer; to the page that is the same
        return { ok: false, error: 'no_answer' };
      }
    },

    async news(at) {
      try {
        return (await hb.request('/bridges/news', at)) as NewsResult;
      } catch {
        return { ok: false, error: 'no_answer' };
      }
    },

    async settings() {
      const blocks = await hb.getPluginConfig();
      const list = Array.isArray(blocks) ? blocks : [];
      const own = list.find((block) => block.platform === PLATFORM_NAME) ?? list[0];
      others = list.filter((block) => block !== own);
      place = Math.max(0, list.indexOf(own));
      Object.keys(own ?? {}).forEach((key) => members.add(key));
      return own as Settings | undefined;
    },

    async accessories() {
      // A Homebridge UI from before it could tell has no such method, and one
      // that can't read its cache says so: both leave the page to its guess.
      try {
        return typeof hb.getCachedAccessories === 'function' ? storedOf(await hb.getCachedAccessories()) : undefined;
      } catch {
        return undefined;
      }
    },

    async matter() {
      try {
        const state = (await hb.request('/matter')) as Omit<MatterState, 'homebridge' | 'over'> & { over: unknown };
        // It is there, though the type of plugin-ui-utils doesn't have it
        const env = hb.serverEnv?.env as { homebridgeVersion?: string } | undefined;
        return { homebridge: env?.homebridgeVersion ?? '', ...state, over: storedOf(state.over) ?? [] };
      } catch {
        return undefined;
      }
    },

    async change(settings) {
      // The Homebridge UI lays each block over the one it has at that place. What
      // is only left out would stay, so all that has gone is said to be undefined.
      Object.keys(settings).forEach((key) => members.add(key));
      const block: Record<string, unknown> = Object.fromEntries([...members].map((key) => [key, undefined]));
      const blocks = [...others];
      blocks.splice(place, 0, Object.assign(block, settings));
      await hb.updatePluginConfig(blocks);
    },

    async save() {
      await hb.savePluginConfig();
    },

    close() {
      hb.closeSettings();
    },

    scheme() {
      return hb.userCurrentLightingMode();
    },

    language() {
      return hb.i18nCurrentLang();
    },
  };
}
