// One accessory over Matter: its endpoints, what they show, what they do.
//
// Homebridge never asks for a value, so everything is told when it changes.
// What is declared at the start is always the same, whatever the device says:
// Homebridge keeps the state it had only as long as the declaration does, and
// builds the accessory anew when its endpoints or commands differ.
import type { API, MatterAccessory } from 'homebridge';

import { Aim } from '../device/aim.js';
import { Dusk } from '../device/dusk.js';
import { Orders } from '../device/orders.js';
import { planLevels, type LevelWish } from '../device/plan.js';
import type { Source } from '../device/source.js';
import type { AccessoryContext } from '../hap/accessory.js';
import { matterParts } from '../model/matter.js';
import type { Reading, Ref, Thing } from '../model/things.js';
import { clamp, hueOf, hueSatOfXy, levelOf, PRESS } from '../model/values.js';

export type MatterApi = NonNullable<API['matter']>;
type DeviceType = MatterAccessory['deviceType'];
type Clusters = Record<string, Record<string, unknown>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each command has arguments of its own
type Handlers = Record<string, Record<string, (request: any) => Promise<void>>>;

/** An endpoint: the accessory itself, or a part of it. */
interface Face {
  type: DeviceType;
  /** What it is declared with. */
  clusters: Clusters;
  handlers?: Handlers;
  /** What it shows now, or undefined when nobody knows. */
  read: () => Clusters | undefined;
}

/** Matter's limit for the name, the model and the serial number, in bytes. */
const LABEL_BYTES = 32;
/** Homebridge is still at a command when its handler returns. */
const AFTER_MS = 500;
/** Wishes that come together are one: a scene sets several things of a lamp. */
const TOGETHER_MS = 10;
const LOW_BATTERY = 20;

const GESTURES = ['singlePress', 'doublePress', 'longPress'] as const;
const FAN_OFF = { fanMode: 0, percentSetting: 0, percentCurrent: 0 };
const FAN_ON = { fanMode: 3, percentSetting: 100, percentCurrent: 100 };
/** ColorControl's `colorMode`, which Zigbee numbers alike. */
const BY_HUE = 0;
const BY_WHITE = 2;

/** Cut to what Matter takes, never within a character. */
export function label(text: string, bytes = LABEL_BYTES): string {
  let cut = '';
  for (const character of text) {
    if (Buffer.byteLength(cut + character) > bytes) {
      break;
    }
    cut += character;
  }
  return cut.trim();
}

/** Lux as Matter counts it: 10000 · log10(lux) + 1, and 0 for less than it can tell. */
const illuminance = (lux: number) => (lux < 1 ? 0 : clamp(Math.round(10_000 * Math.log10(lux) + 1), 1, 0xfffe));

function shapeOf({ deviceType, clusters, handlers, parts = [] }: MatterThing['accessory']): string {
  const of = (one: { deviceType: DeviceType; clusters?: object; handlers?: object }) => [
    one.deviceType.name,
    Object.entries(one.clusters ?? {}).map(([name, attributes]) => [name, Object.keys(attributes)]),
    Object.entries(one.handlers ?? {}).map(([name, commands]) => [name, Object.keys(commands)]),
  ];
  return JSON.stringify([of({ deviceType, clusters, handlers }), parts.map((part) => [part.id, of(part)])]);
}

export class MatterThing {
  /** As it is registered. */
  readonly accessory: MatterAccessory<AccessoryContext>;
  /**
   * What must not change while Homebridge runs, or it is another accessory to a
   * home app. Taken at once, since Homebridge writes into what it is given.
   */
  readonly shape: string;
  private readonly orders: Orders;
  private readonly dusk: Dusk;
  private readonly faces = new Map<string | undefined, Face>();
  /** What Homebridge was told last, by part and cluster. */
  private readonly told = new Map<string, string>();
  private handling = 0;
  private running = false;
  private stopped = false;
  /** Who does what this one was registered for, once that has changed. */
  private successor: MatterThing | undefined;
  private wish: LevelWish | undefined;
  private granted: Promise<void> | undefined;
  /** Presses are played one after the other: a long one takes its time. */
  private readonly presses = new Map<number, Promise<void>>();

  constructor(
    private readonly matter: MatterApi,
    uuid: string,
    readonly thing: Thing,
    readonly bridge: string,
    readonly source: Source,
    version: string,
    private readonly debug: (what: string) => void,
  ) {
    const refresh = () => this.refresh();
    this.orders = new Orders(source, refresh);
    this.dusk = new Dusk(this.orders, refresh);

    const parts = matterParts(thing);
    if (parts.length) {
      this.faces.set(undefined, { type: matter.deviceTypes.BridgedNode, clusters: {}, read: () => ({}) });
      for (const { id, reading, button } of parts) {
        this.faces.set(id, reading ? this.reading(reading) : this.button(button!));
      }
    } else {
      this.faces.set(undefined, this.face());
    }

    const device = source.device(thing.device);
    const own = this.faces.get(undefined)!;
    const battery: Clusters = thing.battery ? { powerSource: this.battery(undefined) } : {};
    this.accessory = {
      UUID: uuid,
      displayName: label(thing.name) || thing.id,
      deviceType: own.type,
      serialNumber: label(thing.id),
      manufacturer: label(device?.manuf || 'NamiBridge32'),
      model: label(device?.model || thing.type),
      firmwareRevision: version,
      context: { thing, bridge },
      clusters: { ...own.clusters, ...battery },
      ...(own.handlers ? { handlers: this.commands(own.handlers, undefined) } : {}),
      ...(parts.length
        ? {
            parts: parts.map(({ id, name }) => {
              const { type, clusters, handlers } = this.faces.get(id)!;
              return {
                id,
                displayName: label(name),
                deviceType: type,
                clusters,
                ...(handlers ? { handlers: this.commands(handlers, id) } : {}),
              };
            }),
          }
        : {}),
    };
    this.shape = shapeOf(this.accessory);
  }

  /** Once it is registered. Waits for the bridge, or every start would show No Response for a moment. */
  start(): void {
    void this.source.settled().then(() => {
      this.running = !this.stopped;
      this.refresh();
    });
  }

  /** Tells Homebridge what is known now, as far as it is news. */
  refresh(): void {
    this.orders.settle();
    if (!this.running || this.handling > 0) {
      return; // a command that is being carried out ends with a refresh
    }
    const all = [...this.faces].map(([part, face]) => ({ part, state: face.read() }));
    const known = all.every(({ state }) => state !== undefined);
    for (const { part, state } of all) {
      for (const [cluster, attributes] of Object.entries((known && state) || {})) {
        this.tell(cluster, attributes, part);
      }
    }
    if (this.thing.battery) {
      const dev = this.thing.battery;
      this.tell('powerSource', this.battery(this.source.reachable(dev) ? this.source.battery(dev) : undefined));
    }
    // Matter has no word for an alarm or a switch nobody knows of. Not to be
    // reached at all is the nearest to HomeKit's No Response.
    this.tell('bridgedDeviceBasicInformation', { reachable: known });
  }

  press({ ep }: Ref, press: string): void {
    const gesture = GESTURES[PRESS[press]];
    const part = this.faces.has(`button-${ep}`) ? `button-${ep}` : undefined;
    if (!gesture || !this.running) {
      return;
    }
    const before = this.presses.get(ep) ?? Promise.resolve();
    const played = before.then(() => this.matter.switch.emitGesture(this.accessory.UUID, gesture, part ? { partId: part } : undefined));
    this.presses.set(
      ep,
      played.catch((error: unknown) => this.debug(`Matter: a press of "${this.thing.name}" got lost: ${error}`)),
    );
  }

  /** Homebridge goes on calling the one it was given at first. */
  replacedBy(successor: MatterThing): void {
    this.successor = successor;
    this.stop();
  }

  stop(): void {
    this.stopped = true;
    this.running = false;
    this.orders.stop();
  }

  // ---- To and from Homebridge ----------------------------------------------------

  private tell(cluster: string, attributes: Record<string, unknown>, part?: string): void {
    const key = `${part ?? ''}/${cluster}`;
    const text = JSON.stringify(attributes);
    if (this.told.get(key) === text) {
      return;
    }
    this.told.set(key, text);
    this.matter.updateAccessoryState(this.accessory.UUID, cluster, attributes, part).catch((error: unknown) => {
      this.told.delete(key);
      this.debug(`Matter: ${cluster} of "${this.thing.name}" could not be updated: ${error}`);
    });
  }

  private commands(handlers: Handlers, part: string | undefined): Handlers {
    return Object.fromEntries(
      Object.entries(handlers).map(([cluster, commands]) => [
        cluster,
        Object.fromEntries(
          Object.keys(commands).map((name) => [name, (request: unknown) => this.command(part, cluster, name, request)]),
        ),
      ]),
    );
  }

  private command(part: string | undefined, cluster: string, name: string, request: unknown): Promise<void> {
    return this.successor
      ? this.successor.command(part, cluster, name, request)
      : this.handle(async () => this.faces.get(part)?.handlers?.[cluster]?.[name]?.(request));
  }

  /** A command that throws has failed, and the home app is told so. */
  private async handle(command: () => Promise<void>): Promise<void> {
    this.handling++;
    try {
      await command();
    } catch {
      throw new Error(`"${this.thing.name}" doesn't answer.`);
    } finally {
      this.handling--;
      // Matter now has what was asked for, whatever it was told before
      this.told.clear();
      if (!this.stopped) {
        this.orders.later(AFTER_MS, () => this.refresh());
      }
    }
  }

  // ---- Kinds -----------------------------------------------------------------------

  private face(): Face {
    const { thing } = this;
    const types = this.matter.deviceTypes;
    switch (thing.type) {
      case 'light':
        return this.light();
      case 'fan':
        return {
          type: types.Fan,
          clusters: { fanControl: { ...FAN_OFF, fanModeSequence: 5 } }, // off and high, nothing between
          handlers: {
            fanControl: {
              fanModeChange: ({ fanMode }: { fanMode: number }) => this.setPower(fanMode !== 0),
              percentSettingChange: async ({ percentSetting }: { percentSetting: number | null }) => {
                if (percentSetting !== null) {
                  await this.setPower(percentSetting > 0);
                }
              },
            },
          },
          read: () => this.whenOn((on) => ({ fanControl: on ? FAN_ON : FAN_OFF })),
        };
      case 'curtain':
        return this.curtain();
      case 'buttons':
        return this.button(thing.buttons![0]);
      case 'sensor':
        return this.reading(thing.readings![0]);
      default:
        // Matter's own switch is a remote; what switches something is an outlet
        return this.onOff(types.OnOffOutlet);
    }
  }

  private isOn(): boolean | undefined {
    const power = this.orders.value(this.thing.power, 'Power');
    return power === undefined ? undefined : power !== 0;
  }

  private whenOn(say: (on: boolean) => Clusters): Clusters | undefined {
    const on = this.isOn();
    return on === undefined ? undefined : say(on);
  }

  private async setPower(on: boolean): Promise<void> {
    if (this.isOn() !== on) {
      await this.orders.carryOut([{ ref: this.thing.power!, cmd: 'Power', v: [on ? 1 : 0], expect: { Power: on ? 1 : 0 } }]);
    }
  }

  private onOff(type: DeviceType): Face {
    return {
      type,
      clusters: { onOff: { onOff: false } },
      handlers: { onOff: { on: () => this.want({ on: true }), off: () => this.want({ on: false }) } },
      read: () => this.whenOn((on) => ({ onOff: { onOff: on } })),
    };
  }

  private light(): Face {
    const { dimmer, white, colour } = this.thing;
    const types = this.matter.deviceTypes;
    const plain = this.onOff(colour ? types.ExtendedColorLight : white ? types.ColorTemperatureLight : dimmer ? types.DimmableLight : types.OnOffLight);
    if (!dimmer) {
      return plain;
    }
    const setLevel = ({ level }: { level: number }) => this.want({ level });
    return {
      type: plain.type,
      clusters: {
        ...plain.clusters,
        levelControl: { currentLevel: 254, minLevel: 1, maxLevel: 254 },
        ...(white || colour
          ? {
              colorControl: {
                colorMode: colour ? BY_HUE : BY_WHITE,
                ...(colour ? { currentHue: 0, currentSaturation: 0, currentX: 0x616b, currentY: 0x607d } : {}),
                ...(white
                  ? {
                      colorTemperatureMireds: white.min,
                      colorTempPhysicalMinMireds: white.min,
                      colorTempPhysicalMaxMireds: white.max,
                      coupleColorTempToLevelMinMireds: white.min,
                    }
                  : {}),
              },
            }
          : {}),
      },
      handlers: {
        ...plain.handlers,
        levelControl: { moveToLevel: setLevel, moveToLevelWithOnOff: setLevel },
        ...(white || colour ? { colorControl: { ...(colour ? this.colours() : {}), ...(white ? this.whites() : {}) } } : {}),
      },
      read: () =>
        this.whenOn((on) => {
          const level = this.orders.value(dimmer, 'Dimmer');
          const shade = this.shade();
          return {
            onOff: { onOff: on },
            ...(level ? { levelControl: { currentLevel: clamp(level, 1, 254) } } : {}),
            ...(shade ? { colorControl: shade } : {}),
          };
        }),
    };
  }

  private whites(): Handlers[string] {
    return {
      moveToColorTemperatureLogic: ({ colorTemperatureMireds: ct }: { colorTemperatureMireds: number }) => this.want({ ct }),
    };
  }

  private colours(): Handlers[string] {
    const { colour } = this.thing;
    const now = (attr: 'Hue' | 'Sat') => this.orders.value(colour, attr) ?? 0;
    return {
      moveToHueAndSaturationLogic: ({ hue, saturation: sat }: { hue: number; saturation: number }) => this.want({ hue, sat }),
      moveToHueLogic: ({ targetHue, isEnhancedHue }: { targetHue: number; isEnhancedHue?: boolean }) =>
        this.want({ hue: isEnhancedHue ? Math.round((targetHue * 254) / 0xffff) : targetHue, sat: this.wish?.sat ?? now('Sat') }),
      moveToSaturationLogic: ({ targetSaturation: sat }: { targetSaturation: number }) =>
        this.want({ hue: this.wish?.hue ?? now('Hue'), sat }),
      moveToColorLogic: async ({ targetX, targetY }: { targetX: number; targetY: number }) => {
        const [degrees, percent] = hueSatOfXy(targetX, targetY) ?? [];
        if (degrees !== undefined && percent !== undefined) {
          await this.want({ hue: hueOf(degrees), sat: levelOf(percent) });
        }
      },
    };
  }

  /** Its white or its colour, whichever it shows; undefined as long as nobody knows. */
  private shade(): Record<string, unknown> | undefined {
    const { white, colour } = this.thing;
    const ct = this.orders.value(white, 'CT');
    const mode = colour ? this.orders.value(colour, 'ColorMode') : BY_WHITE;
    if (white && ct && (mode === BY_WHITE || mode === undefined)) {
      return { colorMode: BY_WHITE, colorTemperatureMireds: clamp(Math.round(ct), white.min, white.max) };
    }
    const hue = this.orders.value(colour, 'Hue');
    const sat = this.orders.value(colour, 'Sat');
    if (hue !== undefined && sat !== undefined) {
      return { colorMode: BY_HUE, currentHue: clamp(hue, 0, 254), currentSaturation: clamp(sat, 0, 254) };
    }
    const [degrees, percent] = hueSatOfXy(this.orders.value(colour, 'X') ?? 0, this.orders.value(colour, 'Y') ?? 0) ?? [];
    return degrees === undefined || percent === undefined
      ? undefined
      : { colorMode: BY_HUE, currentHue: hueOf(degrees), currentSaturation: levelOf(percent) };
  }

  /** Gathers what is wished for within a moment, and does it in one go. */
  private want(wish: LevelWish): Promise<void> {
    if (this.wish && this.granted) {
      Object.assign(this.wish, wish);
      return this.granted;
    }
    this.wish = { ...wish };
    this.granted = new Promise<void>((resolve) => setTimeout(resolve, TOGETHER_MS)).then(() => {
      const all = this.wish!;
      this.wish = undefined;
      this.granted = undefined;
      return this.orders.carryOut(planLevels(this.thing, all, this.isOn()));
    });
    return this.granted;
  }

  private curtain(): Face {
    const aim = new Aim(this.thing.cover!, this.orders, () => this.refresh());
    // Both count how far it is closed, Matter in hundredths of a percent
    const closed = (open: number) => (100 - open) * 100;
    return {
      type: this.matter.deviceTypes.WindowCovering,
      clusters: {
        windowCovering: {
          targetPositionLiftPercent100ths: 0,
          currentPositionLiftPercent100ths: 0,
          operationalStatus: { global: 0, lift: 0, tilt: 0 },
        },
      },
      handlers: {
        windowCovering: {
          goToLiftPercentage: ({ liftPercent100thsValue }: { liftPercent100thsValue: number }) =>
            aim.go(clamp(Math.round(100 - liftPercent100thsValue / 100), 0, 100)),
          stopMotion: () => aim.stop(),
        },
      },
      read: () => {
        const [position, target] = [aim.position(), aim.target()];
        if (position === undefined || target === undefined) {
          return undefined;
        }
        const moves = target > position ? 1 : target < position ? 2 : 0;
        return {
          windowCovering: {
            targetPositionLiftPercent100ths: closed(target),
            currentPositionLiftPercent100ths: closed(position),
            operationalStatus: { global: moves, lift: moves, tilt: 0 },
          },
        };
      },
    };
  }

  private button(ref: Ref): Face {
    return {
      type: this.matter.deviceTypes.GenericSwitch,
      clusters: { switch: { numberOfPositions: 2, currentPosition: 0, multiPressMax: 2 } },
      // It has nothing to say between two presses, and a press proves it is there
      read: () => (this.source.device(ref.dev) ? {} : undefined),
    };
  }

  private battery(level: number | undefined): Record<string, unknown> {
    return {
      status: 1, // in use
      order: 0,
      description: 'Battery',
      batPresent: true,
      batReplaceability: 0, // nobody says
      batPercentRemaining: level === undefined ? null : clamp(Math.round(level * 2), 0, 200),
      batChargeLevel: level !== undefined && level < LOW_BATTERY ? 1 : 0,
    };
  }

  private reading(reading: Reading): Face {
    const types = this.matter.deviceTypes;
    const value = () => this.dusk.read(reading);

    /** A number, for which Matter can say that it isn't known. */
    const number = (type: DeviceType, cluster: string, convert: (value: number) => number): Face => ({
      type,
      clusters: { [cluster]: { measuredValue: null } },
      read: () => {
        const now = value();
        return this.source.reachable(reading.dev)
          ? { [cluster]: { measuredValue: now === undefined ? null : convert(now) } }
          : undefined;
      },
    });
    const state = (type: DeviceType, clusters: Clusters, say: (value: boolean) => Clusters): Face => ({
      type,
      clusters,
      read: () => {
        const now = value();
        return now === undefined ? undefined : say(now !== 0);
      },
    });
    const alarm = (attribute: 'smokeState' | 'coState', expressed: number): Face =>
      state(
        types.SmokeSensor,
        {
          smokeCoAlarm: {
            expressedState: 0,
            [attribute]: 0,
            batteryAlert: 0,
            testInProgress: false,
            hardwareFaultAlert: false,
            endOfServiceAlert: 0,
          },
        },
        (on) => ({ smokeCoAlarm: { [attribute]: on ? 2 : 0, expressedState: on ? expressed : 0 } }),
      );

    switch (reading.kind) {
      case 'temperature':
        return number(types.TemperatureSensor, 'temperatureMeasurement', (v) => clamp(Math.round(v * 100), -27_315, 32_767));
      case 'humidity':
        return number(types.HumiditySensor, 'relativeHumidityMeasurement', (v) => clamp(Math.round(v * 100), 0, 10_000));
      case 'light':
        return number(types.LightSensor, 'illuminanceMeasurement', illuminance);
      case 'motion':
      case 'occupancy':
        return state(types.MotionSensor, { occupancySensing: { occupancy: { occupied: false } } }, (occupied) => ({
          occupancySensing: { occupancy: { occupied } },
        }));
      case 'contact': // 1 is open for Zigbee; for Matter `true` is contact, so closed
        return state(types.ContactSensor, { booleanState: { stateValue: true } }, (open) => ({ booleanState: { stateValue: !open } }));
      case 'leak': // and here `true` is water
        return state(types.LeakSensor, { booleanState: { stateValue: false } }, (wet) => ({ booleanState: { stateValue: wet } }));
      case 'smoke':
        return alarm('smokeState', 1);
      case 'co':
        return alarm('coState', 2);
      case 'co2':
        throw new Error('Matter has no carbon dioxide sensor.');
    }
  }
}
