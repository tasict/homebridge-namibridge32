// A made-up Api for working on the page without Homebridge and without a
// bridge. Nothing here is real: the homes are invented, and the addresses are
// from 192.0.2.0/24, which is set aside for examples. It never gets into the
// built page; the build stops if it does.
import { missingInMatter } from '../../src/model/matter.js';
import type { Settings } from '../../src/model/settings.js';
import { thingsOf } from '../../src/model/things.js';
import type { WireDevice, WireEndpoint, WireInfo } from '../../src/model/wire.js';
import type { Api, FoundBridge, MatterState, NewsResult, ReadResult, StoredThing } from '../src/api.js';
import { isOlder, isOn } from '../src/logic/matter.js';

const MATTER = ['matter', 'matterold', 'mattermain', 'matterwait', 'matterpair', 'matterpaired', 'matterchild', 'matterback', 'matterunknown'] as const;
export const SCENARIOS = [
  'first',
  'none',
  'one',
  'three',
  'large',
  'offline',
  'moved',
  'wrongpw',
  'locked',
  'savefail',
  'manual',
  'pending',
  'zigbeeoff',
  ...MATTER,
] as const;
export type Scenario = (typeof SCENARIOS)[number];

const REV = 1000;
const LIFE_MS = 5000;
/** How long the made-up Homebridge takes to start again after a save, and somebody to pair it. */
const RESTART_MS = 6000;
const PAIR_MS = 12000;

export interface FakeOptions {
  scenario: Scenario;
  language: string;
  scheme: 'light' | 'dark';
  /** No waiting, for screenshots and tests. */
  fast: boolean;
  /** A Homebridge UI that can't tell which accessories there are. */
  oldUi?: boolean;
  /** Nothing switches by itself: for pictures that are to be compared. */
  still?: boolean;
}

// --- devices -----------------------------------------------------------------

let serial = 0;
const address = () => `FADEC0DE${(++serial).toString(16).toUpperCase().padStart(8, '0')}`;
const base = (name: string, model: string, eps: WireEndpoint[], more: Partial<WireDevice> = {}): WireDevice => ({
  ieee: address(),
  name,
  model,
  manuf: 'Made up',
  ready: true,
  sleepy: false,
  seen: Math.floor(Date.now() / 1000) - 60 * ((serial * 7) % 50),
  eps,
  ...more,
});

/** `on`: which of its keys are on, counted from 1. */
const wallSwitch = (name: string, keys: (string | undefined)[], on: number[] = []) =>
  base(
    name,
    `TS000${keys.length}`,
    keys.map((key, index) => ({ id: index + 1, device: 256, in: [0, 4, 5, 6], out: [], values: { Power: on.includes(index + 1) ? 1 : 0 }, ...(key ? { name: key } : {}) })),
  );
const plug = (name: string, more: Partial<WireDevice> = {}) =>
  base(name, 'TS011F', [{ id: 1, device: 81, in: [0, 4, 5, 6, 1794, 2820], out: [], values: { Power: 1 } }], more);
/** `level`: how bright it is, 0 to 254; 0 for a lamp that is off. */
const lamp = (name: string, kind: 'dim' | 'white' | 'colour', more: Partial<WireDevice> = {}, level = 0) =>
  base(
    name,
    kind === 'colour' ? 'TS0505B' : kind === 'white' ? 'TS0502B' : 'TS0501B',
    [
      {
        id: 1,
        device: kind === 'colour' ? 269 : kind === 'white' ? 268 : 257,
        in: kind === 'dim' ? [0, 4, 5, 6, 8] : [0, 4, 5, 6, 8, 768],
        out: [],
        values: { Power: level > 0 ? 1 : 0, Dimmer: level || 153 },
      },
    ],
    more,
  );
/** Without `values` it hasn't said anything since the bridge started. */
const climate = (name: string, values: Record<string, number> = { Temperature: 23.5, Humidity: 58 }, more: Partial<WireDevice> = {}) =>
  base(name, 'SNZB-02D', [{ id: 1, device: 770, in: [0, 1, 1026, 1029], out: [], values }], { sleepy: true, battery: 76, ...more });
const motion = (name: string) => base(name, 'SNZB-03', [{ id: 1, device: 1026, in: [0, 1, 1030], out: [], values: { Occupancy: 0 } }], { sleepy: true, battery: 91 });
/** It says of the light only whether it is dark (0) or bright. */
const presence = (name: string) => base(name, 'SNZB-06P', [{ id: 1, device: 263, in: [0, 1030, 1024], out: [], values: { Occupancy: 1, Illuminance: 255 } }]);
/** It measures the light, as Zigbee counts it: 10000 · log10(lux) + 1. */
const radar = (name: string, illuminance: number) =>
  base(name, 'ZG-205Z', [{ id: 1, device: 263, in: [0, 1030, 1024], out: [], values: { Occupancy: 0, Illuminance: illuminance } }]);
/** It measures the light in lux, and shows it in the Home app as well. */
const luxMotion = (name: string, lux: number) =>
  base(name, 'ZG-204ZL', [{ id: 1, device: 1026, in: [0, 1, 1280], out: [], values: { Occupancy: 0, Lux: lux } }], { sleepy: true, battery: 83 });
const door = (name: string, more: Partial<WireDevice> = {}, open = false) =>
  base(name, 'SNZB-04', [{ id: 1, device: 1026, in: [0, 1, 1280], out: [], values: { Contact: open ? 1 : 0 } }], { sleepy: true, battery: 64, ...more });
const leak = (name: string, more: Partial<WireDevice> = {}) =>
  base(name, 'SNZB-05', [{ id: 1, device: 1026, in: [0, 1, 1280], out: [], values: { Water: 0 } }], { sleepy: true, battery: 88, ...more });
/** It passes messages on and is nothing else. */
const repeater = (name: string) => base(name, 'TS0207', [{ id: 1, device: 8, in: [0, 3], out: [25] }]);
/** One that has a relay as well, which could be a switch in HomeKit. */
const relay = (name: string) => base(name, 'ZBMINI', [{ id: 1, device: 256, in: [0, 4, 5, 6], out: [], values: { Power: 0 } }]);
/** Just paired: the bridge is in the middle of asking it what it is. */
const asked = (name: string) => base(name, '', [{ id: 1 }], { ready: false, step: 2, sleepy: true });
const remote = (name: string, keys = 4) =>
  base(
    name,
    'TS0044',
    Array.from({ length: keys }, (_, index) => ({ id: index + 1, device: 260, in: [0, 1], out: [6, 8], values: {} })),
    { sleepy: true, battery: 65 },
  );
const curtain = (name: string) => base(name, 'TS130F', [{ id: 1, device: 514, in: [0, 4, 5, 258], out: [], values: { CurrentPositionLiftPercentage: 30 } }]);
const air = (name: string) =>
  base(name, 'SNZB-CO2', [{ id: 1, device: 770, in: [0, 1026, 1029, 1037], out: [], values: { Temperature: 24.6, Humidity: 47.5, CO2: 812 } }]);
const smoke = (name: string) => base(name, 'TS0205', [{ id: 1, device: 1026, in: [0, 1, 1280], out: [], values: { Fire: 0 } }], { sleepy: true, battery: 97 });

type Words = (en: string, zh: string) => string;

/** A flat with one bridge. */
function smallHome(w: Words): WireDevice[] {
  const hall = wallSwitch(w('Hall switch', '玄關開關'), [w('Hall light', '走廊燈'), w('Porch light', '門口燈')]);
  const living = wallSwitch(w('Living room switch', '客廳開關'), [w('Ceiling lights', '客廳主燈'), w('Wall lights', '客廳壁燈'), w('Ceiling fan', '客廳吊扇')], [1]);
  const bedroom = wallSwitch(w('Bedroom switch', '臥室開關'), [undefined, undefined]);
  return [
    hall,
    living,
    bedroom,
    wallSwitch(w('Bathroom switch', '浴室開關'), [w('Bathroom light', '浴室燈')]),
    lamp(w('Bedroom lamp', '臥室吸頂燈'), 'white', { fed: { dev: bedroom.ieee, ep: 1 } }),
    lamp(w('Reading lamp', '閱讀燈'), 'colour', {}, 153),
    lamp(w('Shelf strip', '書櫃燈條'), 'dim'),
    plug(w('Desk plug', '書桌插座')),
    curtain(w('Balcony curtain', '陽台窗簾')),
    climate(w('Bedroom climate', '臥室溫濕度計')),
    door(w('Front door', '大門')),
    motion(w('Hall motion', '走廊人體感測器')),
    remote(w('Bedside remote', '床頭遙控器')),
    luxMotion(w('Balcony motion', '陽台人體感測器'), 42),
  ];
}

/** A flat with one of every kind that Matter has something to say about. */
function matterHome(w: Words): WireDevice[] {
  return [
    wallSwitch(w('Living room switch', '客廳開關'), [w('Ceiling lights', '客廳主燈'), w('Ceiling fan', '客廳吊扇')], [1]),
    lamp(w('Reading lamp', '閱讀燈'), 'colour', {}, 153),
    plug(w('Desk plug', '書桌插座')),
    climate(w('Bedroom climate', '臥室溫濕度計')),
    air(w('Living room air', '客廳空氣品質')),
    leak(w('Sink leak sensor', '水槽漏水感測器')),
    smoke(w('Kitchen smoke alarm', '廚房煙霧偵測器')),
    door(w('Front door', '大門')),
    remote(w('Bedside remote', '床頭遙控器')),
  ];
}

/** A house with a lot in it: wall switches above all, as in a real one. */
function largeHome(w: Words, floor: 1 | 2): WireDevice[] {
  const rooms: [string, string][] =
    floor === 1
      ? [
          ['Living room', '客廳'],
          ['Dining room', '餐廳'],
          ['Kitchen', '廚房'],
          ['Entrance', '玄關'],
          ['Hallway', '走廊'],
          ['Guest bath', '客用浴室'],
          ['Garage', '車庫'],
          ['Laundry', '洗衣間'],
          ['Study', '書房'],
          ['Pantry', '儲藏室'],
          ['Stairs', '樓梯'],
          ['Porch', '前廊'],
          ['Garden', '庭院'],
        ]
      : [
          ['Main bedroom', '主臥室'],
          ['Main bath', '主臥浴室'],
          ['Kids’ room', '兒童房'],
          ['Guest room', '客房'],
          ['Playroom', '遊戲室'],
          ['Landing', '樓梯間'],
          ['Balcony', '陽台'],
          ['Wardrobe', '更衣室'],
          ['Tea room', '和室'],
          ['Attic', '閣樓'],
          ['Upstairs bath', '二樓浴室'],
          ['Terrace', '露臺'],
        ];
  const devices: WireDevice[] = [];
  rooms.forEach(([en, zh], index) => {
    const light = w(`${en} light`, `${zh}燈`);
    // Not every key has a name that tells: some are left as the bridge calls them.
    const keys =
      index % 4 === 0
        ? [w(`${en} ceiling lights`, `${zh}主燈`), w(`${en} wall lights`, `${zh}壁燈`), w(`${en} fan`, `${zh}吊扇`)]
        : index % 4 === 1
          ? [light, w(`${en} spots`, `${zh}嵌燈`)]
          : index % 4 === 2
            ? [undefined, undefined]
            : [w(`${en} main`, `${zh}大燈`)];
    devices.push(wallSwitch(w(`${en} switch`, `${zh}開關`), keys, index % 5 === 0 ? [1] : index % 7 === 3 ? [1, 2] : []));
    if (index % 3 === 0) {
      devices.push(plug(w(`${en} plug`, `${zh}插座`)));
    }
    if (index % 3 === 1) {
      devices.push(climate(w(`${en} climate`, `${zh}溫濕度計`), { Temperature: 21 + index * 0.5, Humidity: 52 + index }));
    }
    if (index % 5 === 2) {
      devices.push(motion(w(`${en} motion`, `${zh}人體感測器`)));
    }
  });
  if (floor === 1) {
    const kitchen = wallSwitch(w('Kitchen island switch', '中島開關'), [w('Island pendants', '中島吊燈'), w('Extractor fan', '抽油煙機'), w('Counter lights', '檯面燈'), w('Kettle', '快煮壺')]);
    devices.push(
      kitchen,
      lamp(w('Living room floor lamp', '客廳立燈'), 'colour', {}, 153),
      lamp(w('Reading lamp', '閱讀燈'), 'white'),
      // its key is off, so it has no power and can't answer
      lamp(w('Cabinet lights', '餐櫃燈'), 'white', { fed: { dev: kitchen.ieee, ep: 3 }, power: 'off', failed: true }, 153),
      curtain(w('Living room curtain', '客廳窗簾')),
      door(w('Front door', '大門')),
      door(w('Back door', '後門'), { seen: Math.floor(Date.now() / 1000) - 4 * 86400, battery: 3 }),
      leak(w('Sink leak sensor', '水槽漏水感測器'), { battery: 12 }),
      plug(w('Freezer plug', '冷凍櫃插座'), { failed: true }),
      climate(w('Cellar climate', '地下室溫濕度計'), {}),
      relay(w('Stairs repeater', '樓梯訊號延伸器')),
      repeater(w('Hallway repeater', '走廊訊號延伸器')),
      asked(w('New remote', '新的遙控器')),
      presence(w('Kitchen presence', '廚房存在感測器')),
      radar(w('Study presence', '書房存在感測器'), 15316),
      air(w('Living room air', '客廳空氣品質')),
      remote(w('Sofa remote', '沙發遙控器')),
      base('', 'TS0001', [{ id: 1, device: 256, in: [0, 4, 5, 6], out: [], values: { Power: 0 } }]),
      base(w('Garden gate', '庭院大門'), 'TS0003', [{ id: 1, device: 256, in: [0, 6], out: [], values: {} }], { ready: false }),
    );
  } else {
    devices.push(
      lamp(w('Bedside lamp left', '床頭燈（左）'), 'colour', {}, 51),
      lamp(w('Bedside lamp right', '床頭燈（右）'), 'colour'),
      lamp(w('Wardrobe strip', '更衣室燈條'), 'dim'),
      curtain(w('Main bedroom curtain', '主臥室窗簾')),
      curtain(w('Kids’ room blind', '兒童房捲簾')),
      door(w('Balcony door', '陽台門'), {}, true),
      remote(w('Bedside remote', '床頭遙控器'), 4),
      luxMotion(w('Landing motion', '樓梯間人體感測器'), 6),
      wallSwitch(w('The switch next to the big window in the upstairs corridor', '二樓走廊靠落地窗那一側的三鍵開關'), [
        w('Corridor lights by the window', '走廊靠窗那一排的嵌燈'),
        w('Night light', '走廊夜燈'),
        w('Dehumidifier', '除濕機'),
      ]),
    );
  }
  return devices;
}

// --- bridges -----------------------------------------------------------------

interface FakeBridge {
  found: FoundBridge;
  password?: string;
  devices: WireDevice[];
  /** It doesn't answer where it is said to be. */
  away?: boolean;
  /** What the plugin knew of it last. */
  known?: { at: number; devices: WireDevice[] };
  /** It takes no password for so many seconds. */
  shut?: number;
  state?: string;
}

interface World {
  settings?: Settings;
  /** Bridges, and after how long the search hears each (never: undefined). */
  bridges: { bridge: FakeBridge; heardAfter?: number }[];
  saveFails?: boolean;
  /** What Homebridge has stored, where that isn't what the settings come to. */
  stored?: StoredThing[];
  matter?: FakeMatter;
}

/** Homebridge's side of Matter, as a scenario begins. */
interface FakeMatter {
  homebridge: string;
  /** Matter is on for the main bridge. A bridge of the plugin's own says it in the settings. */
  on: boolean;
  /** The accessories that can be are over Matter. */
  moved?: boolean;
  /** How many home apps it is paired with; undefined before its first start with Matter. */
  homes?: number;
  /** Nobody can tell any of this. */
  silent?: boolean;
}

/** Something that looks like the code to scan and says nothing, in the shape the plugin's server draws it. */
function fakeQr(size = 25): string {
  let seed = 7;
  const dark = (x: number, y: number) => {
    for (const [left, top] of [
      [0, 0],
      [size - 7, 0],
      [0, size - 7],
    ]) {
      const dx = x - left;
      const dy = y - top;
      if (dx >= -1 && dx <= 7 && dy >= -1 && dy <= 7) {
        return dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6 && (dx % 6 === 0 || dy % 6 === 0 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
      }
    }
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return (seed >> 16) % 2 === 0;
  };
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      path += dark(x, y) ? `M${x} ${y + 0.5}h1` : '';
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges"><path fill="#ffffff" d="M0 0h${size}v${size}H0z"/><path stroke="#000000" d="${path}"/></svg>`;
}

/** The accessories Homebridge would have after a start with these settings. */
function storedBy(settings: Settings | undefined, bridges: FakeBridge[]): StoredThing[] {
  return (settings?.bridges ?? []).flatMap(({ id }) => {
    const bridge = bridges.find((b) => b.found.id === id && (b.known || !b.away)) ?? bridges.find((b) => b.found.id === id);
    const devices = bridge?.away ? bridge.known?.devices : bridge?.devices;
    return thingsOf(devices ?? [], settings ?? {})
      .filter((thing) => !thing.hidden)
      .map((thing) => ({ thing, bridge: id }));
  });
}

const PASSWORD = 'wave1234';

function world(scenario: Scenario, zh: boolean): World {
  serial = 0;
  const w: Words = (en, other) => (zh ? other : en);
  const hall: FakeBridge = {
    found: { id: '7F3A', host: '192.0.2.21', name: 'Hall', version: '0.12.0', locked: false, setup: false },
    devices: smallHome(w),
  };
  const attic: FakeBridge = {
    found: { id: 'C41D', host: '192.0.2.24', name: 'Attic', version: '0.12.0', locked: true, setup: false },
    password: PASSWORD,
    devices: [
      wallSwitch(w('Attic switch', '閣樓開關'), [w('Attic light', '閣樓燈'), w('Roof window', '天窗')]),
      climate(w('Attic climate', '閣樓溫濕度計')),
      plug(w('Dehumidifier plug', '除濕機插座')),
      leak(w('Tank leak sensor', '水塔漏水感測器')),
    ],
  };
  const fresh: FakeBridge = {
    found: { id: '09E2', host: '192.0.2.30', name: 'NamiBridge32-09E2', version: '0.12.0', locked: false, setup: true },
    devices: [],
  };
  const settingsFor = (...bridges: FakeBridge[]): Settings => ({
    platform: 'NamiBridge32',
    name: 'NamiBridge32',
    bridges: bridges.map((b) => ({ id: b.found.id, host: b.found.host, name: b.found.name, ...(b.password ? { password: b.password } : {}) })),
  });
  const hours = (n: number) => Date.now() - n * 3600 * 1000;

  switch (scenario) {
    case 'none':
    case 'manual':
      // `manual`: nothing is heard, but both bridges answer at their addresses
      return { bridges: scenario === 'manual' ? [{ bridge: hall }, { bridge: attic }] : [] };
    case 'first':
      return { bridges: [{ bridge: hall, heardAfter: 900 }] };
    case 'three':
      return {
        bridges: [
          { bridge: hall, heardAfter: 700 },
          { bridge: attic, heardAfter: 1500 },
          { bridge: fresh, heardAfter: 2600 },
        ],
      };
    case 'one':
    case 'savefail': {
      const settings = settingsFor(hall);
      const [hallSwitch, living] = hall.devices;
      settings.accessories = [
        { id: `${hallSwitch.ieee}/1`, show: 'light' },
        { id: `${hallSwitch.ieee}/2`, show: 'light', name: w('Front porch', '門廊燈') },
        { id: `${living.ieee}/3`, show: 'fan', uuid: '6f1c2d6e-0f0e-4a51-9f6e-2d1f6b6f0a11' },
        { id: hall.devices[12].ieee, hide: true },
        { id: hall.devices[13].ieee, dark: 25 },
      ];
      return { settings, bridges: [{ bridge: hall, heardAfter: 600 }, { bridge: attic, heardAfter: 1800 }], saveFails: scenario === 'savefail' };
    }
    case 'large': {
      const down: FakeBridge = { found: { ...hall.found, name: 'Downstairs' }, devices: largeHome(w, 1) };
      const up: FakeBridge = { found: { ...attic.found, name: 'Upstairs' }, password: PASSWORD, devices: largeHome(w, 2) };
      const settings: Settings = { ...settingsFor(down, up), history: true };
      // the sensor that says dark or bright, and one that knows nothing of the light: somebody wrote that by hand
      const blind = down.devices.find((d) => d.model === 'SNZB-03');
      settings.accessories = down.devices.filter((d) => d.model === 'SNZB-06P' || d === blind).map((d) => ({ id: d.ieee, dark: true }));
      // some are called something else in the Home app than on the bridge, and one was left out on purpose
      const one = (model: string) => down.devices.find((d) => d.model === model)!.ieee;
      settings.accessories.push(
        { id: one('SNZB-05'), name: w('Kitchen floor leak', '廚房地板漏水') },
        { id: `${one('TS0004')}/1`, show: 'light', name: w('Pendants', '吊燈') },
        { id: `${one('ZBMINI')}/1`, hide: true },
      );
      // Upstairs as in a home that has been lived in for a while: a good part of the keys was
      // given another name for the Home app, and a quarter was never meant to be in it.
      const renamed: [string, string][] = [
        ['Night light', '夜燈'],
        ['Mirror light', '鏡前燈'],
        ['Desk lamp', '書桌燈'],
        ['Corner lamp', '角落立燈'],
        ['Reading corner', '閱讀角落的燈'],
        ['Shelf lights', '層板燈'],
      ];
      up.devices
        .filter((device) => /^TS000[2-4]$/.test(device.model ?? ''))
        .flatMap((device) => device.eps.map((ep) => `${device.ieee}/${ep.id}`))
        .forEach((id, index) => {
          if (index % 4 === 1) {
            settings.accessories!.push({ id, hide: true });
          } else if (index % 3 === 0) {
            const [en, zh] = renamed[(index / 3) % renamed.length];
            settings.accessories!.push({ id, show: 'light', name: w(en, zh) });
          }
        });
      return { settings, bridges: [{ bridge: down, heardAfter: 500 }, { bridge: up, heardAfter: 900 }] };
    }
    case 'offline': {
      const gone: FakeBridge = { ...attic, away: true, known: { at: hours(3), devices: attic.devices } };
      return { settings: settingsFor(hall, attic), bridges: [{ bridge: hall, heardAfter: 600 }, { bridge: gone }] };
    }
    case 'moved': {
      // the settings still have its old address
      const settings = settingsFor(hall);
      const moved: FakeBridge = { ...hall, found: { ...hall.found, host: '192.0.2.57' } };
      const old: FakeBridge = { ...hall, away: true, known: { at: hours(26), devices: hall.devices } };
      return { settings, bridges: [{ bridge: old }, { bridge: moved, heardAfter: 800 }] };
    }
    case 'wrongpw': {
      const settings = settingsFor(hall, attic);
      settings.bridges![1].password = 'an-old-one';
      return { settings, bridges: [{ bridge: hall, heardAfter: 600 }, { bridge: { ...attic, known: { at: hours(1), devices: attic.devices } }, heardAfter: 1000 }] };
    }
    case 'pending': {
      // Saved, and Homebridge not restarted since: HomeKit still has what was there before.
      const before = settingsFor(hall);
      const settings = settingsFor(hall);
      const [hallSwitch] = hall.devices;
      settings.accessories = [
        { id: `${hallSwitch.ieee}/1`, show: 'light' },
        { id: `${hall.devices[7].ieee}/1`, hide: true },
      ];
      // and one whose device was removed at the bridge, which the plugin keeps for a week
      const removed = lamp(w('Old hall lamp', '舊的走廊燈'), 'dim');
      const stored = [...storedBy(before, [hall]), ...storedBy(before, [{ ...hall, devices: [removed] }])];
      return { settings, bridges: [{ bridge: hall, heardAfter: 600 }], stored };
    }
    case 'matter':
    case 'matterold':
    case 'mattermain':
    case 'matterwait':
    case 'matterpair':
    case 'matterpaired':
    case 'matterchild':
    case 'matterback':
    case 'matterunknown': {
      const flat: FakeBridge = { found: hall.found, devices: matterHome(w) };
      const settings = settingsFor(flat);
      const [keys] = flat.devices;
      settings.accessories = [
        { id: `${keys.ieee}/1`, show: 'light' },
        { id: `${keys.ieee}/2`, show: 'fan' },
      ];
      if (!['matter', 'matterold', 'matterback'].includes(scenario)) {
        settings.matter = true;
      }
      // On a bridge of its own; in `matterchild` somebody has turned HomeKit off for it since
      if (scenario === 'matterwait' || scenario === 'matterchild') {
        const withPort = { enabled: true, port: 5541 };
        settings._bridge = {
          username: '0E:5C:9A:21:7F:3A',
          port: 51999,
          matter: withPort,
          ...(scenario === 'matterchild' ? { hap: { enabled: false } } : {}),
        };
      }
      const moved = ['matterpair', 'matterpaired', 'matterchild', 'matterback', 'matterunknown'].includes(scenario);
      return {
        settings,
        bridges: [{ bridge: flat, heardAfter: 600 }],
        matter: {
          homebridge: scenario === 'matterold' ? '2.4.2' : '2.6.0',
          on: scenario !== 'mattermain',
          moved,
          homes: scenario === 'matterpair' ? 0 : moved ? 1 : undefined,
          silent: scenario === 'matterunknown',
        },
      };
    }
    case 'zigbeeoff':
      // The bridge answers, but its radio is off: two minutes later nobody knows how anything is
      return { settings: settingsFor(hall), bridges: [{ bridge: { ...hall, state: 'disabled' }, heardAfter: 600 }] };
    case 'locked':
      return {
        settings: settingsFor(hall, attic),
        bridges: [{ bridge: hall, heardAfter: 600 }, { bridge: { ...attic, shut: 300, known: { at: hours(1), devices: attic.devices } }, heardAfter: 1000 }],
      };
  }
}

// --- the Api -----------------------------------------------------------------

export interface FakeApi extends Api {
  /** What the page handed over, for those who want to look. */
  log: { changed: Settings[]; saved: Settings[]; closed: boolean };
}

export function fakeApi(options: FakeOptions): FakeApi {
  const { settings, bridges, saveFails, stored, matter = { homebridge: '2.6.0', on: false } } = world(options.scenario, /^zh/i.test(options.language));
  const wait = (ms: number) => new Promise((done) => setTimeout(done, options.fast ? Math.min(ms, 30) : ms));
  const wrong = new Map<string, number>();
  let staged = settings;
  const log: FakeApi['log'] = { changed: [], saved: [], closed: false };

  // Homebridge: what is in config.json, what it started with last, and what came of that
  const all = bridges.map((b) => b.bridge);
  const able = (of: Settings | undefined) => !isOlder(matter.homebridge) && (of?._bridge ? isOn(of._bridge.matter) : matter.on);
  const movable = (of: Settings | undefined) =>
    storedBy(of, all).filter(({ thing }) => missingInMatter(thing).length === 0);
  let onDisk = settings;
  let started = settings;
  let kept = stored;
  let over = matter.moved ? movable(settings) : [];
  let homes = matter.homes;
  const restart = () => {
    started = onDisk;
    kept = undefined;
    over = started?.matter === true && able(started) ? movable(started) : [];
    if (able(started)) {
      homes ??= 0;
    }
    if (over.length > 0 && homes === 0) {
      setTimeout(() => (homes = 1), PAIR_MS);
    }
  };
  const qr = fakeQr();

  const read = async (at: { host: string; id?: string; password?: string }): Promise<ReadResult> => {
    await wait(700);
    const there = bridges.map((b) => b.bridge).find((b) => b.found.host === at.host);
    if (!there || there.away) {
      // the plugin remembers a bridge of the settings by its id, wherever it was
      const meant = bridges.map((b) => b.bridge).find((b) => b.found.id === at.id && b.known);
      return { ok: false, error: 'no_answer', ...(there?.known ?? meant?.known ? { known: there?.known ?? meant?.known } : {}) };
    }
    const known = { bridge: there.found, ...(there.known ? { known: there.known } : {}) };
    if (at.id && at.id !== there.found.id) {
      return { ok: false, error: 'other_bridge' };
    }
    if (there.found.setup) {
      return { ok: false, error: 'setup' };
    }
    if (there.shut) {
      return { ok: false, error: 'too_many_attempts', retry_s: there.shut, ...known };
    }
    if (there.password) {
      if (!at.password) {
        return { ok: false, error: 'password_needed', ...known };
      }
      if (at.password !== there.password) {
        const tries = (wrong.get(there.found.id) ?? 0) + 1;
        wrong.set(there.found.id, tries);
        return tries >= 5 ? { ok: false, error: 'too_many_attempts', retry_s: 300, ...known } : { ok: false, error: 'password_wrong', ...known };
      }
    }
    const info: WireInfo = {
      product: 'NamiBridge32',
      version: there.found.version,
      bridge_id: there.found.id,
      hostname: there.found.name,
      mode: 'normal',
      admin: there.password ? 'set' : 'declined',
      session: !!there.password,
    };
    return { ok: true, bridge: there.found, info, rev: REV, all: true, state: there.state ?? 'online', devices: there.devices, before: there.known?.devices ?? [] };
  };

  // Somebody is at home: every few seconds another key or lamp is switched
  let turn = 0;
  let switched = Date.now();
  const news = async (at: { host: string; since: number }): Promise<NewsResult> => {
    await wait(60);
    const there = bridges.map((b) => b.bridge).find((b) => b.found.host === at.host);
    if (!there || there.away) {
      return { ok: false, error: 'no_answer' };
    }
    const devices: WireDevice[] = [];
    if (!options.still && Date.now() - switched > LIFE_MS) {
      switched = Date.now();
      // but nothing that doesn't answer, and no key a lamp without power hangs on
      const fixed = new Set(there.devices.filter((d) => d.power).map((d) => `${d.fed?.dev}/${d.fed?.ep}`));
      const able = there.devices
        .filter((device) => !device.failed && !device.power)
        .flatMap((device) => device.eps.filter((ep) => typeof ep.values?.Power === 'number' && !fixed.has(`${device.ieee}/${ep.id}`)).map((ep) => ({ device, ep })));
      const one = able[(turn += 5) % Math.max(1, able.length)];
      if (one) {
        one.ep.values = { ...one.ep.values, Power: one.ep.values!.Power ? 0 : 1 };
        one.device.seen = Math.floor(Date.now() / 1000);
        devices.push(JSON.parse(JSON.stringify(one.device)) as WireDevice);
      }
    }
    return { ok: true, rev: at.since + devices.length, all: false, state: there.state ?? 'online', devices };
  };

  return {
    log,
    async find(onFound) {
      const heard: FoundBridge[] = [];
      const start = Date.now();
      for (const { bridge, heardAfter } of [...bridges].sort((a, b) => (a.heardAfter ?? 0) - (b.heardAfter ?? 0))) {
        if (heardAfter === undefined) {
          continue;
        }
        await wait(Math.max(0, heardAfter - (Date.now() - start)));
        heard.push(bridge.found);
        onFound(bridge.found);
      }
      await wait(Math.max(0, 4000 - (Date.now() - start)));
      return heard;
    },
    read,
    news,
    async settings() {
      await wait(250);
      return settings ? (JSON.parse(JSON.stringify(settings)) as Settings) : undefined;
    },
    async accessories() {
      await wait(400);
      if (options.oldUi) {
        return undefined;
      }
      return (kept ?? storedBy(started, all)).filter(({ thing }) => !over.some((one) => one.thing.id === thing.id));
    },
    async matter(): Promise<MatterState | undefined> {
      await wait(200);
      if (matter.silent) {
        return undefined;
      }
      return {
        homebridge: matter.homebridge,
        own: onDisk?._bridge !== undefined,
        on: onDisk?._bridge ? isOn(onDisk._bridge.matter) : matter.on,
        over,
        ...(homes === undefined ? {} : { pairing: { code: '3497-011-2332', qr, homes } }),
      };
    },
    async change(next) {
      staged = next;
      log.changed.push(next);
    },
    async save() {
      await wait(600);
      if (saveFails) {
        throw new Error('EACCES: permission denied, open config.json');
      }
      if (staged) {
        log.saved.push(staged);
      }
      onDisk = staged;
      // and somebody restarts Homebridge a little later, as the page asks
      if (!options.still) {
        setTimeout(restart, RESTART_MS);
      }
    },
    close() {
      log.closed = true;
    },
    async scheme() {
      return options.scheme;
    },
    async language() {
      return options.language;
    },
  };
}
