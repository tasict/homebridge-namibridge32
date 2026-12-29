import { describe, expect, it } from 'vitest';

import { EVE_EPOCH, EveLog, type EveEntry } from '../src/hap/eve.js';

// The bytes in here are what fakegato-history 0.6.7 (type `weather`) sends for
// the same entries. Eve is known to take those.
const T0 = 1_798_500_000;
const VALUES: [number, number | undefined][] = [
  [22.67, 51.2],
  [-3.5, undefined],
  [23.04, 48],
];

function filled(count: number, size?: number): EveLog {
  const log = new EveLog(undefined, size);
  for (let i = 0; i < count; i += 1) {
    log.add(T0 + i * 600, ...VALUES[i % 3]);
  }
  return log;
}

function readAll(log: EveLog, from = 1): string[] {
  const parts: string[] = [];
  let at = from;
  do {
    const { bytes, next } = log.read(at);
    parts.push(bytes.toString('hex'));
    at = next;
  } while (parts.at(-1) !== '00');
  return parts;
}

/** The numbers of the entries in what was read. */
function numbers(parts: string[]): number[] {
  const bytes = Buffer.from(parts.slice(0, -1).join(''), 'hex');
  const found: number[] = [];
  for (let at = 0; at < bytes.length; at += bytes[at]) {
    found.push(bytes.readUInt32LE(at + 1));
  }
  return found;
}

describe('the history for Eve', () => {
  it('says what there is', () => {
    expect(new EveLog().status()).toHaveLength(0);
    expect(filled(3).status().toString('hex')).toBe('b0040000000000002026e330030102020203020500c00f00000000000000000101');
    expect(filled(14).status().toString('hex')).toBe('781e0000000000002026e330030102020203021000c00f00000000000000000101');
  });

  it('hands out its entries, eleven at a time', () => {
    expect(readAll(new EveLog())).toEqual(['00']);
    expect(readAll(filled(3))).toEqual([
      '150100000001000000812026e3300000000000000010020000000000000007db080014000010030000005802000007a2fe000000001004000000b0040000070009c0120000',
      '00',
    ]);
    const parts = readAll(filled(14));
    expect(parts).toHaveLength(3);
    expect(parts[1]).toBe(
      '100c0000007017000007a2fe00000000100d000000c8190000070009c0120000100e000000201c000007db0800140000100f000000781e000007a2fe00000000',
    );
  });

  it('keeps the numbers of its entries when old ones go', () => {
    const entries: EveEntry[] = [6, 7].map((i) => [T0 + (i - 2) * 600, ...VALUES[(i - 2) % 3]] as EveEntry);
    entries.push([T0 + 7 * 600]);
    for (const i of [7, 8, 9, 10, 11]) {
      entries.push([T0 + i * 600, ...VALUES[i % 3]] as EveEntry);
    }
    const log = new EveLog({ ref: T0 - EVE_EPOCH, first: 6, entries }, 8);
    expect(log.status().toString('hex')).toBe('c8190000000000002026e330030102020203020800080007000000000000000101');
    expect(numbers(readAll(log))).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
    expect(readAll(log)[0].slice(-128)).toBe(
      '100b000000c0120000070009c0120000100c0000001815000007db0800140000100d0000007017000007a2fe00000000100e000000c8190000070009c0120000',
    );
    const long = filled(20, 8);
    expect(numbers(readAll(long, 1))).toEqual([14, 15, 16, 17, 18, 19, 20, 21]);
    expect(numbers(readAll(long, 20))).toEqual([20, 21]);
    expect(readAll(long, 22)).toEqual(['00']);
  });

  it('goes on after a restart, beginning with a mark', () => {
    const log = new EveLog(JSON.parse(JSON.stringify(filled(2))));
    log.add(T0 + 5000, 20, 40);
    const [part] = readAll(log, 4);
    expect(part).toBe('1504000000010000' + '00812026e33000000000000000' + '1005000000' + '88130000' + '07d007a00f0000');
    expect(log.last).toBe(T0 + 5000);
  });
});
