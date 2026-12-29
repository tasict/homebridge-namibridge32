// Between what Zigbee says and what HomeKit wants.

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** 0…254 to percent. A lamp that is just on is never 0 %. */
export function percentOf(level: number): number {
  return level > 0 ? clamp(Math.round(level / 2.54), 1, 100) : 0;
}
export const levelOf = (percent: number) => clamp(Math.round(percent * 2.54), 0, 254);

export const degreesOf = (hue: number) => clamp(Math.round((hue * 360) / 254), 0, 360);
export const hueOf = (degrees: number) => clamp(Math.round((degrees * 254) / 360), 0, 254);

/** A curtain: Zigbee counts how far it is closed, HomeKit how far it is open. */
export const openOf = (closed: number) => clamp(Math.round(100 - closed), 0, 100);

/** A colour's place in the CIE diagram, 0…65535 each, as hue and saturation. */
export function hueSatOfXy(x65536: number, y65536: number): [hue: number, saturation: number] | undefined {
  if (!(y65536 > 0) || !(x65536 > 0)) {
    return undefined;
  }
  const X = x65536 / y65536;
  const Z = 65536 / y65536 - X - 1;
  const rgb = [
    3.2406 * X - 1.5372 - 0.4986 * Z,
    -0.9689 * X + 1.8758 + 0.0415 * Z,
    0.0557 * X - 0.204 + 1.057 * Z,
  ].map((c) => Math.max(0, c));
  const max = Math.max(...rgb);
  if (max <= 0) {
    return undefined;
  }
  const [r, g, b] = rgb.map((c) => Math.pow(c / max, 1 / 2.2));
  const low = Math.min(r, g, b);
  const span = 1 - low;
  if (span < 0.001) {
    return [0, 0];
  }
  const sector = r === 1 ? ((g - b) / span + 6) % 6 : g === 1 ? (b - r) / span + 2 : (r - g) / span + 4;
  return [Math.round(sector * 60) % 360, Math.round(span * 100)];
}

/** What a press on a remote is for HomeKit, which knows three kinds; the rest is left out. */
export const PRESS: Readonly<Record<string, 0 | 1 | 2>> = {
  single: 0,
  toggle: 0,
  on: 0,
  double: 1,
  off: 1,
  hold: 2,
};
