import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Settings } from '../src/model/settings.js';
import { historyStore, readSnapshot, snapshotPath, writeSnapshot } from '../src/store.js';
import {
  CLIMATE,
  climate,
  COLOUR_LAMP,
  CURTAIN,
  everything,
  FakeBridge,
  LAMP,
  lamp,
  LEAK,
  leak,
  PLUG,
  RADAR,
  radar,
  REMOTE,
  SWITCH,
  wallSwitch,
  type FakeOptions,
} from './fake-bridge.js';
import { hap, Home, pause, until } from './fake-homebridge.js';

const { Characteristic: C, Service: S } = hap;

let home: Home;
let bridge: FakeBridge;
/** Lines of errors a test wants to see. */
let expected: unknown[] = [];

beforeEach(() => {
  home = new Home();
});
afterEach(async () => {
  const errors = home.lines.filter((l) => l.startsWith('error'));
  home.end();
  await bridge?.stop().catch(() => undefined);
  expect(errors).toEqual(expected);
  expected = [];
});

async function begin(settings: Partial<Settings> = {}, devices = everything(), options: FakeOptions = { waits: true }) {
  bridge = await new FakeBridge(options, devices).start();
  home.start({ bridges: [{ id: 'A1B2', host: bridge.host, password: options.password }], ...settings });
  await until(() => home.registered.length > 0);
  return () => home.start({ bridges: [{ id: 'A1B2', host: bridge.host, password: options.password }], ...settings });
}

describe('the accessories', () => {
  it('have the services their devices need', async () => {
    await begin();
    expect(Object.fromEntries(home.names().map((n) => [n, home.shape(n)]))).toEqual({
      Hall: 'Switch{On}',
      'Hall switch 2': 'Switch{On}',
      'Desk plug': 'Outlet{On,OutletInUse}',
      'Bedroom lamp': expect.stringMatching(/^Lightbulb\{On,Brightness,ColorTemperature,.*Transition/),
      'Shelf lamp': expect.stringMatching(/^Lightbulb\{On,Brightness,ColorTemperature,Hue,Saturation,/),
      Curtain: 'WindowCovering{CurrentPosition,PositionState,TargetPosition}',
      'Bed remote':
        'ServiceLabel{ServiceLabelNamespace} StatelessProgrammableSwitch#1{ProgrammableSwitchEvent,ServiceLabelIndex} ' +
        'StatelessProgrammableSwitch#2{ProgrammableSwitchEvent,ServiceLabelIndex} Battery{StatusLowBattery,BatteryLevel}',
      Bathroom:
        'TemperatureSensor{CurrentTemperature,StatusLowBattery} HumiditySensor{CurrentRelativeHumidity,StatusLowBattery} ' +
        'Battery{StatusLowBattery,BatteryLevel}',
      'Front door': 'ContactSensor{ContactSensorState,StatusLowBattery} Battery{StatusLowBattery,BatteryLevel}',
      Sink: 'LeakSensor{LeakDetected}',
      Study: 'OccupancySensor{OccupancyDetected}',
      Stairs: 'MotionSensor{MotionDetected,StatusLowBattery} Battery{StatusLowBattery,BatteryLevel}',
    });
  });

  it('say what the bridge says', async () => {
    await begin();
    expect(await home.read('Hall', S.Switch, C.On)).toBe(true);
    expect(await home.read('Bedroom lamp', S.Lightbulb, C.Brightness)).toBe(50);
    expect(await home.read('Bedroom lamp', S.Lightbulb, C.ColorTemperature)).toBe(300);
    expect(await home.read('Shelf lamp', S.Lightbulb, C.Hue)).toBe(180);
    expect(await home.read('Curtain', S.WindowCovering, C.CurrentPosition)).toBe(0);
    expect(await home.read('Bathroom', S.TemperatureSensor, C.CurrentTemperature)).toBeCloseTo(23.4);
    expect(await home.read('Bathroom', S.Battery, C.StatusLowBattery)).toBe(1);
    expect(await home.read('Front door', S.ContactSensor, C.StatusLowBattery)).toBe(0);
    expect(await home.read('Study', S.OccupancySensor, C.OccupancyDetected)).toBe(1);
    bridge.set(SWITCH, 1, { Power: 0 });
    await until(() => home.shown('Hall', S.Switch, C.On) === false);
  });

  it("don't jump back while a device takes its time", async () => {
    await begin();
    bridge.obeys = false;
    expect(await home.write('Desk plug', S.Outlet, C.On, false)).toBe('ok');
    bridge.set(PLUG, 1, { ActivePower: 47 }); // other news, which doesn't say that it is off
    await pause(200);
    expect(home.shown('Desk plug', S.Outlet, C.On)).toBe(false);
  });

  it('pass presses on', async () => {
    await begin();
    const presses: unknown[] = [];
    home
      .characteristic('Bed remote', S.StatelessProgrammableSwitch, C.ProgrammableSwitchEvent, '2')
      .on('change', ({ newValue }) => presses.push(newValue));
    await until(() => bridge.polls.length >= 2);
    bridge.press(REMOTE, 2, 'hold');
    bridge.press(REMOTE, 1, 'single');
    bridge.press(REMOTE, 2, 'shake');
    await until(() => presses.length === 1);
    await pause(100);
    expect(presses).toEqual([2]);
  });
});

describe('commands', () => {
  it('go out as one for one wish, and show at once', async () => {
    await begin();
    await until(() => bridge.polls.length >= 2);
    bridge.obeys = false;
    const [on, bright] = await Promise.all([
      home.write('Bedroom lamp', S.Lightbulb, C.On, true),
      home.write('Bedroom lamp', S.Lightbulb, C.Brightness, 80),
    ]);
    expect([on, bright]).toEqual(['ok', 'ok']);
    expect(bridge.commands).toEqual([{ dev: LAMP, ep: 1, cmd: 'Dimmer', v: [203] }]);
    bridge.change(LAMP, { seen: 1 }); // news, with the brightness from before
    await pause(100);
    expect(home.shown('Bedroom lamp', S.Lightbulb, C.Brightness)).toBe(80);
  });

  it('do for switches, colours and curtains', async () => {
    await begin();
    await home.write('Hall', S.Switch, C.On, false);
    await Promise.all([home.write('Shelf lamp', S.Lightbulb, C.Hue, 90), home.write('Shelf lamp', S.Lightbulb, C.Saturation, 50)]);
    await home.write('Curtain', S.WindowCovering, C.TargetPosition, 30);
    await until(() => home.shown('Curtain', S.WindowCovering, C.CurrentPosition) === 30);
    await home.write('Curtain', S.WindowCovering, C.TargetPosition, 100);
    expect(bridge.commands.map((c) => `${c.dev.slice(-2)} ${c.cmd} ${c.v}`)).toEqual([
      `${SWITCH.slice(-2)} Power 0`,
      `${COLOUR_LAMP.slice(-2)} HueSat 64,127`,
      `${CURTAIN.slice(-2)} ShutterLift 70`,
      `${CURTAIN.slice(-2)} ShutterOpen `,
    ]);
  });

  it('say so when they fail, and show what is', async () => {
    await begin();
    bridge.refuse = { status: 409, error: 'offline' };
    expect(await home.write('Hall', S.Switch, C.On, false)).toBe('No Response');
    await until(() => home.shown('Hall', S.Switch, C.On) === true);
    bridge.refuse = undefined;
    bridge.change(SWITCH, { failed: true });
    await until(() => home.shown('Hall', S.Switch, C.On) === 'No Response');
    expect(await home.read('Hall', S.Switch, C.On)).toBe('No Response');
  });
});

describe('a start', () => {
  it('has all accessories at once, without the bridge', async () => {
    const again = await begin();
    const [before, uuids] = [home.names(), [...home.accessories.keys()].sort()];
    home.stop();
    await bridge.stop();

    again();
    expect(home.names()).toEqual(before);
    expect(home.registered).toEqual([]);
    expect(home.unregistered).toEqual([]);
    expect(await home.read('Hall', S.Switch, C.On)).toBe('No Response');

    home.stop();
    home.accessories.clear(); // moved here from another plugin: not even in the cache
    again();
    expect([...home.accessories.keys()].sort()).toEqual(uuids);
  });

  it('takes a leak sensor that tells only of its battery for dry, as long as it is heard', async () => {
    const quiet = (more: object) => ({ ...leak(), zone: 42, battery: 100, eps: [{ ...leak().eps[0], values: { BatteryPercentage: 100 } }], ...more });
    await begin({}, [quiet({})]);
    const shown = () => home.read('Sink', S.LeakSensor, C.LeakDetected);
    await until(async () => (await shown()) === 0);
    bridge.set(LEAK, 1, { Water: 1 });
    await until(() => home.shown('Sink', S.LeakSensor, C.LeakDetected) === 1);
    bridge.set(LEAK, 1, { Water: 0 });
    await until(() => home.shown('Sink', S.LeakSensor, C.LeakDetected) === 0);
    // silent for four days, or not set up to the end: then nobody knows
    bridge.put(quiet({ seen: Math.floor(Date.now() / 1000) - 4 * 86400 }));
    await until(() => home.shown('Sink', S.LeakSensor, C.LeakDetected) === 'No Response');
    bridge.put(quiet({}));
    await until(() => home.shown('Sink', S.LeakSensor, C.LeakDetected) === 0);
    bridge.put(quiet({ ready: false }));
    await until(() => home.shown('Sink', S.LeakSensor, C.LeakDetected) === 'No Response');
  });

  it("doesn't take a leak for over because the bridge forgot it", async () => {
    const quiet = (battery: number) => ({ ...leak(), zone: 42, battery, eps: [{ ...leak().eps[0], values: { BatteryPercentage: battery } }] });
    const shown = () => home.shown('Sink', S.LeakSensor, C.LeakDetected);
    const again = await begin({}, [quiet(100)]);
    bridge.set(LEAK, 1, { Water: 1 });
    await until(() => shown() === 1);
    // Kept at once: the same power cut may stop Homebridge, too
    await until(() => readSnapshot(home.storage, 'A1B2')?.devices[0].eps[0].values?.Water === 1);

    bridge.devices.set(LEAK, quiet(90));
    bridge.restart();
    await until(() => home.shown('Sink', S.Battery, C.BatteryLevel) === 90);
    expect(shown()).toBe('No Response');
    home.stop();
    again();
    await until(() => home.shown('Sink', S.Battery, C.BatteryLevel) === 90);
    expect(await home.read('Sink', S.LeakSensor, C.LeakDetected)).toBe('No Response');

    bridge.set(LEAK, 1, { Water: 1 });
    await until(() => shown() === 1);
    bridge.set(LEAK, 1, { Water: 0 });
    await until(() => shown() === 0);
  });

  it('waits a moment for the first answer instead of saying No Response', async () => {
    const again = await begin();
    home.stop();
    again();
    expect(await home.read('Hall', S.Switch, C.On)).toBe(true);
  });

  it('keeps accessories whose bridge never told us of them', async () => {
    const again = await begin();
    home.stop();
    await bridge.stop();
    writeSnapshot(home.storage, { id: 'A1B2', at: 0, devices: [], gone: {} });
    again();
    expect(home.unregistered).toEqual([]);
    expect(home.names()).toHaveLength(12);
    expect(await home.read('Hall', S.Switch, C.On)).toBe('No Response');
  });

  it('keeps them when the settings are broken, and lets go when they are not', async () => {
    await begin();
    home.stop();
    home.start({ bridges: [{ id: 'A1B2' }] as never });
    expect(home.unregistered).toEqual([]);
    expect(home.lines.filter((l) => l.startsWith('error'))).toHaveLength(1);
    home.stop();
    home.start({});
    expect(home.unregistered).toEqual([]);
    home.stop();
    home.start({ bridges: [] });
    expect(home.unregistered).toHaveLength(12);
  });

  it.each([
    ['accessories', { id: `${SWITCH}/1`, show: 'light' }],
    ['accessories', [null]],
    ['devices', 'none'],
  ])('leaves all as it was when "%s" is no list', async (key, wrong) => {
    await begin({ accessories: [{ id: `${SWITCH}/1`, show: 'light', name: 'Ceiling' }], devices: [{ id: CLIMATE, split: true }] });
    const before = home.names().map((name) => [name, home.shape(name)]);
    expect(before).toContainEqual(['Ceiling', 'Lightbulb{On}']);
    home.stop();
    home.start({ bridges: [{ id: 'A1B2', host: bridge.host }], [key]: wrong as never });
    expect(await home.read('Ceiling', S.Lightbulb, C.On)).toBe(true);
    bridge.set(SWITCH, 1, { Power: 0 });
    await until(() => home.shown('Ceiling', S.Lightbulb, C.On) === false);
    expect(home.names().map((name) => [name, home.shape(name)])).toEqual(before);
    expect([home.registered, home.unregistered]).toEqual([[], []]);
    expected = [expect.stringContaining(`"${key}" in the settings has to be a list`)];
  });

  it('gives an accessory the identity the settings want', async () => {
    const uuid = '01234567-89ab-4cde-8f01-23456789abcd';
    await begin({
      accessories: [
        { id: `${SWITCH}/1`, show: 'light', uuid: uuid.toUpperCase() },
        { id: `${SWITCH}/2`, uuid },
      ],
    });
    expect(home.accessories.get(uuid)?.displayName).toBe('Hall');
    expect(home.shape('Hall')).toBe('Lightbulb{On}');
    expected = [expect.stringContaining('same "uuid"')];
  });
});

describe('changes', () => {
  it('brings new devices in and keeps removed ones for a while', async () => {
    await begin({}, [wallSwitch()]);
    bridge.put(lamp());
    await until(() => home.names().includes('Bedroom lamp'));
    bridge.remove(LAMP);
    await until(() => home.shown('Bedroom lamp', S.Lightbulb, C.On) === 'No Response');
    expect(home.unregistered).toEqual([]);
    home.stop();
    expect(Object.keys(readSnapshot(home.storage, 'A1B2')!.gone)).toEqual([LAMP]);
  });

  it('takes in a second reading, whichever came first', async () => {
    const probe = (id: number, value?: number) => ({ id, in: [0], values: value === undefined ? {} : { Temperature: value } });
    await begin({}, [{ ieee: CLIMATE, name: 'Freezer', sleepy: true, eps: [probe(1), probe(2, -18)] }]);
    expect(home.shape('Freezer')).toBe('TemperatureSensor#Temperature-2{CurrentTemperature}');
    bridge.set(CLIMATE, 1, { Temperature: 4 });
    await until(() => home.get('Freezer').getServiceById(S.TemperatureSensor, 'Temperature-1'));
    expect(await home.read('Freezer', S.TemperatureSensor, C.CurrentTemperature, 'Temperature-1')).toBe(4);
    expect(await home.read('Freezer', S.TemperatureSensor, C.CurrentTemperature, 'Temperature-2')).toBe(-18);
  });

  it('renames without a new identity', async () => {
    await begin({}, [lamp()]);
    const [uuid] = home.accessories.keys();
    bridge.change(LAMP, { name: 'Reading lamp' });
    await until(() => home.names()[0] === 'Reading lamp');
    expect([...home.accessories.keys()]).toEqual([uuid]);
    expect(home.shown('Reading lamp', S.Lightbulb, C.Name)).toBe('Reading lamp');
    expect(home.shown('Reading lamp', S.AccessoryInformation, C.Name)).toBe('Reading lamp');
  });

  it('lets a lamp and its key be one light', async () => {
    await begin({}, [wallSwitch(), lamp({ fed: { dev: SWITCH, ep: 1 } })]);
    expect(home.names()).toEqual(['Bedroom lamp', 'Hall switch 2']);
    bridge.change(LAMP, { power: 'off' });
    bridge.set(SWITCH, 1, { Power: 0 });
    await until(() => home.shown('Bedroom lamp', S.Lightbulb, C.On) === false);
    expect(home.shown('Bedroom lamp', S.Lightbulb, C.Brightness)).toBe(50);
    await home.write('Bedroom lamp', S.Lightbulb, C.On, true);
    expect(bridge.commands).toEqual([{ dev: SWITCH, ep: 1, cmd: 'Power', v: [1] }]);
  });

  it('shows a device that two bridges know once', async () => {
    const second = await new FakeBridge({ id: 'C3D4', waits: true }, [{ ...lamp(), seen: 5 }, wallSwitch()]).start();
    bridge = await new FakeBridge({ waits: true }, [lamp()]).start();
    home.start({
      bridges: [
        { id: 'A1B2', host: bridge.host },
        { id: 'C3D4', host: second.host },
      ],
    });
    await until(() => home.names().length === 3);
    await home.write('Bedroom lamp', S.Lightbulb, C.On, false);
    expect([bridge.commands.length, second.commands.length]).toEqual([1, 0]);
    await second.stop();
  });
});

describe('adaptive lighting', () => {
  /** As the Home app switches it on: what it sends is long, its outcome short. */
  function adaptiveOf(name: string) {
    const [controller] = home.controllers.get(home.get(name).UUID) as hap.AdaptiveLightingController[];
    let active = true;
    controller.isAdaptiveLightingActive = () => active;
    controller.disableAdaptiveLighting = () => void (active = false);
    const write = (ct: number) =>
      home
        .characteristic(name, S.Lightbulb, C.ColorTemperature)
        .handleSetRequest(ct, undefined, { controller, omitEventUpdate: true } as never);
    return { write, active: () => active };
  }

  it('sets the white of a lamp that is on, and leaves one alone that is off', async () => {
    await begin({}, [lamp()]);
    await until(() => bridge.polls.length >= 2);
    const adaptive = adaptiveOf('Bedroom lamp');
    await adaptive.write(350);
    expect(bridge.commands.map((c) => c.cmd)).toEqual(['CT']);

    bridge.set(LAMP, 1, { Power: 0 });
    await until(() => home.shown('Bedroom lamp', S.Lightbulb, C.On) === false);
    await adaptive.write(400);
    expect(bridge.commands).toHaveLength(1);
    expect(home.shown('Bedroom lamp', S.Lightbulb, C.ColorTemperature)).toBe(400);

    bridge.set(LAMP, 1, { Power: 1, CT: 250 }); // lit at the wall, with its own white
    await until(() => bridge.commands.length === 2);
    expect(bridge.commands[1]).toMatchObject({ cmd: 'CT', v: [400] });
    await home.write('Bedroom lamp', S.Lightbulb, C.On, false);
    await home.write('Bedroom lamp', S.Lightbulb, C.On, true);
    expect(bridge.commands.slice(2).map((c) => c.cmd)).toEqual(['Power', 'Power', 'CT']);
    expect(adaptive.active()).toBe(true);
  });

  it('survives a rename', async () => {
    await begin({}, [lamp()]);
    bridge.change(LAMP, { name: 'Reading lamp' });
    await until(() => home.names()[0] === 'Reading lamp');
    expect(home.controllers.get(home.get('Reading lamp').UUID)).toHaveLength(1);
  });
});

describe('a presence sensor that counts only in the dark', () => {
  const settings = { accessories: [{ id: RADAR, dark: true as const }] };
  const sonoff = (values: Record<string, number>) => {
    const device = radar({ model: 'SNZB-06P' });
    return { ...device, eps: [{ ...device.eps[0], values }] };
  };
  const shown = () => home.shown('Study', S.OccupancySensor, C.OccupancyDetected);

  it('tells of somebody at night and not by day', async () => {
    await begin(settings, [sonoff({ Occupancy: 0, Illuminance: 0 })]);
    await until(() => shown() === 0);
    bridge.set(RADAR, 1, { Occupancy: 1 });
    await until(() => shown() === 1);
    expect(home.shape('Study')).toBe('OccupancySensor{OccupancyDetected}');
    bridge.set(RADAR, 1, { Illuminance: 255 });
    await until(() => shown() === 0);
    bridge.set(RADAR, 1, { Illuminance: 0 });
    await until(() => shown() === 1); // already there: nothing to wait for
  });

  it('waits for the light to follow somebody who comes in', async () => {
    await begin(settings, [sonoff({ Occupancy: 0, Illuminance: 0 })]);
    await until(() => shown() === 0);
    const seen: unknown[] = [];
    home.characteristic('Study', S.OccupancySensor, C.OccupancyDetected).on('change', ({ newValue }) => seen.push(newValue));
    bridge.set(RADAR, 1, { Occupancy: 1 });
    await until(() => bridge.polls.length >= 3);
    bridge.set(RADAR, 1, { Illuminance: 255 });
    await pause(1500);
    expect(seen).not.toContain(1);
  });

  it('says so at once after a start, and nothing without a word about the light', async () => {
    await begin(settings, [sonoff({ Occupancy: 1, Illuminance: 0 })]);
    await until(() => bridge.polls.length >= 2);
    expect(shown()).toBe(1);
    home.stop();
    await bridge.stop();
    home.end();
    home = new Home();
    await begin(settings, [sonoff({ Occupancy: 1 })]);
    await until(() => bridge.polls.length >= 2);
    expect(shown()).toBe('No Response');
  });
});

describe('the history for Eve', () => {
  const HISTORY = 'E863F007-079E-48FF-8F27-9C2605A29F52';
  const T0 = Date.UTC(2026, 0, 1);
  const history = (name: string) => home.get(name).services.find((s) => s.UUID === HISTORY)!;
  const one = (name: string, short: string) => history(name).characteristics.find((c) => c.UUID.startsWith(`E863F${short}`))!;
  const ask = (from: number) => {
    const request = Buffer.alloc(8);
    request.writeUInt32LE(from, 2);
    return one('Bathroom', '11C').handleSetRequest(request.toString('base64'));
  };
  const answer = async () => Buffer.from((await one('Bathroom', '117').handleGetRequest()) as string, 'base64').toString('hex');

  it('is kept over a restart and handed out', async () => {
    const again = await begin({ history: true });
    await until(() => bridge.polls.length >= 2);
    expect(home.names().filter((name) => history(name))).toEqual(['Bathroom']);
    home.minute(T0);
    home.minute(T0 + 60_000); // too early
    home.minute(T0 + 600_000);
    home.stop();
    const { UUID } = home.get('Bathroom');
    expect(historyStore(home.storage, UUID).read()?.entries).toEqual([
      [T0 / 1000],
      [T0 / 1000, 23.4, 61],
      [T0 / 1000 + 600, 23.4, 61],
    ]);

    again();
    expect(home.registered).toEqual([]);
    expect(home.get('Bathroom').services.filter((s) => s.UUID === HISTORY)).toHaveLength(1);
    expect(Buffer.from(one('Bathroom', '116').value as string, 'base64').readUInt16LE(19)).toBe(4);
    expect(await answer()).toBe('00');
    await ask(3);
    expect(await answer()).toBe('1003000000580200000724' + '09d4170000');
    expect(await answer()).toBe('00');
  });

  it('has a gap where a sensor said nothing, and goes with its accessory', async () => {
    await begin({ history: true }, [climate(), lamp()]);
    await until(() => bridge.polls.length >= 2);
    home.minute(T0);
    home.stop();
    const { UUID } = home.get('Bathroom');
    await bridge.stop();
    home.start({ bridges: [{ id: 'A1B2', host: bridge.host }], history: true });
    home.minute(T0 + 600_000);
    home.stop();
    expect(historyStore(home.storage, UUID).read()?.entries).toHaveLength(2);

    home.start({ bridges: [{ id: 'A1B2', host: bridge.host }] });
    expect(history('Bathroom')).toBeUndefined();
    expect(historyStore(home.storage, UUID).read()).toBeDefined();
    home.stop();
    home.start({ bridges: [{ id: 'A1B2', host: bridge.host }], accessories: [{ id: CLIMATE, hide: true }] });
    expect(home.unregistered).toEqual(['Bathroom']);
    expect(historyStore(home.storage, UUID).read()).toBeUndefined();
  });
});

describe('discretion', () => {
  it('writes no password anywhere', async () => {
    const again = await begin({}, everything(), { waits: true, password: 'hunter2' });
    home.stop();
    again();
    await until(() => home.lines.some((l) => l.includes('Connected')));
    home.stop();
    const { readFileSync } = await import('node:fs');
    expect(home.lines.join('\n') + readFileSync(snapshotPath(home.storage, 'A1B2'), 'utf8')).not.toContain('hunter2');
  });
});
