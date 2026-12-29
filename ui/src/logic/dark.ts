// A motion or presence sensor that tells of somebody only while it is dark:
// what the settings say of it, what somebody types as its limit, and how
// light it is at the sensor now.
import type { Settings } from '../../../src/model/settings.js';
import { DARK_LUX, type Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';

/** A limit below what sensors can tell apart, or above full sunlight, is a slip of the finger. */
export const LUX_MIN = 1;
export const LUX_MAX = 100_000;

/** Whether a thing counts only in the dark, as the settings are. */
export const countsInDark = (thing: Thing) => !!thing.readings?.some((reading) => reading.dark);

/** Up to how many lux it is dark for a thing, by the settings. */
export function limitOf(settings: Pick<Settings, 'accessories'>, id: string): number {
  const wish = settings.accessories?.find((a) => a.id === id)?.dark;
  return typeof wish === 'number' && Number.isFinite(wish) && wish > 0 ? wish : DARK_LUX;
}

/** What can be typed into the field: digits and one decimal point, from any keyboard. */
export function luxText(typed: string): string {
  const text = typed.normalize('NFKC').replace(/[,。、]/g, '.').replace(/[^\d.]/g, '');
  const [whole, ...rest] = text.split('.');
  return rest.length > 0 ? `${whole}.${rest.join('')}` : whole;
}

/**
 * The limit somebody typed, in lux and with one decimal at most. `null` for
 * an empty field, which asks for the usual limit; undefined for what can't be
 * a limit.
 */
export function luxOf(text: string): number | null | undefined {
  const clean = text.trim();
  if (clean === '') {
    return null;
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(clean)) {
    return undefined;
  }
  const lux = Math.round(Number(clean) * 10) / 10;
  return lux >= LUX_MIN && lux <= LUX_MAX ? lux : undefined;
}

export interface LightNow {
  /**
   * In lux; 0 where it is too dark for the sensor to measure. From a sensor
   * that only says dark or bright it is nothing to show: 0 for dark, anything
   * else for bright.
   */
  lux: number;
  /** Whether the sensor would tell of somebody at this light. */
  dark: boolean;
}

/**
 * How light it is where a thing that counts only in the dark is, by what its
 * device said last. Undefined while the device hasn't said, and for a thing
 * that counts at any light. `old` has the readings that aren't of now.
 */
export function lightNow(devices: WireDevice[], thing: Thing, old: readonly string[] = []): LightNow | undefined {
  const reading = thing.readings?.find((r) => r.dark);
  const where = reading?.dark;
  if (!reading || !where || old.includes(`${reading.dev}/${where.ep}/${where.attr}`)) {
    return undefined;
  }
  const device = devices.find((d) => d.ieee === reading.dev);
  const value = device?.eps.find((ep) => ep.id === where.ep)?.values?.[where.attr];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }
  // Zigbee's own measure is 10000 · log10(lux) + 1, and 0 says: too dark to tell
  const lux = where.attr === 'Illuminance' && thing.light !== 'told' ? (value > 0 ? 10 ** ((value - 1) / 10_000) : 0) : value;
  return { lux: Math.max(0, lux), dark: value <= where.max };
}
