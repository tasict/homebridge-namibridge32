// A small made-up home for the tests.
import { BridgeHome } from '../../src/bridge/home';
import type { WireDevice } from '../../src/model/wire';

export const WALL = 'FADEC0DE00000001';
export const LAMP = 'FADEC0DE00000002';
export const CLIMATE = 'FADEC0DE00000003';
export const COLOUR = 'FADEC0DE00000004';
export const MOTION = 'FADEC0DE00000005';
export const PLUG = 'FADEC0DE00000006';

const key = (id: number, name?: string) => ({ id, device: 256, in: [0, 4, 5, 6], out: [], values: { Power: 0 }, ...(name ? { name } : {}) });

export const wall: WireDevice = { ieee: WALL, name: 'Hall switch', model: 'TS0002', eps: [key(1, 'Hall light'), key(2, 'Porch')] };
/** A lamp behind the first key of the wall switch. */
export const lamp: WireDevice = {
  ieee: LAMP,
  name: 'Ceiling lamp',
  model: 'TS0502B',
  fed: { dev: WALL, ep: 1 },
  eps: [{ id: 1, device: 268, in: [0, 6, 8, 768], values: { Power: 1 } }],
};
export const climate: WireDevice = {
  ieee: CLIMATE,
  name: 'Climate',
  sleepy: true,
  eps: [{ id: 1, in: [0, 1026, 1029], values: { Temperature: 21, Humidity: 50 } }],
};
export const colour: WireDevice = { ieee: COLOUR, name: 'Desk lamp', model: 'TS0505B', eps: [{ id: 1, device: 269, in: [0, 6, 8, 768], values: {} }] };
export const motion: WireDevice = { ieee: MOTION, name: 'Hall motion', sleepy: true, eps: [{ id: 1, in: [0, 1030], values: { Occupancy: 0 } }] };
export const plug: WireDevice = { ieee: PLUG, name: 'Plug', eps: [{ id: 1, in: [0, 6, 1794], values: { Power: 1 } }] };

/** Sensors that know how light it is; not part of the home above. */
export const RADAR = 'FADEC0DE00000007';
export const TOLD = 'FADEC0DE00000008';
export const LUX = 'FADEC0DE00000009';
/** It measures as Zigbee does; 15316 is some 34 lux. */
export const radar: WireDevice = { ieee: RADAR, name: 'Study presence', eps: [{ id: 1, device: 263, in: [0, 1030, 1024], values: { Occupancy: 0, Illuminance: 15316 } }] };
/** It only says dark or bright. */
export const told: WireDevice = { ieee: TOLD, name: 'Kitchen presence', model: 'SNZB-06P', eps: [{ id: 1, device: 263, in: [0, 1030, 1024], values: { Occupancy: 1, Illuminance: 255 } }] };
/** It measures in lux. */
export const lux: WireDevice = { ieee: LUX, name: 'Stairs motion', sleepy: true, eps: [{ id: 1, in: [0, 1280], values: { Occupancy: 0, Lux: 42 } }] };

/** What Matter has something to say about; not part of the home above either. */
export const CO2 = 'FADEC0DE0000000B';
export const LEAK = 'FADEC0DE0000000C';
export const REMOTE = 'FADEC0DE0000000D';
export const co2: WireDevice = { ieee: CO2, name: 'Air', eps: [{ id: 1, device: 770, in: [0, 1026, 1029], values: { Temperature: 24, Humidity: 47, CO2: 812 } }] };
export const leak: WireDevice = { ieee: LEAK, name: 'Sink', sleepy: true, eps: [{ id: 1, device: 1026, in: [0, 1, 1280], values: { Water: 0 } }] };
export const remote: WireDevice = {
  ieee: REMOTE,
  name: 'Remote',
  sleepy: true,
  eps: [1, 2, 3, 4].map((id) => ({ id, device: 260, in: [0, 1], out: [6, 8], values: {} })),
};

export const devices: WireDevice[] = [wall, lamp, climate, colour, motion, plug];
/** The same without the lamp behind the switch, where both keys are plain keys. */
export const plain: WireDevice[] = [wall, climate, colour, motion, plug];

/** A bridge that has just told these devices, and what was remembered of them before. */
export function homeWith(devices: WireDevice[], before: WireDevice[] = []): BridgeHome {
  const home = new BridgeHome('A1B2', { id: 'A1B2', at: 0, devices: before, gone: {} });
  home.online = true;
  home.take(devices, true, 'online');
  return home;
}
