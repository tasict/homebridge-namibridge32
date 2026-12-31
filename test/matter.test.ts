import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { matterParts, missingInMatter, unlistedByApple } from '../src/model/matter.js';
import type { Settings } from '../src/model/settings.js';
import { thingsOf } from '../src/model/things.js';
import type { WireDevice } from '../src/model/wire.js';
import { label } from '../src/matter/accessory.js';
import {
  CLIMATE,
  climate,
  COLOUR_LAMP,
  CURTAIN,
  DOOR,
  everything,
  FakeBridge,
  LAMP,
  LEAK,
  leak,
  plug,
  RADAR,
  REMOTE,
  remote,
  SWITCH,
  wallSwitch,
} from './fake-bridge.js';
import { FakeMatter, hap, Home, pause, until } from './fake-homebridge.js';

const { Characteristic: C, Service: S } = hap;

let home: Home;
let bridge: FakeBridge;
let matter: FakeMatter;
let expected: unknown[] = [];

beforeEach(() => {
  home = new Home();
  matter = home.matter = new FakeMatter();
});
afterEach(async () => {
  const errors = home.lines.filter((l) => l.startsWith('error'));
  home.end();
  await bridge?.stop().catch(() => undefined);
  expect(errors).toEqual(expected);
  expected = [];
});

const settings = (more: Partial<Settings>): Partial<Settings> => ({ bridges: [{ id: 'A1B2', host: bridge.host }], ...more });

/** A home over Matter from the first start on. */
async function begin(devices = everything(), more: Partial<Settings> = {}) {
  bridge = await new FakeBridge({ waits: true }, devices).start();
  home.start(settings({ matter: true, ...more }));
  await until(() => matter.names().length > 0);
  await pause(50);
}

/** One that has been in HomeKit until now. */
async function inHomeKit(devices = everything()) {
  bridge = await new FakeBridge({ waits: true }, devices).start();
  home.start(settings({}));
  await until(() => home.registered.length > 0);
  home.stop();
}

const co2 = (): WireDevice => ({
  ieee: '00000000000000B0',
  name: 'Air',
  model: 'TEST',
  ready: true,
  seen: Math.floor(Date.now() / 1000),
  eps: [{ id: 1, device: 770, in: [0, 1026, 1029], values: { CO2: 600, Temperature: 21, Humidity: 50 } }],
});

describe('what a thing is over Matter', () => {
  it('keeps a sensor whole that has a reading Matter has nothing for', () => {
    const [air] = thingsOf([co2()], {});
    expect(missingInMatter(air)).toEqual(['co2']);
    const split = thingsOf([co2()], { devices: [{ id: co2().ieee, split: true }] });
    expect(split.map((thing) => missingInMatter(thing).length)).toEqual([0, 0, 1]);
  });

  it("knows what isn't on Apple's list", () => {
    const things = thingsOf([leak(), climate(), remote(), wallSwitch()], { accessories: [{ id: `${SWITCH}/1`, show: 'fan' }] });
    expect(things.map((thing) => [thing.name, unlistedByApple(thing)])).toEqual([
      ['Sink', ['leak']],
      ['Bathroom', []],
      ['Bed remote', ['remote']],
      ['Hall', ['fan']],
      ['Hall switch 2', []],
    ]);
  });

  it('has parts only where it is several in one', () => {
    const [bathroom, sink] = thingsOf([climate(), leak()], {});
    expect(matterParts(bathroom).map((part) => part.id)).toEqual(['Temperature-1', 'Humidity-1']);
    expect(matterParts(sink)).toEqual([]);
  });

  it('cuts names between characters', () => {
    expect(label('二樓主臥室的床頭燈和化妝台的燈')).toBe('二樓主臥室的床頭燈和');
    expect(label('Lamp')).toBe('Lamp');
  });
});

describe('over Matter', () => {
  it('there is all that can be, and nothing of it in HomeKit', async () => {
    await begin([...everything(), co2()]);
    expect(Object.fromEntries(matter.names().map((name) => [name, matter.type(name)]))).toEqual({
      Hall: 'OnOffOutlet',
      'Hall switch 2': 'OnOffOutlet',
      'Desk plug': 'OnOffOutlet',
      'Bedroom lamp': 'ColorTemperatureLight',
      'Shelf lamp': 'ExtendedColorLight',
      Curtain: 'WindowCovering',
      'Bed remote': 'BridgedNode[GenericSwitch GenericSwitch]',
      Bathroom: 'BridgedNode[TemperatureSensor HumiditySensor]',
      'Front door': 'ContactSensor',
      Sink: 'LeakSensor',
      Study: 'MotionSensor',
      Stairs: 'MotionSensor',
    });
    expect(home.names()).toEqual(['Air']);
  });

  it('shows what the bridge says', async () => {
    await begin();
    await until(() => (matter.shown('Hall', 'onOff') as { onOff: boolean }).onOff);
    expect(matter.shown('Bedroom lamp', 'levelControl')).toMatchObject({ currentLevel: 127 });
    expect(matter.shown('Bedroom lamp', 'colorControl')).toMatchObject({ colorMode: 2, colorTemperatureMireds: 300 });
    expect(matter.shown('Shelf lamp', 'colorControl')).toMatchObject({ colorMode: 0, currentHue: 127, currentSaturation: 254 });
    expect(matter.shown('Curtain', 'windowCovering')).toMatchObject({ currentPositionLiftPercent100ths: 10_000 });
    expect(matter.shown('Bathroom', 'temperatureMeasurement', 'Temperature-1')).toEqual({ measuredValue: 2340 });
    expect(matter.shown('Bathroom', 'relativeHumidityMeasurement', 'Humidity-1')).toEqual({ measuredValue: 6100 });
    expect(matter.shown('Bathroom', 'powerSource')).toMatchObject({ batPercentRemaining: 24, batChargeLevel: 1 });
    expect(matter.shown('Front door', 'booleanState')).toEqual({ stateValue: true });
    expect(matter.shown('Sink', 'booleanState')).toEqual({ stateValue: false });
    expect(matter.shown('Study', 'occupancySensing')).toEqual({ occupancy: { occupied: true } });

    bridge.set(DOOR, 1, { Contact: 1 });
    bridge.set(LEAK, 1, { Water: 1 });
    await until(() => !(matter.shown('Front door', 'booleanState') as { stateValue: boolean }).stateValue);
    await until(() => (matter.shown('Sink', 'booleanState') as { stateValue: boolean }).stateValue);
  });

  it('does what it is told', async () => {
    await begin();
    const told = async (...what: Parameters<FakeMatter['command']>) => {
      bridge.commands = [];
      expect(await matter.command(...what)).toBe('ok');
      return bridge.commands.map(({ dev, ep, cmd, v }) => `${dev.slice(-2)}/${ep} ${cmd} ${v}`);
    };
    expect(await told('Hall', 'onOff', 'off')).toEqual(['A1/1 Power 0']);
    expect(await told('Bedroom lamp', 'levelControl', 'moveToLevelWithOnOff', { level: 200 })).toEqual(['A3/1 Dimmer 200']);
    expect(await told('Bedroom lamp', 'colorControl', 'moveToColorTemperatureLogic', { colorTemperatureMireds: 250 })).toEqual([
      'A3/1 CT 250',
    ]);
    expect(await told('Shelf lamp', 'colorControl', 'moveToHueAndSaturationLogic', { hue: 10, saturation: 99 })).toEqual([
      'A4/11 HueSat 10,99',
    ]);
    expect(await told('Shelf lamp', 'colorControl', 'moveToColorLogic', { targetX: 0x4ccc, targetY: 0x9999 })).toEqual([
      expect.stringMatching(/^A4\/11 HueSat \d+,\d+$/),
    ]);
    expect(await told('Curtain', 'windowCovering', 'goToLiftPercentage', { liftPercent100thsValue: 0 })).toEqual(['A5/1 ShutterOpen ']);
    expect(await told('Curtain', 'windowCovering', 'goToLiftPercentage', { liftPercent100thsValue: 7000 })).toEqual([
      'A5/1 ShutterLift 70',
    ]);
    expect(await told('Curtain', 'windowCovering', 'stopMotion')).toEqual(['A5/1 ShutterStop ']);
  });

  it('switches a fan', async () => {
    await begin([plug()], { accessories: [{ id: `${plug().ieee}/1`, show: 'fan' }] });
    expect(await matter.command('Desk plug', 'fanControl', 'fanModeChange', { fanMode: 0 })).toBe('ok');
    expect(bridge.commands.at(-1)).toMatchObject({ cmd: 'Power', v: [0] });
    await until(() => (matter.shown('Desk plug', 'fanControl') as { fanMode: number }).fanMode === 0);
    expect(await matter.command('Desk plug', 'fanControl', 'percentSettingChange', { percentSetting: 40 })).toBe('ok');
    expect(bridge.commands.at(-1)).toMatchObject({ cmd: 'Power', v: [1] });
  });

  it('says so when a command fails, and then shows how it is', async () => {
    await begin();
    bridge.refuse = { status: 409, error: 'offline' };
    expect(await matter.command('Hall', 'onOff', 'off')).toBe('"Hall" doesn\'t answer.');
    // a home app may show the switch as off in the meantime
    matter.state.get(matter.get('Hall').UUID)!.onOff = { onOff: false };
    await until(() => (matter.shown('Hall', 'onOff') as { onOff: boolean }).onOff);
  });

  it('shows what the device did in the end, not what was asked of it', async () => {
    await begin();
    bridge.obeys = false;
    expect(await matter.command('Hall', 'onOff', 'off', {}, { onOff: false })).toBe('ok');
    await pause(700);
    expect(matter.shown('Hall', 'onOff')).toEqual({ onOff: false });
    await until(() => (matter.shown('Hall', 'onOff') as { onOff: boolean }).onOff, 9000);
  }, 15_000);

  it('passes presses on', async () => {
    await begin();
    bridge.press(REMOTE, 1, 'single');
    bridge.press(REMOTE, 2, 'hold');
    bridge.press(REMOTE, 1, 'double');
    await until(() => matter.gestures.length === 3);
    expect(matter.gestures.sort()).toEqual([
      'Bed remote button-1 doublePress',
      'Bed remote button-1 singlePress',
      'Bed remote button-2 longPress',
    ]);
  });

  it('never makes up what nobody knows', async () => {
    await begin();
    bridge.change(SWITCH, { failed: true });
    bridge.change(RADAR, { failed: true });
    await until(() => matter.shown('Hall', 'onOff') === 'not reachable');
    await until(() => matter.shown('Study', 'occupancySensing') === 'not reachable');
    bridge.change(SWITCH, { failed: false });
    await until(() => matter.shown('Hall', 'onOff') !== 'not reachable');

    // a number can be unknown by itself
    const { eps } = bridge.devices.get(CLIMATE)!;
    bridge.change(CLIMATE, { eps: [{ ...eps[0], values: { Temperature: 20 } }] });
    await until(() => (matter.shown('Bathroom', 'relativeHumidityMeasurement', 'Humidity-1') as { measuredValue: unknown }).measuredValue === null);
    expect(matter.shown('Bathroom', 'temperatureMeasurement', 'Temperature-1')).toEqual({ measuredValue: 2000 });
  });

  it("doesn't take a leak for over because the bridge forgot it", async () => {
    await begin([leak()]);
    bridge.set(LEAK, 1, { Water: 1 });
    await until(() => (matter.shown('Sink', 'booleanState') as { stateValue: boolean }).stateValue);
    bridge.change(LEAK, { eps: [{ ...bridge.devices.get(LEAK)!.eps[0], values: {} }] });
    await until(() => matter.shown('Sink', 'booleanState') === 'not reachable');
    bridge.set(LEAK, 1, { Water: 0 });
    await until(() => matter.shown('Sink', 'booleanState') !== 'not reachable');
    expect(matter.shown('Sink', 'booleanState')).toEqual({ stateValue: false });
  });
});

describe('a start over Matter', () => {
  const shapes = () =>
    [...matter.accessories.values()]
      .map(({ UUID, displayName, deviceType, clusters, handlers, parts }) =>
        JSON.stringify([UUID, displayName, deviceType.name, clusters, Object.keys(handlers ?? {}), parts?.map((p) => [p.id, p.deviceType.name, p.clusters])]),
      )
      .sort();

  it('declares the same as the last one, though no bridge answers', async () => {
    await begin();
    const before = shapes();
    home.stop();
    matter.story.length = 0;
    await bridge.stop();
    home.start(settings({ matter: true }));
    await until(() => matter.story.length === 12);
    await pause(50);
    expect(shapes()).toEqual(before);
    expect(matter.story.every((line) => line.startsWith('register '))).toBe(true);
    // Homebridge shows the last state until we know better
    await until(() => matter.shown('Hall', 'onOff') === 'not reachable', 5000);
  }, 15_000);

  it('waits until Matter is ready', async () => {
    matter.starting = 1;
    bridge = await new FakeBridge({ waits: true }, [wallSwitch()]).start();
    home.start(settings({ matter: true }));
    await until(() => matter.names().length === 2, 8000);
  }, 12_000);

  it('takes a new name without losing the accessory', async () => {
    await begin([wallSwitch()]);
    const { UUID } = matter.get('Hall');
    const { eps } = bridge.devices.get(SWITCH)!;
    bridge.change(SWITCH, { eps: eps.map((ep) => (ep.id === 1 ? { ...ep, name: 'Corridor' } : ep)) });
    await until(() => matter.names().includes('Corridor'));
    expect(matter.get('Corridor').UUID).toBe(UUID);
    expect(await matter.command('Corridor', 'onOff', 'off')).toBe('ok');
    expect(bridge.commands).toHaveLength(1);
    await until(() => !(matter.shown('Corridor', 'onOff') as { onOff: boolean }).onOff);
    expect(matter.story.filter((line) => line.startsWith('unregister'))).toEqual([]);
  });

  it('removes what was hidden, and nothing because a bridge is away', async () => {
    await begin([wallSwitch(), leak()]);
    home.stop();
    home.start(settings({ matter: true, accessories: [{ id: `${SWITCH}/2`, hide: true }] }));
    await until(() => matter.names().length === 2);
    expect(matter.names()).toEqual(['Hall', 'Sink']);
    home.stop();
    matter.story.length = 0;
    home.start({ matter: true, bridges: [{ id: 'A1B2' } as never] });
    await until(() => matter.shown('Hall', 'onOff') === 'not reachable');
    expect(matter.names()).toEqual(['Hall', 'Sink']);
    expect(matter.story).toEqual(['register Hall', 'register Sink']);
    expect(await matter.command('Hall', 'onOff', 'off')).toBe('"Hall" doesn\'t answer.');
    expected = [expect.stringContaining('A bridge in the settings')];
  });
});

describe('between HomeKit and Matter', () => {
  it('nothing leaves HomeKit before it is over Matter', async () => {
    await inHomeKit();
    const all = home.names();
    home.start(settings({ matter: true }));
    expect(home.names()).toEqual(all);
    await until(() => home.names().length === 0);
    const { story } = matter;
    expect(story).toHaveLength(all.length * 2);
    for (const name of all) {
      expect(story.indexOf(`register ${name}`)).toBeLessThan(story.indexOf(`leave ${name}`));
    }
  });

  it('one that Matter refuses stays in HomeKit', async () => {
    await inHomeKit();
    matter.refuses.add('Curtain');
    home.start(settings({ matter: true }));
    await until(() => home.names().length === 1);
    expect(home.names()).toEqual(['Curtain']);
    expect(await home.write('Curtain', S.WindowCovering, C.TargetPosition, 100)).toBe('ok');
    expect(bridge.commands.at(-1)).toMatchObject({ dev: CURTAIN, cmd: 'ShutterOpen' });
    expected = [expect.stringContaining('did not take "Curtain"')];
  });

  it("doesn't ask again and again for one that was refused", async () => {
    await inHomeKit([wallSwitch(), leak()]);
    matter.refuses.add('Sink');
    home.start(settings({ matter: true }));
    await until(() => home.names().length === 1);
    const { eps } = bridge.devices.get(SWITCH)!;
    bridge.change(SWITCH, { eps: eps.map((ep) => (ep.id === 1 ? { ...ep, name: 'Corridor' } : ep)) });
    await until(() => matter.names().includes('Corridor'));
    await pause(50);
    expect(home.names()).toEqual(['Sink']);
    expected = [expect.stringContaining('did not take "Sink"')]; // once
  });

  it.each([
    ['is off for the bridge', (m: FakeMatter) => (m.enabled = false), 'Matter is off for the bridge'],
    ['is too old', (m: FakeMatter) => (m.old = true), 'it needs Homebridge 2.5.1'],
  ])('everything stays in HomeKit when Matter %s', async (_, spoil, says) => {
    await inHomeKit();
    const all = home.names();
    spoil(matter);
    home.start(settings({ matter: true }));
    await until(() => home.shown('Hall', S.Switch, C.On) === true);
    expect(home.names()).toEqual(all);
    expect(home.unregistered).toEqual([]);
    expect(matter.names()).toEqual([]);
    expect(home.lines.filter((l) => l.startsWith('warn'))).toEqual([expect.stringContaining(says)]);
  });

  it('a Homebridge without any Matter works as ever', async () => {
    home.matter = undefined;
    await inHomeKit();
    home.start(settings({ matter: true }));
    await until(() => home.shown('Hall', S.Switch, C.On) === true);
    expect(home.unregistered).toEqual([]);
  });

  it('Matter hears of nothing as long as nobody asks for it', async () => {
    await inHomeKit();
    home.start(settings({}));
    await until(() => home.shown('Hall', S.Switch, C.On) === true);
    expect(matter.story).toEqual([]);
    expect(home.unregistered).toEqual([]);
  });

  it('all stays as it is when "matter" is neither true nor false', async () => {
    await inHomeKit();
    const all = home.names();
    home.start(settings({ matter: 'yes' as never }));
    await until(() => home.shown('Hall', S.Switch, C.On) === true);
    expect(home.names()).toEqual(all);
    expect(matter.names()).toEqual([]);
    expected = [expect.stringContaining('"matter" in the settings')];
  });

  it('all stays over Matter when a list in the settings is broken', async () => {
    await begin([wallSwitch(), leak()]);
    home.stop();
    matter.story.length = 0;
    home.start(settings({ matter: true, accessories: {} as never }));
    await until(() => matter.story.length === 3);
    await until(() => (matter.shown('Hall', 'onOff') as { onOff: boolean }).onOff);
    expect(await matter.command('Hall', 'onOff', 'off')).toBe('ok');
    expect(matter.names()).toEqual(['Hall', 'Hall switch 2', 'Sink']);
    expect(home.names()).toEqual([]);
    expected = [expect.stringContaining('"accessories" in the settings')];
  });

  it('goes back', async () => {
    await inHomeKit();
    const all = home.names();
    const uuids = [...home.accessories.keys()].sort();
    home.start(settings({ matter: true }));
    await until(() => home.names().length === 0);
    home.stop();
    home.start(settings({ matter: false }));
    expect(home.names()).toEqual(all);
    await until(() => matter.names().length === 0);
    expect([...home.accessories.keys()].sort()).toEqual(uuids);
    expect(home.lines.filter((l) => l.startsWith('warn'))).toEqual([]);
  });

  it('keeps a lamp behind a wall switch one accessory', async () => {
    await begin(everything(), { accessories: [{ id: `${LAMP}/1`, power: `${SWITCH}/1` }] });
    expect(matter.names()).not.toContain('Hall');
    expect(await matter.command('Bedroom lamp', 'onOff', 'off')).toBe('ok');
    expect(bridge.commands.at(-1)).toMatchObject({ dev: SWITCH, ep: 1, cmd: 'Power', v: [0] });
    bridge.set(SWITCH, 1, { Power: 1 });
    await until(() => (matter.shown('Bedroom lamp', 'onOff') as { onOff: boolean }).onOff);
    expect(bridge.devices.has(COLOUR_LAMP)).toBe(true);
  });
});
