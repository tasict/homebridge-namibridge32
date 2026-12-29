// The history the Eve app reads from an accessory, as bytes.
//
// Eve never published how this works. It is known from what its devices say,
// written down at https://github.com/simont77/fakegato-history (MIT). The
// bytes are the ones its type `weather` sends, which Eve is known to take:
// temperature, humidity and air pressure, with 0 for what there isn't.
//
// Entries are counted from 1 and keep their number when old ones are dropped,
// since Eve remembers how far it has read.

/** 2001-01-01, in seconds since 1970. Eve counts from there. */
export const EVE_EPOCH = 978_307_200;
/** Entries it keeps: four weeks, one every ten minutes. */
export const EVE_SIZE = 4032;
const PER_READ = 11;
const END = Buffer.from([0]);
/** Temperature, humidity and pressure, two bytes each. */
const SIGNATURE = Buffer.from('03010202020302', 'hex');
const ALL_THREE = 0x07;

/** Seconds since 1970, °C, %. With the time alone it is a mark that says what the times count from. */
export type EveEntry = [time: number, temperature?: number | null, humidity?: number | null];

export interface EveData {
  /** What the times in the bytes count from, in seconds since 2001. */
  ref: number;
  /** How many entries were dropped. */
  first: number;
  entries: EveEntry[];
}

const hundredths = (value: number | null | undefined) => Math.max(-32_768, Math.min(32_767, Math.round((value ?? 0) * 100)));

export class EveLog {
  private readonly data: EveData;
  /** Every run begins with a mark. */
  private marked = false;

  constructor(
    data?: EveData,
    private readonly size = EVE_SIZE,
  ) {
    this.data = data ? { ...data, entries: [...data.entries] } : { ref: 0, first: 0, entries: [] };
  }

  /** When the last entry was made, in seconds since 1970; 0 if there is none. */
  get last(): number {
    return this.data.entries.at(-1)?.[0] ?? 0;
  }

  private get end(): number {
    return this.data.first + this.data.entries.length;
  }

  add(time: number, temperature: number | undefined, humidity: number | undefined): void {
    if (this.data.entries.length === 0) {
      this.data.ref = time - EVE_EPOCH;
    }
    if (!this.marked) {
      this.marked = true;
      this.data.entries.push([time]);
    }
    this.data.entries.push([time, temperature ?? null, humidity ?? null]);
    while (this.data.entries.length > this.size) {
      this.data.entries.shift();
      this.data.first += 1;
    }
  }

  private offset(time: number): number {
    return Math.max(0, time - EVE_EPOCH - this.data.ref);
  }

  /** What there is: Eve looks here first. */
  status(): Buffer {
    const { ref, first, entries } = this.data;
    if (entries.length === 0) {
      return Buffer.alloc(0);
    }
    const full = entries.length >= this.size;
    const start = Buffer.alloc(12);
    start.writeUInt32LE(this.offset(this.last), 0);
    start.writeUInt32LE(ref, 8);
    const rest = Buffer.alloc(14);
    rest.writeUInt16LE(full ? entries.length : entries.length + 1, 0);
    rest.writeUInt16LE(this.size, 2);
    rest.writeUInt32LE(full ? first + 1 : 0, 4);
    rest.writeUInt16LE(0x0101, 12);
    return Buffer.concat([start, SIGNATURE, rest]);
  }

  /** Some entries from number `from` on, and where to go on; a lone 0 once there are no more. */
  read(from: number): { bytes: Buffer; next: number } {
    const { ref, first, entries } = this.data;
    const start = Math.max(from, first + 1);
    if (start > this.end) {
      return { bytes: END, next: start };
    }
    const next = Math.min(start + PER_READ, this.end + 1);
    const parts: Buffer[] = [];
    for (let number = start; number < next; number += 1) {
      const [time, temperature, humidity] = entries[number - first - 1];
      // The oldest one tells what the times count from as well
      const mark = temperature === undefined || number === first + 1;
      const part = Buffer.alloc(mark ? 21 : 16);
      part.writeUInt8(part.length, 0);
      part.writeUInt32LE(number, 1);
      if (mark) {
        part.writeUInt32LE(1, 5);
        part.writeUInt8(0x81, 9);
        part.writeUInt32LE(ref, 10);
      } else {
        part.writeUInt32LE(this.offset(time), 5);
        part.writeUInt8(ALL_THREE, 9);
        part.writeInt16LE(hundredths(temperature), 10);
        part.writeInt16LE(hundredths(humidity), 12);
      }
      parts.push(part);
    }
    return { bytes: Buffer.concat(parts), next };
  }

  toJSON(): EveData {
    return this.data;
  }
}
