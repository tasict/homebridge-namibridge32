import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Settings } from '../../src/model/settings';
import type { FoundBridge } from '../src/api';
import { setHistory, setMatter } from '../src/logic/edit';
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

/** Keeps the settings as the Homebridge UI does: what comes is laid over what is there. */
function homebridgeUi(...blocks: Record<string, unknown>[]) {
  const file: { written: unknown } = { written: undefined };
  vi.stubGlobal('window', {
    homebridge: {
      getPluginConfig: async () => structuredClone(blocks),
      updatePluginConfig: async (next: Record<string, unknown>[]) => {
        structuredClone(next).forEach((block, index) => (blocks[index] = Object.assign(blocks[index] ?? {}, block)));
        blocks.length = Math.min(blocks.length, next.length);
      },
      savePluginConfig: async () => {
        file.written = JSON.parse(JSON.stringify(blocks));
      },
    },
  });
  return file;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('realApi', () => {
  it('has no settings before the plugin was ever set up', async () => {
    host([]);
    expect(await realApi().settings()).toBeUndefined();
  });

  it('takes the plugin’s block and hands the others back untouched, each in its place', async () => {
    const other = { platform: 'Other', keep: 1 };
    const own = { platform: 'NamiBridge32', bridges: [{ id: 'AB12', host: '192.0.2.7' }], later: true };
    const hb = host([other, own]);
    const api = realApi();
    expect(await api.settings()).toBe(own);
    await api.change({ ...own, addNew: false });
    expect(hb.updated).toEqual([[other, { ...own, addNew: false }]]);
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

  it('tells how Homebridge stands with Matter, or that nobody can', async () => {
    const hb = host([]);
    expect(await realApi().matter()).toBeUndefined();
    const thing = { id: 'FADEC0DE00000001/1', device: 'FADEC0DE00000001', name: 'Hall light', type: 'switch', choices: [] };
    const over = [{ platform: 'NamiBridge32', displayName: 'Hall light', context: { thing, bridge: 'AB12' } }];
    hb.request.mockResolvedValue({ own: true, on: true, over });
    const there = { own: true, on: true, over: [{ thing: { ...thing, readings: undefined }, bridge: 'AB12' }] };
    // the Homebridge UI may not know the version yet
    Object.assign(hb, { serverEnv: { env: { homebridgeVersion: null } } });
    expect(await realApi().matter()).toEqual({ homebridge: '', ...there });
    Object.assign(hb, { serverEnv: { env: { homebridgeVersion: '2.6.0' } } });
    expect(await realApi().matter()).toEqual({ homebridge: '2.6.0', ...there });
  });

  it('knows the scheme and the language of the Homebridge UI', async () => {
    host([]);
    const api = realApi();
    expect(await api.scheme()).toBe('dark');
    expect(await api.language()).toBe('zh-TW');
  });
});

describe('what is written', () => {
  const block = { platform: 'NamiBridge32', bridges: [{ id: 'A1B2', host: '192.0.2.10' }] };

  it('writes what was turned off, though the Homebridge UI only adds', async () => {
    const file = homebridgeUi({ ...block, history: true, matter: true });
    const api = realApi();
    let settings = (await api.settings())!;
    settings = setHistory(setMatter(settings, false, settings, true), false);
    await api.change(settings);
    await api.save();
    expect(file.written).toEqual([block]);
  });

  it('writes what was turned on and off again in the same visit', async () => {
    const file = homebridgeUi({ ...block });
    const api = realApi();
    const settings = (await api.settings())!;
    await api.change(setHistory(settings, true));
    await api.change(settings);
    await api.save();
    expect(file.written).toEqual([block]);
  });

  it('leaves other blocks alone, wherever they are', async () => {
    const other = { platform: 'homebridge-namibridge32.NamiBridge32', name: 'Other', bridges: [] };
    const file = homebridgeUi({ ...other }, { ...block, history: true });
    const api = realApi();
    const settings: Settings = (await api.settings())!;
    expect(settings).toMatchObject(block);
    await api.change(setHistory(settings, false));
    await api.save();
    expect(file.written).toEqual([other, block]);
  });
});
