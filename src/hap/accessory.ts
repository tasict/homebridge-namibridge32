// One accessory in HomeKit: its services, what they show, what they do.
import type {
  AdaptiveLightingController,
  API,
  Characteristic,
  CharacteristicValue,
  HAP,
  PlatformAccessory,
  Service,
  WithUUID,
} from 'homebridge';

import type { Reading, Ref, Thing } from '../model/things.js';
import { clamp, degreesOf, hueSatOfXy, openOf, percentOf, PRESS } from '../model/values.js';
import type { WireDevice } from '../model/wire.js';
import type { ClimateHistory } from './history.js';
import { planLight, type LightWish, type Step } from './plan.js';
import { WhiteWatch } from './white.js';

/** What an accessory needs of the bridge its device is on. */
export interface Source {
  /** Resolves with the bridge's first answer, or when it takes too long. */
  settled(): Promise<void>;
  reachable(dev: string): boolean;
  value(ref: Ref, attr: string): number | undefined;
  battery(dev: string): number | undefined;
  device(dev: string): WireDevice | undefined;
  send(ref: Ref, cmd: string, v: number[]): Promise<void>;
}

export interface AccessoryContext {
  /** Enough to build it again without a bridge or a settings file. */
  thing: Thing;
  bridge: string;
}

type ServiceType = WithUUID<typeof Service>;
type CharacteristicType = WithUUID<new () => Characteristic>;

/** So long what was asked for is shown, until the device has said it did it. */
const ASKED_MS = 6000;
const CURTAIN_MS = 90_000;
/** Wishes that come together are one: a scene sets several things of a lamp. */
const TOGETHER_MS = 10;
const LOW_BATTERY = 20;
const CO2_HIGH = 1000;
/**
 * A sensor tells of somebody and of the light in two messages, in no known
 * order. So long the light has time to follow, or a room in daylight would
 * count as dark for a moment, by what the light was the night before.
 */
const LIGHT_FOLLOWS_MS = 1200;

interface Shown {
  service: Service;
  type: CharacteristicType;
  read: () => CharacteristicValue | undefined;
}

export class ThingAccessory {
  private readonly hap: HAP;
  private readonly shown: Shown[] = [];
  private readonly buttons = new Map<number, Service>();
  private readonly wanted = new Set<Service>();
  /** What was asked for and hasn't been confirmed, by `dev/ep/attr`. */
  private readonly asked = new Map<string, { value: number; until: number }>();
  private wish: LightWish | undefined;
  private granted: Promise<void> | undefined;
  private adaptive: AdaptiveLightingController | undefined;
  /** The white HomeKit asked for last. */
  private lastWhite: number | undefined;
  private readonly whiteWatch = new WhiteWatch();
  /** What sensors that count only in the dark said last, and until when the light may still follow. */
  private readonly presence = new Map<string, { value: number | undefined; until: number }>();
  private curtainAim: { value: number; until: number } | undefined;
  private timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly api: API,
    readonly accessory: PlatformAccessory<AccessoryContext>,
    readonly thing: Thing,
    private readonly source: Source,
    version: string,
    /** What this accessory was until now: it hands its controller on. */
    before?: ThingAccessory,
    /** Given where the thing has one. */
    private readonly history?: ClimateHistory,
  ) {
    this.adaptive = before?.adaptive;
    this.lastWhite = before?.lastWhite;
    this.hap = api.hap;
    const { Service: S } = this.hap;
    this.describe(version);

    switch (thing.type) {
      case 'light':
        this.light(this.service(S.Lightbulb));
        break;
      case 'switch':
        this.onOff(this.service(S.Switch));
        break;
      case 'outlet':
        this.outlet(this.service(S.Outlet));
        break;
      case 'fan':
        this.fan(this.service(S.Fanv2));
        break;
      case 'curtain':
        this.curtain(this.service(S.WindowCovering));
        break;
      case 'buttons':
        this.remote(thing.buttons ?? []);
        break;
      case 'sensor':
        for (const reading of thing.readings ?? []) {
          this.reading(reading);
        }
        break;
    }
    if (thing.battery) {
      this.batteryService(thing.battery);
    }
    if (history) {
      this.wanted.add(history.attach(this.hap, accessory, thing.name));
    }
    if (this.adaptive && !(thing.type === 'light' && thing.white && thing.dimmer)) {
      accessory.removeController(this.adaptive);
      this.adaptive = undefined;
    }
    this.removeOthers();
    this.refresh();
  }

  /** Shows what is known now. Cheap: HomeKit hears of differences only. */
  refresh(): void {
    this.settleAsked();
    for (const { service, type, read } of this.shown) {
      const value = read();
      if (value === undefined) {
        service.updateCharacteristic(type, this.noResponse());
      } else {
        service.updateCharacteristic(type, value);
      }
    }
    this.minding();
  }

  press(ref: Ref, press: string): void {
    const service = this.buttons.get(ref.ep);
    const kind = PRESS[press];
    if (service && kind !== undefined) {
      service.getCharacteristic(this.hap.Characteristic.ProgrammableSwitchEvent).sendEventNotification(kind);
    }
  }

  /** Called every minute, for the history. */
  record(now?: number): void {
    const read = (kind: Reading['kind']) => {
      const reading = this.thing.readings?.find((r) => r.kind === kind);
      return reading && this.value(reading, reading.attr);
    };
    this.history?.tick({ temperature: read('temperature'), humidity: read('humidity') }, now);
  }

  stop(): void {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  }

  // ---- Building ------------------------------------------------------------

  private describe(version: string): void {
    const { Characteristic: C, Service: S } = this.hap;
    const device = this.source.device(this.thing.device);
    this.accessory
      .getService(S.AccessoryInformation)
      ?.setCharacteristic(C.Name, this.thing.name)
      .setCharacteristic(C.Manufacturer, device?.manuf || 'NamiBridge32')
      .setCharacteristic(C.Model, device?.model || this.thing.type)
      .setCharacteristic(C.SerialNumber, this.thing.id)
      .setCharacteristic(C.FirmwareRevision, version);
  }

  /** The service there is, or a new one. Never replaced: its ids are what automations hang on. */
  private service(type: ServiceType, subtype?: string, name = this.thing.name): Service {
    const found = subtype
      ? this.accessory.getServiceById(type, subtype)
      : this.accessory.services.find((s) => s.UUID === type.UUID && !s.subtype);
    const service = found ?? this.accessory.addService(new type(name, subtype as string));
    service.updateCharacteristic(this.hap.Characteristic.Name, name);
    this.wanted.add(service);
    return service;
  }

  private removeOthers(): void {
    const { AccessoryInformation, ProtocolInformation } = this.hap.Service;
    for (const service of [...this.accessory.services]) {
      if (!this.wanted.has(service) && ![AccessoryInformation.UUID, ProtocolInformation.UUID].includes(service.UUID)) {
        this.accessory.removeService(service);
      }
    }
  }

  private without(service: Service, ...types: CharacteristicType[]): void {
    for (const type of types) {
      const found = service.characteristics.find((c) => c.UUID === type.UUID);
      if (found) {
        service.removeCharacteristic(found);
      }
    }
  }

  private show(service: Service, type: CharacteristicType, read: Shown['read']): Characteristic {
    this.shown.push({ service, type, read });
    return service.getCharacteristic(type).onGet(async () => {
      await this.source.settled();
      const value = read();
      if (value === undefined) {
        throw this.noResponse();
      }
      return value;
    });
  }

  private noResponse(): InstanceType<HAP['HapStatusError']> {
    return new this.hap.HapStatusError(this.hap.HAPStatus.SERVICE_COMMUNICATION_FAILURE);
  }

  // ---- What it says and what was asked of it ---------------------------------

  private value(ref: Ref | undefined, attr: string): number | undefined {
    if (!ref || !this.source.reachable(ref.dev)) {
      return undefined;
    }
    return this.asked.get(`${ref.dev}/${ref.ep}/${attr}`)?.value ?? this.source.value(ref, attr);
  }

  private settleAsked(): void {
    const now = Date.now();
    for (const [key, { value, until }] of this.asked) {
      const [dev, ep, attr] = key.split('/');
      const said = this.source.value({ dev, ep: Number(ep) }, attr);
      if (now >= until || (said !== undefined && Math.abs(said - value) <= 1)) {
        this.asked.delete(key);
      }
    }
  }

  private later(ms: number, what: () => void): void {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      what();
    }, ms);
    this.timers.add(timer);
  }

  private async carryOut(steps: Step[]): Promise<void> {
    const until = Date.now() + ASKED_MS;
    for (const { ref, expect } of steps) {
      for (const [attr, value] of Object.entries(expect)) {
        this.asked.set(`${ref.dev}/${ref.ep}/${attr}`, { value, until });
      }
    }
    try {
      for (const { ref, cmd, v } of steps) {
        if (!this.source.reachable(ref.dev)) {
          throw new Error('not there');
        }
        await this.source.send(ref, cmd, v);
      }
      this.later(ASKED_MS + 50, () => this.refresh());
    } catch {
      for (const { ref, expect } of steps) {
        Object.keys(expect).forEach((attr) => this.asked.delete(`${ref.dev}/${ref.ep}/${attr}`));
      }
      // HomeKit shows what it asked for; tell it once it has heard the error
      this.later(100, () => this.refresh());
      throw this.noResponse();
    }
  }

  // ---- Kinds -----------------------------------------------------------------

  private isOn(): boolean | undefined {
    const power = this.value(this.thing.power, 'Power');
    return power === undefined ? undefined : power !== 0;
  }

  private onOff(service: Service): void {
    this.show(service, this.hap.Characteristic.On, () => this.isOn()).onSet((value) => this.setPower(!!value));
  }

  private setPower(on: boolean): Promise<void> {
    const ref = this.thing.power!;
    return this.carryOut([{ ref, cmd: 'Power', v: [on ? 1 : 0], expect: { Power: on ? 1 : 0 } }]);
  }

  private outlet(service: Service): void {
    this.onOff(service);
    this.show(service, this.hap.Characteristic.OutletInUse, () => {
      const on = this.isOn();
      const watts = this.value(this.thing.power, 'ActivePower');
      return on && watts !== undefined ? watts > 0 : on;
    });
  }

  private fan(service: Service): void {
    const { Active } = this.hap.Characteristic;
    this.show(service, Active, () => {
      const on = this.isOn();
      return on === undefined ? undefined : Number(on);
    }).onSet((value) => this.setPower(value === Active.ACTIVE));
  }

  private light(service: Service): void {
    const { Characteristic: C, AdaptiveLightingController: Adaptive } = this.hap;
    const { dimmer, white, colour } = this.thing;
    this.show(service, C.On, () => this.isOn()).onSet((value) => this.want({ on: !!value }));

    // What isn't known of a lamp that is there, such as the brightness of one
    // that hasn't been on yet, keeps what HomeKit had: only "on" says whether
    // it answers.
    const kept = (type: CharacteristicType, value: number | undefined): CharacteristicValue | undefined =>
      value ?? (this.isOn() === undefined ? undefined : (service.getCharacteristic(type).value ?? undefined));

    if (dimmer) {
      this.show(service, C.Brightness, () => {
        const level = this.value(dimmer, 'Dimmer');
        return kept(C.Brightness, level === undefined ? undefined : percentOf(level));
      }).onSet((value) => this.want({ brightness: value as number }));
    } else {
      this.without(service, C.Brightness);
    }

    if (white) {
      const characteristic = service.getCharacteristic(C.ColorTemperature);
      const inRange = (ct: number) => clamp(ct, white.min, white.max);
      // The value first: one outside the new limits would be complained about
      characteristic.updateValue(inRange(Number(characteristic.value) || white.min));
      characteristic.setProps({ minValue: white.min, maxValue: white.max });
      this.show(service, C.ColorTemperature, () => {
        const ct = this.white();
        return kept(C.ColorTemperature, ct ? inRange(ct) : undefined);
      }).onSet((value, context) => {
        const adaptive = (context as { controller?: unknown } | undefined)?.controller instanceof Adaptive;
        return this.want({ ct: value as number, adaptive });
      });
    } else {
      this.without(service, C.ColorTemperature);
    }

    if (colour) {
      this.show(service, C.Hue, () => kept(C.Hue, this.hueSat()?.[0])).onSet((v) => this.want({ hue: v as number }));
      this.show(service, C.Saturation, () => kept(C.Saturation, this.hueSat()?.[1])).onSet((v) =>
        this.want({ sat: v as number }),
      );
    } else {
      this.without(service, C.Hue, C.Saturation);
    }

    if (white && dimmer && !this.adaptive) {
      this.adaptive = new Adaptive(service, { controllerMode: this.hap.AdaptiveLightingControllerMode.AUTOMATIC });
      this.accessory.configureController(this.adaptive);
    }
  }

  /**
   * The lamp's white. While adaptive lighting is on, the one it asked for:
   * the lamp's own is a little off, or an old one as long as it is dark, and
   * each difference would be news to every phone in the house.
   */
  private white(): number | undefined {
    const { white, colour } = this.thing;
    const mode = this.value(colour, 'ColorMode');
    return this.adaptive?.isAdaptiveLightingActive() && this.lastWhite !== undefined && mode !== 0 && mode !== 1
      ? this.lastWhite
      : this.value(white, 'CT');
  }

  private hueSat(): [number, number] | undefined {
    const { colour } = this.thing;
    const ct = this.white();
    if (this.value(colour, 'ColorMode') === 2 && ct) {
      const { hue, saturation } = this.hap.ColorUtils.colorTemperatureToHueAndSaturation(ct);
      return [hue, saturation];
    }
    const hue = this.value(colour, 'Hue');
    const sat = this.value(colour, 'Sat');
    if (hue !== undefined && sat !== undefined) {
      return [degreesOf(hue), percentOf(sat)];
    }
    return hueSatOfXy(this.value(colour, 'X') ?? 0, this.value(colour, 'Y') ?? 0);
  }

  /** Gathers what is wished for within a moment, and does it in one go. */
  private want(wish: LightWish): Promise<void> {
    const person = !wish.adaptive;
    if (this.wish && this.granted) {
      const adaptive = this.wish.adaptive && !person;
      Object.assign(this.wish, wish, { adaptive });
      return this.granted;
    }
    this.wish = { ...wish };
    this.granted = new Promise<void>((resolve) => setTimeout(resolve, TOGETHER_MS)).then(() => {
      const all = this.wish!;
      this.wish = undefined;
      this.granted = undefined;
      const lit = this.isOn();
      if (all.on && !lit && all.ct === undefined && all.hue === undefined && this.adaptive?.isAdaptiveLightingActive()) {
        all.ct = this.lastWhite; // what adaptive lighting asked for while it was dark
      }
      if (all.ct !== undefined) {
        this.lastWhite = all.ct;
        this.whiteWatch.told();
      }
      const service = this.accessory.getService(this.hap.Service.Lightbulb);
      const { Hue, Saturation } = this.hap.Characteristic;
      const before = (type: CharacteristicType) =>
        this.thing.colour ? Number(service?.getCharacteristic(type).value ?? 0) : 0;
      return this.carryOut(planLight(this.thing, all, { on: lit, hue: before(Hue), sat: before(Saturation) }));
    });
    return this.granted;
  }

  /** Keeps adaptive lighting and what people do at the lamp from fighting. */
  private minding(): void {
    const { white, colour } = this.thing;
    if (!white || !this.adaptive) {
      return;
    }
    const { lit, chosen } = this.whiteWatch.take({
      on: this.isOn(),
      ct: this.source.value(white, 'CT'),
      mode: colour && this.source.value(colour, 'ColorMode'),
    });
    if (!this.adaptive.isAdaptiveLightingActive()) {
      return;
    }
    if (chosen) {
      this.adaptive.disableAdaptiveLighting();
    } else if (lit && this.lastWhite !== undefined && !this.wish) {
      // Lit at the wall: it gets the white of the hour now, not in a minute
      this.want({ ct: this.lastWhite, adaptive: true }).catch(() => undefined);
    }
  }

  private curtain(service: Service): void {
    const { CurrentPosition, TargetPosition, PositionState } = this.hap.Characteristic;
    const cover = this.thing.cover!;
    const current = () => {
      const closed = this.value(cover, 'CurrentPositionLiftPercentage');
      return closed === undefined ? undefined : openOf(closed);
    };
    const aim = () => {
      const position = current();
      if (this.curtainAim && (Date.now() > this.curtainAim.until || this.curtainAim.value === position)) {
        this.curtainAim = undefined;
      }
      return this.curtainAim?.value ?? position;
    };
    this.show(service, CurrentPosition, current);
    this.show(service, TargetPosition, aim).onSet(async (value) => {
      const open = value as number;
      const step: Step =
        open >= 100
          ? { ref: cover, cmd: 'ShutterOpen', v: [], expect: {} }
          : open <= 0
            ? { ref: cover, cmd: 'ShutterClose', v: [], expect: {} }
            : { ref: cover, cmd: 'ShutterLift', v: [100 - open], expect: {} };
      await this.carryOut([step]);
      this.curtainAim = { value: open, until: Date.now() + CURTAIN_MS };
      this.later(CURTAIN_MS + 50, () => this.refresh());
      this.refresh();
    });
    this.show(service, PositionState, () => {
      const [position, target] = [current(), aim()];
      if (position === undefined || target === undefined) {
        return undefined;
      }
      return target > position
        ? PositionState.INCREASING
        : target < position
          ? PositionState.DECREASING
          : PositionState.STOPPED;
    });
  }

  private remote(buttons: Ref[]): void {
    const { Characteristic: C, Service: S } = this.hap;
    const add = (ref: Ref, service: Service) => {
      service.getCharacteristic(C.ProgrammableSwitchEvent).setProps({ validValues: [0, 1, 2] });
      this.buttons.set(ref.ep, service);
    };
    if (buttons.length === 1) {
      add(buttons[0], this.service(S.StatelessProgrammableSwitch));
      return;
    }
    const label = this.service(S.ServiceLabel);
    label.setCharacteristic(C.ServiceLabelNamespace, C.ServiceLabelNamespace.ARABIC_NUMERALS);
    buttons.forEach((ref, index) => {
      const service = this.service(S.StatelessProgrammableSwitch, String(ref.ep), `${this.thing.name} ${index + 1}`);
      service.setCharacteristic(C.ServiceLabelIndex, index + 1);
      add(ref, service);
    });
  }

  private reading(reading: Reading): void {
    const { Characteristic: C, Service: S } = this.hap;
    const { subtype } = reading;
    const name = reading.name && this.thing.readings!.length > 1 ? `${this.thing.name} ${reading.name}` : this.thing.name;
    const as = (service: ServiceType, type: CharacteristicType, convert: (value: number) => CharacteristicValue) => {
      const made = this.service(service, subtype, name);
      const shown = this.show(made, type, () => {
        const value = this.inTheDark(reading, this.value(reading, reading.attr));
        return value === undefined ? undefined : convert(value);
      });
      if (this.thing.battery) {
        this.show(made, C.StatusLowBattery, () => this.low(this.thing.battery!));
      } else {
        this.without(made, C.StatusLowBattery);
      }
      return { made, shown };
    };
    const flag = (value: number) => (value ? 1 : 0);

    switch (reading.kind) {
      case 'temperature':
        as(S.TemperatureSensor, C.CurrentTemperature, (v) => clamp(v, -100, 100)).shown.setProps({
          minValue: -100,
          maxValue: 100,
        });
        break;
      case 'humidity':
        as(S.HumiditySensor, C.CurrentRelativeHumidity, (v) => clamp(v, 0, 100));
        break;
      case 'contact': // 1 is open, for Zigbee and for HomeKit
        as(S.ContactSensor, C.ContactSensorState, flag);
        break;
      case 'motion':
        as(S.MotionSensor, C.MotionDetected, (v) => v !== 0);
        break;
      case 'occupancy':
        as(S.OccupancySensor, C.OccupancyDetected, flag);
        break;
      case 'leak':
        as(S.LeakSensor, C.LeakDetected, flag);
        break;
      case 'smoke':
        as(S.SmokeSensor, C.SmokeDetected, flag);
        break;
      case 'co':
        as(S.CarbonMonoxideSensor, C.CarbonMonoxideDetected, flag);
        break;
      case 'co2': {
        const { made } = as(S.CarbonDioxideSensor, C.CarbonDioxideDetected, (v) => (v >= CO2_HIGH ? 1 : 0));
        this.show(made, C.CarbonDioxideLevel, () => this.value(reading, reading.attr));
        break;
      }
      case 'light':
        as(S.LightSensor, C.CurrentAmbientLightLevel, (v) => clamp(v, 0.0001, 100_000));
        break;
    }
  }

  /** What a motion or presence sensor says, if it is to count only while it is dark. */
  private inTheDark({ dev, ep, attr, dark }: Reading, value: number | undefined): number | undefined {
    if (!dark) {
      return value;
    }
    const key = `${ep}/${attr}`;
    const before = this.presence.get(key);
    if (!before || before.value !== value) {
      // Only for somebody who comes in: at a start it would look as if they had left
      const arrives = before?.value === 0 && !!value;
      this.presence.set(key, { value, until: arrives ? Date.now() + LIGHT_FOLLOWS_MS : 0 });
      if (arrives) {
        this.later(LIGHT_FOLLOWS_MS + 20, () => this.refresh());
      }
    }
    if (!value) {
      return value;
    }
    const light = this.value({ dev, ep: dark.ep }, dark.attr);
    if (light === undefined) {
      return undefined;
    }
    return light <= dark.max && Date.now() >= this.presence.get(key)!.until ? value : 0;
  }

  private low(dev: string): number | undefined {
    const level = this.source.reachable(dev) ? this.source.battery(dev) : undefined;
    return level === undefined ? undefined : Number(level < LOW_BATTERY);
  }

  private batteryService(dev: string): void {
    const { Characteristic: C, Service: S } = this.hap;
    const service = this.service(S.Battery);
    this.show(service, C.BatteryLevel, () => (this.source.reachable(dev) ? this.source.battery(dev) : undefined));
    this.show(service, C.StatusLowBattery, () => this.low(dev));
  }
}
