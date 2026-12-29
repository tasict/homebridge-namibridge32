import { afterEach, describe, expect, it, vi } from 'vitest';

import type { FoundBridge } from '../src/api';
import { realApi } from '../src/real';

const shed: FoundBridge = { id: 'AB12', host: '192.0.2.7', name: 'Shed', version: '0.12.0', locked: false, setup: false };

/** As much of `window.homebridge` as the page uses. */
function host(blocks: Record<string, unknown>[]) {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const hb = {
    updated: [] as unknown[],
    saved: 0,
    closed: 0,
    listeners,
    addEventListener: (name: string, listener: (event: Event) => void) => {
      listeners.set(name, (listeners.get(name) ?? new Set()).add(listener));
    },
    removeEventListener: (name: string, listener: (event: Event) => void) => {
      listeners.get(name)?.delete(listener);
    },
    request: vi.fn(async (path: string): Promise<unknown> => {
      if (path === '/bridges/find') {
        for (const listener of listeners.get('bridge-found') ?? []) {
          listener({ data: shed } as unknown as Event);
        }
        return [shed];
      }
      throw new Error('the server is gone');
    }),
    getPluginConfig: async () => blocks,
    updatePluginConfig: async (next: unknown[]) => {
      hb.updated.push(next);
      return next;
    },
    savePluginConfig: async () => {
      hb.saved++;
    },
    closeSettings: () => {
      hb.closed++;
    },
    userCurrentLightingMode: async () => 'dark',
    i18nCurrentLang: async () => 'zh-TW',
  };
  vi.stubGlobal('window', { homebridge: hb });
  return hb;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('realApi', () => {
  it('has no settings before the plugin was ever set up', async () => {
    host([]);
    expect(await realApi().settings()).toBeUndefined();
  });

  it('takes the plugin’s block and hands the others back untouched', async () => {
    const other = { platform: 'Other', keep: 1 };
    const own = { platform: 'NamiBridge32', bridges: [{ id: 'AB12', host: '192.0.2.7' }], later: true };
    const hb = host([other, own]);
    const api = realApi();
    expect(await api.settings()).toBe(own);
    await api.change({ ...own, addNew: false });
    expect(hb.updated).toEqual([[{ ...own, addNew: false }, other]]);
    await api.save();
    api.close();
    expect([hb.saved, hb.closed]).toEqual([1, 1]);
  });

  it('tells of each bridge as it is found, and stops listening afterwards', async () => {
    const hb = host([]);
    const heard: FoundBridge[] = [];
    expect(await realApi().find((bridge) => heard.push(bridge))).toEqual([shed]);
    expect(heard).toEqual([shed]);
    expect(hb.listeners.get('bridge-found')?.size).toBe(0);
  });

  it('takes a server that doesn’t answer for a bridge that doesn’t', async () => {
    const hb = host([]);
    expect(await realApi().read({ host: '192.0.2.7', id: 'AB12' })).toEqual({ ok: false, error: 'no_answer' });
    expect(hb.request).toHaveBeenCalledWith('/bridges/read', { host: '192.0.2.7', id: 'AB12' });
  });

  describe('the accessories Homebridge has stored', () => {
    const thing = { id: 'FADEC0DE00000001/1', device: 'FADEC0DE00000001', name: 'Hall light', type: 'switch', choices: [] };
    const cached = { plugin: 'homebridge-namibridge32', platform: 'NamiBridge32', displayName: 'Hall light', UUID: 'u', category: 8, services: [], context: { thing, bridge: 'AB12' } };

    it('are those of the plugin, each with its thing and its bridge', async () => {
      const hb = host([]);
      Object.assign(hb, { getCachedAccessories: async () => [cached, { ...cached, platform: 'Other', context: {} }] });
      expect(await realApi().accessories()).toEqual([{ thing: { ...thing, readings: undefined }, bridge: 'AB12' }]);
    });

    it('are none before the first start with a bridge', async () => {
      const hb = host([]);
      Object.assign(hb, { getCachedAccessories: async () => [] });
      expect(await realApi().accessories()).toEqual([]);
    });

    it('can’t be told by a Homebridge UI from before it knew them', async () => {
      host([]);
      expect(await realApi().accessories()).toBeUndefined();
    });

    it('can’t be told when the Homebridge UI fails, at once or later', async () => {
      const hb = host([]);
      Object.assign(hb, { getCachedAccessories: () => Promise.reject(new Error('no cache')) });
      expect(await realApi().accessories()).toBeUndefined();
      Object.assign(hb, {
        getCachedAccessories: () => {
          throw new Error('not here');
        },
      });
      expect(await realApi().accessories()).toBeUndefined();
      Object.assign(hb, { getCachedAccessories: async () => 'nothing' });
      expect(await realApi().accessories()).toBeUndefined();
    });

    it('can’t be told from accessories that don’t say what they are', async () => {
      const hb = host([]);
      Object.assign(hb, { getCachedAccessories: async () => [cached, { ...cached, context: {} }] });
      expect(await realApi().accessories()).toBeUndefined();
    });
  });

  it('knows the scheme and the language of the Homebridge UI', async () => {
    host([]);
    const api = realApi();
    expect(await api.scheme()).toBe('dark');
    expect(await api.language()).toBe('zh-TW');
  });
});
