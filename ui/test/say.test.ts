import { describe, expect, it } from 'vitest';

import { thingsOf, type ReadingKind, type Thing } from '../../src/model/things';
import type { Now } from '../src/logic/now';
import { kindOf, notesOf, sayOf, whereOf } from '../src/logic/say';
import { setSplit } from '../src/logic/edit';
import { blocksOf } from '../src/logic/view';
import { stringsFor } from '../src/strings';
import { CLIMATE, LAMP, WALL, devices } from './home';

const en = stringsFor('en');
const zh = stringsFor('zh-TW');
const AT = 1_800_000_000_000;
const thing = (more: Partial<Thing> = {}): Thing => ({ id: 'FADEC0DE00000001/1', device: 'FADEC0DE00000001', name: 'Hall light', type: 'light', choices: [], ...more });
const say = (now: Now, of: Partial<Thing> = {}, t = en) => sayOf(t, thing(of), now, AT);

describe('kindOf', () => {
  const sensor = (...kinds: ReadingKind[]) => thing({ type: 'sensor', readings: kinds.map((kind) => ({ dev: 'FADEC0DE00000001', ep: 1, attr: kind, kind })) });

  it('names what a thing is', () => {
    expect(kindOf(en, thing())).toBe('Light');
    expect(kindOf(en, thing({ type: 'buttons', buttons: [1, 2, 3, 4].map((ep) => ({ dev: 'FADEC0DE00000001', ep })) }))).toBe('4 buttons');
    expect(kindOf(en, sensor('temperature', 'humidity'))).toBe('Sensor for temperature, humidity');
    expect(kindOf(zh, sensor('temperature', 'humidity'))).toBe('偵測溫度、濕度');
    expect(kindOf(en, sensor('temperature', 'temperature'))).toBe('Sensor for temperature');
    expect(kindOf(en, sensor())).toBe('Sensor');
  });

  it('never reads like what a sensor says, since it stands there while nobody knows', () => {
    const kinds: ReadingKind[] = ['contact', 'motion', 'occupancy', 'leak', 'smoke', 'co'];
    for (const t of [en, zh]) {
      for (const kind of kinds) {
        const said = t.now.is[kind as keyof typeof t.now.is].map((word) => word.toLowerCase());
        expect(said).not.toContain(kindOf(t, sensor(kind)).toLowerCase());
      }
    }
  });
});

describe('sayOf', () => {
  it('is lit for what is on, and for nothing else', () => {
    expect(say({ on: true })).toEqual({ lit: true, unknown: false, text: 'On', bad: false });
    expect(say({ on: true, level: 60 }).text).toBe('On at 60%');
    expect(say({ on: false, level: 60 })).toEqual({ lit: false, unknown: false, text: 'Off', bad: false });
    expect(say({ on: true }, {}, zh).text).toBe('開');
    expect(say({ on: true, level: 60 }, {}, zh).text).toBe('開 60%');
  });

  it('calls a lamp whose wall switch is off without power, which is nothing to look after', () => {
    expect(say({ on: false, level: 60, cut: true })).toEqual({ lit: false, unknown: false, text: 'No power', bad: false });
  });

  it('says how far a curtain is open', () => {
    expect(say({ open: 100 }, { type: 'curtain' }).text).toBe('Open');
    expect(say({ open: 0 }, { type: 'curtain' }).text).toBe('Closed');
    expect(say({ open: 70 }, { type: 'curtain' }).text).toBe('70% open');
    expect(say({ open: 70 }, { type: 'curtain' }, zh).text).toBe('打開 70%');
  });

  it('has the readings of a sensor as the bridge’s page writes them', () => {
    const readings: Now['readings'] = [
      { kind: 'temperature', value: 23.46 },
      { kind: 'humidity', value: 58 },
      { kind: 'co2', value: 812.4 },
    ];
    expect(say({ readings }, { type: 'sensor' }).text).toBe('23.5\u00a0°C, 58%, 812\u00a0ppm');
    expect(say({ readings }, { type: 'sensor' }, zh).text).toBe('23.5\u00a0°C、58%、812\u00a0ppm');
    expect(say({ readings: [{ kind: 'contact', value: 1 }] }, { type: 'sensor' }).text).toBe('Open');
    expect(say({ readings: [{ kind: 'occupancy', value: 0 }] }, { type: 'sensor' }, zh).text).toBe('沒有人');
    expect(say({ readings: [{ kind: 'light', value: 42 }] }, { type: 'sensor' }).text).toBe('42\u00a0lux');
  });

  it('leaves out what a sensor hasn’t told yet, and names the places of one that has several', () => {
    const readings: Now['readings'] = [
      { kind: 'temperature', value: 4, name: 'Top' },
      { kind: 'temperature', value: undefined, name: 'Bottom' },
    ];
    expect(say({ readings }, { type: 'sensor' }).text).toBe('Top 4\u00a0°C');
  });

  it('marks water, smoke and gas, but not a door that is open', () => {
    expect(say({ readings: [{ kind: 'leak', value: 1 }] }, { type: 'sensor' })).toMatchObject({ text: 'Leaking', bad: true });
    expect(say({ readings: [{ kind: 'leak', value: 0 }] }, { type: 'sensor' })).toMatchObject({ text: 'Dry', bad: false });
    expect(say({ readings: [{ kind: 'smoke', value: 1 }] }, { type: 'sensor' }).bad).toBe(true);
    expect(say({ readings: [{ kind: 'contact', value: 1 }] }, { type: 'sensor' }).bad).toBe(false);
  });

  it('leaves out decimals where several readings have to share a line', () => {
    const both: Now['readings'] = [
      { kind: 'temperature', value: 21.6 },
      { kind: 'humidity', value: 70.5 },
    ];
    expect(say({ readings: both }, { type: 'sensor' })).toMatchObject({ text: '21.6\u00a0°C, 70.5%', brief: '21.6\u00a0°C, 71%' });
    expect(say({ readings: [both[1]] }, { type: 'sensor' }).brief).toBeUndefined();
  });

  it('is unknown, and never off, where nobody knows', () => {
    expect(say({ why: 'failed' })).toEqual({ lit: false, unknown: true, text: 'Not responding', bad: true });
    expect(say({ why: 'silent', seen: AT - 4 * 86_400_000 }, { type: 'sensor' })).toEqual({
      lit: false,
      unknown: true,
      text: 'Not heard from for 4 days',
      brief: 'Silent 4 days',
      bad: true,
    });
    expect(say({ why: 'silent', seen: AT - 4 * 86_400_000 }, { type: 'sensor' }, zh)).toMatchObject({ text: '已經 4 天沒有消息', brief: '4 天沒消息' });
    expect(say({ why: 'unheard' })).toEqual({ lit: false, unknown: true, text: 'Not heard yet', bad: false });
  });

  it('leaves it to the bridge to say why none of its devices can be reached', () => {
    expect(say({ why: 'bridge' })).toEqual({ lit: false, unknown: true, text: '', bad: false });
  });

  it('has nothing to say of a remote', () => {
    expect(say({}, { type: 'buttons' })).toEqual({ lit: false, unknown: false, text: '', bad: false });
  });

  it('tells of a battery only when it is nearly empty, and only where the accessory shows one', () => {
    const sensor = { type: 'sensor' as const, battery: 'FADEC0DE00000001' };
    expect(say({ battery: 12, readings: [{ kind: 'leak', value: 0 }] }, sensor).battery).toBe('Battery at 12%');
    expect(say({ battery: 20, why: 'silent', seen: AT - 4 * 86_400_000 }, sensor).battery).toBe('Battery at 20%');
    expect(say({ battery: 21, readings: [{ kind: 'leak', value: 0 }] }, sensor).battery).toBeUndefined();
    expect(say({ battery: 5, on: true }).battery).toBeUndefined();
  });
});

describe('what a line of the list leaves to what opens under it', () => {
  const things = thingsOf(devices, {});
  const blocks = blocksOf(devices, things, 'en');
  const of = (id: string) => things.find((t) => t.id === id)!;
  const blockOf = (ieee: string) => blocks.find((b) => b.device.ieee === ieee)!;

  it('says which lamp a key switches, and which key a lamp', () => {
    expect(notesOf(en, of(`${WALL}/1`), things)).toEqual([en.outKey('Ceiling lamp')]);
    expect(notesOf(en, of(`${LAMP}/1`), things)).toEqual([en.switchedBy('Hall light')]);
    expect(notesOf(en, of(`${WALL}/2`), things)).toEqual([]);
  });

  it('names the device and the key of what is one of several', () => {
    expect(whereOf(en, blockOf(WALL), of(`${WALL}/2`))).toBe('Hall switch, key 2');
    expect(whereOf(zh, blockOf(WALL), of(`${WALL}/2`))).toBe('Hall switch的第 2 鍵');
  });

  it('names only the device for a part that is no key, and nothing for what is its device', () => {
    const split = thingsOf(devices, setSplit({ platform: 'NamiBridge32' }, CLIMATE, true));
    const block = blocksOf(devices, split, 'en').find((b) => b.device.ieee === CLIMATE)!;
    expect(split.filter((t) => t.device === CLIMATE).map((t) => whereOf(en, block, t))).toEqual(['Climate', 'Climate']);
    expect(whereOf(en, blockOf(LAMP), of(`${LAMP}/1`))).toBeUndefined();
  });
});
