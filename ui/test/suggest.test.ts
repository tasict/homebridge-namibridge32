import { describe, expect, it } from 'vitest';

import type { Settings } from '../../src/model/settings';
import { thingsOf } from '../../src/model/things';
import type { WireDevice } from '../../src/model/wire';
import { guessOf, plainSwitches, suggestionsOf } from '../src/logic/suggest';

describe('guessOf', () => {
  it.each(['走廊燈', '客廳主燈', 'Hall light', 'Kitchen Lights', 'bedside lamp', 'Spots', 'LED strip', 'Chandelier'])('takes "%s" for a light', (name) => {
    expect(guessOf(name)).toBe('light');
  });
  it.each(['客廳吊扇', '浴室抽風', 'Ceiling fan', 'Extractor'])('takes "%s" for a fan', (name) => {
    expect(guessOf(name)).toBe('fan');
  });
  it.each(['Hall switch 1', '快煮壺', 'Lightning rod', 'Delight', 'Fanny', '吊扇燈', 'Fan light', '燈具插座', 'Lamp socket', ''])('has no guess for "%s"', (name) => {
    expect(guessOf(name)).toBeUndefined();
  });
});

const key = (id: number, name: string) => ({ id, device: 256, in: [0, 6], values: {}, name });
const home: WireDevice[] = [
  { ieee: 'FADEC0DE00000001', name: 'Hall switch', eps: [key(1, 'Hall light'), key(2, 'Ceiling fan'), key(3, 'Kettle')] },
  { ieee: 'FADEC0DE00000002', name: 'Porch light', eps: [{ id: 1, in: [0, 6], values: {} }] },
  // a lamp is a light already, and a plug with a meter an outlet
  { ieee: 'FADEC0DE00000003', name: 'Desk light', eps: [{ id: 1, in: [0, 6, 8], values: {} }] },
  { ieee: 'FADEC0DE00000004', name: 'Lamp', eps: [{ id: 1, in: [0, 6, 1794], values: {} }] },
];
const none: Settings = { platform: 'NamiBridge32' };

describe('suggestionsOf', () => {
  it('offers switches by what their names sound like', () => {
    expect(suggestionsOf(thingsOf(home, none), none)).toEqual([
      { show: 'light', ids: ['FADEC0DE00000001/1', 'FADEC0DE00000002/1'] },
      { show: 'fan', ids: ['FADEC0DE00000001/2'] },
    ]);
  });

  it('leaves out what somebody has decided, hidden or turned down', () => {
    const settings: Settings = {
      ...none,
      accessories: [
        { id: 'FADEC0DE00000001/1', show: 'light' },
        { id: 'FADEC0DE00000002/1', hide: true },
      ],
    };
    expect(suggestionsOf(thingsOf(home, settings), settings)).toEqual([{ show: 'fan', ids: ['FADEC0DE00000001/2'] }]);
    expect(suggestionsOf(thingsOf(home, settings), settings, new Set(['FADEC0DE00000001/2']))).toEqual([]);
  });

  it('knows the switches nobody has said anything about', () => {
    const settings: Settings = { ...none, accessories: [{ id: 'FADEC0DE00000001/1', show: 'light' }, { id: 'FADEC0DE00000001/3', name: 'Tea' }] };
    expect(plainSwitches(thingsOf(home, settings), settings).map((t) => t.name)).toEqual(['Ceiling fan', 'Tea', 'Porch light']);
  });
});
