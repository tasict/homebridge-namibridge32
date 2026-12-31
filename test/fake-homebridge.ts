// Homebridge around the plugin, with the real accessories of HomeKit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import * as hap from '@homebridge/hap-nodejs';
import type {
  API,
  Characteristic,
  Logging,
  MatterAccessory,
  PlatformAccessory as PlatformAccessoryType,
  PlatformConfig,
  Service,
  WithUUID,
} from 'homebridge';

// Only the type of it is exported
import { PlatformAccessory } from '../node_modules/homebridge/dist/platformAccessory.js';
import type { Settings } from '../src/model/settings.js';
import { NamiBridgePlatform } from '../src/platform.js';

type ServiceType = WithUUID<typeof Service>;
type CharacteristicType = WithUUID<new () => Characteristic>;

export const until = async (what: () => unknown, ms = 10_000): Promise<void> => {
  const end = Date.now() + ms;
  for (;;) {
    if (await what()) {
      return;
    }
    if (Date.now() > end) {
      throw new Error(`waited in vain for ${what}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const original = { configureController: PlatformAccessory.prototype.configureController };

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Clusters = Record<string, Record<string, unknown>>;

/** Homebridge's Matter: what it has, and what it was told in which order. */
export class FakeMatter {
  /** Off for the bridge the plugin runs on. */
  enabled = true;
  /** Of a Homebridge with Matter, but too old for the plugin. */
  old = false;
  /** So many times it isn't ready yet. */
  starting = 0;
  /** Names it doesn't take, as when matter.js refuses one: only the log says so. */
  readonly refuses = new Set<string>();
  accessories = new Map<string, MatterAccessory>();
  /** What a home app sees, by UUID and part. */
  readonly state = new Map<string, Clusters>();
  /** `register Hall`, `unregister Hall`, … */
  readonly story: string[] = [];
  readonly gestures: string[] = [];
  private readonly registered = new Set<string>();

  /** What an accessory of the last run comes back as: without its commands. */
  restart(): MatterAccessory[] {
    this.registered.clear();
    this.accessories = new Map(
      [...this.accessories].map(([uuid, { handlers: _handlers, parts, ...rest }]) => [
        uuid,
        structuredClone({ ...rest, deviceType: { name: rest.deviceType.name }, parts: parts?.map(({ handlers: _, ...part }) => ({ ...part, deviceType: { name: part.deviceType.name } })) }) as unknown as MatterAccessory,
      ]),
    );
    return [...this.accessories.values()];
  }

  readonly api = {
    uuid: hap.uuid,
    deviceTypes: new Proxy({}, { get: (_, name) => ({ name }) }),
    registerPlatformAccessories: async (_plugin: string, _platform: string, list: MatterAccessory[]) => {
      await pause(1);
      if (this.starting > 0) {
        this.starting--;
        throw new Error('still starting');
      }
      for (const one of list) {
        if (this.registered.has(one.UUID)) {
          throw new Error(`${one.displayName} is registered already`);
        }
        if (this.refuses.has(one.displayName)) {
          continue;
        }
        this.registered.add(one.UUID);
        this.accessories.set(one.UUID, one);
        this.story.push(`register ${one.displayName}`);
        this.state.set(one.UUID, { ...structuredClone(one.clusters as Clusters), ...this.state.get(one.UUID), bridgedDeviceBasicInformation: { reachable: true } });
        // Homebridge goes on writing into what it was given
        Object.assign(one.clusters as Clusters, { bridgedDeviceBasicInformation: { reachable: true } });
        for (const part of one.parts ?? []) {
          const key = `${one.UUID}/${part.id}`;
          this.state.set(key, { ...structuredClone(part.clusters as Clusters), ...this.state.get(key) });
        }
      }
    },
    updatePlatformAccessories: async (list: MatterAccessory[]) => {
      list.forEach((one) => Object.assign(this.accessories.get(one.UUID)!, { displayName: one.displayName, context: one.context }));
    },
    unregisterPlatformAccessories: async (_plugin: string, _platform: string, list: MatterAccessory[]) => {
      for (const one of list) {
        this.accessories.delete(one.UUID);
        this.story.push(`unregister ${one.displayName}`);
      }
    },
    getAccessoryState: async (uuid: string, cluster: string) =>
      this.registered.has(uuid) ? this.state.get(uuid)?.[cluster] : undefined,
    updateAccessoryState: async (uuid: string, cluster: string, attributes: Record<string, unknown>, part?: string) => {
      const state = this.state.get(part ? `${uuid}/${part}` : uuid);
      if (!this.accessories.has(uuid) || !state) {
        throw new Error('not registered');
      }
      state[cluster] = { ...state[cluster], ...attributes };
    },
    switch: {
      emitGesture: async (uuid: string, gesture: string, options?: { partId?: string }) => {
        this.gestures.push(`${this.accessories.get(uuid)?.displayName}${options?.partId ? ` ${options.partId}` : ''} ${gesture}`);
      },
    },
  };

  names(): string[] {
    return [...this.accessories.values()].map((one) => one.displayName).sort();
  }

  get(name: string): MatterAccessory {
    const found = [...this.accessories.values()].find((one) => one.displayName === name);
    if (!found) {
      throw new Error(`no "${name}" over Matter among ${this.names().join(', ')}`);
    }
    return found;
  }

  /** `OnOffOutlet`, or `BridgedNode[TemperatureSensor HumiditySensor]`. */
  type(name: string): string {
    const { deviceType, parts } = this.get(name);
    return `${deviceType.name}${parts ? `[${parts.map((part) => part.deviceType.name).join(' ')}]` : ''}`;
  }

  /** What a home app shows of it, or that it can't be reached. */
  shown(name: string, cluster: string, part?: string): unknown {
    const { UUID } = this.get(name);
    return this.state.get(UUID)!.bridgedDeviceBasicInformation.reachable
      ? this.state.get(part ? `${UUID}/${part}` : UUID)?.[cluster]
      : 'not reachable';
  }

  /** A home app's command. Matter keeps what was asked for, once the plugin has done it. */
  async command(name: string, cluster: string, command: string, request: object = {}, then: Record<string, unknown> = {}): Promise<string> {
    const accessory = this.get(name);
    try {
      const handlers = accessory.handlers as Record<string, Record<string, (request: object, context: object) => Promise<void>>>;
      await handlers[cluster][command](request, { uuid: accessory.UUID });
    } catch (error) {
      return (error as Error).message;
    }
    const state = this.state.get(accessory.UUID)!;
    state[cluster] = { ...state[cluster], ...then };
    return 'ok';
  }
}

export class Home {
  /** Undefined on a Homebridge that knows nothing of Matter. */
  matter: FakeMatter | undefined;

  constructor() {
    const { controllers } = this;
    const { configureController } = original;
    PlatformAccessory.prototype.configureController = function (this: PlatformAccessory, controller) {
      controllers.set(this.UUID, [...(controllers.get(this.UUID) ?? []), controller as hap.Controller]);
      configureController.call(this, controller);
    };
  }

  readonly storage = fs.mkdtempSync(path.join(os.tmpdir(), 'namibridge32-test-'));
  accessories = new Map<string, PlatformAccessoryType>();
  registered: string[] = [];
  unregistered: string[] = [];
  lines: string[] = [];
  /** What accessories were given, by their UUID, the latest last. */
  readonly controllers = new Map<string, hap.Controller[]>();
  private running: EventEmitter | undefined;
  private platform: NamiBridgePlatform | undefined;

  /** One run of Homebridge; the accessories of the last one come from its cache. */
  start(settings: Partial<Settings>): void {
    this.registered = [];
    this.unregistered = [];
    this.lines = [];
    const api = Object.assign(new EventEmitter(), {
      hap,
      ...(this.matter && {
        matter: this.matter.enabled ? this.matter.api : undefined,
        versionGreaterOrEqual: () => !this.matter!.old,
        isMatterAvailable: () => true,
        isMatterEnabled: () => this.matter!.enabled,
        isMatterExternalsOnly: () => false,
      }),
      user: { storagePath: () => this.storage },
      platformAccessory: PlatformAccessory,
      registerPlatformAccessories: (plugin: string, platform: string, list: PlatformAccessoryType[]) => {
        for (const one of list) {
          Object.assign(one, { _associatedPlugin: plugin, _associatedPlatform: platform });
          if (this.accessories.has(one.UUID)) {
            throw new Error(`${one.displayName} is there already`);
          }
          this.accessories.set(one.UUID, one);
          this.registered.push(one.displayName);
        }
      },
      updatePlatformAccessories: () => undefined,
      unregisterPlatformAccessories: (_plugin: string, _platform: string, list: PlatformAccessoryType[]) => {
        for (const one of list) {
          this.accessories.delete(one.UUID);
          this.unregistered.push(one.displayName);
          this.matter?.story.push(`leave ${one.displayName}`);
        }
      },
    });
    const write = (level: string) => (...what: unknown[]) => void this.lines.push(`${level}: ${what.join(' ')}`);
    const log = Object.assign(write('info'), {
      info: write('info'),
      warn: write('warn'),
      error: write('error'),
      debug: write('debug'),
      success: write('info'),
      log: write('info'),
      prefix: '',
    }) as unknown as Logging;
    const config = JSON.parse(JSON.stringify({ platform: 'NamiBridge32', ...settings })) as PlatformConfig;
    const platform = new NamiBridgePlatform(log, config, api as unknown as API);
    this.platform = platform;

    const cached = [...this.accessories.values()].map((one) =>
      PlatformAccessory.deserialize(
        JSON.parse(JSON.stringify(PlatformAccessory.serialize(one as unknown as PlatformAccessory))),
      ),
    ) as unknown as PlatformAccessoryType[];
    this.accessories = new Map(cached.map((one) => [one.UUID, one]));
    cached.forEach((one) => platform.configureAccessory(one));
    if (this.matter?.enabled) {
      this.matter.restart().forEach((one) => platform.configureMatterAccessory(one));
    }
    this.running = api;
    api.emit('didFinishLaunching');
  }

  /** What happens once a minute, at a time of our choice. */
  minute(now: number): void {
    const { things } = this.platform as unknown as { things: Map<string, { record(now: number): void }> };
    things.forEach((one) => one.record(now));
  }

  stop(): void {
    this.running?.emit('shutdown');
    this.running = undefined;
  }

  end(): void {
    this.stop();
    fs.rmSync(this.storage, { recursive: true, force: true });
  }

  names(): string[] {
    return [...this.accessories.values()].map((a) => a.displayName).sort();
  }

  get(name: string): PlatformAccessoryType {
    const found = [...this.accessories.values()].find((a) => a.displayName === name);
    if (!found) {
      throw new Error(`no "${name}" among ${this.names().join(', ')}`);
    }
    return found;
  }

  /** `Lightbulb{On,Brightness}` and so on, as an accessory has them. */
  shape(name: string): string {
    return this.get(name)
      .services.filter((s) => s.UUID !== hap.Service.AccessoryInformation.UUID)
      .map((s) => {
        const characteristics = s.characteristics.map((c) => c.displayName.replace(/ /g, '')).filter((c) => c !== 'Name');
        return `${s.constructor.name}${s.subtype ? `#${s.subtype}` : ''}{${characteristics.join(',')}}`;
      })
      .join(' ');
  }

  characteristic(name: string, service: ServiceType, type: CharacteristicType, subtype?: string): Characteristic {
    const accessory = this.get(name);
    const found = subtype ? accessory.getServiceById(service, subtype) : accessory.getService(service);
    return found!.getCharacteristic(type);
  }

  /** What the Home app would see: a value, or No Response. */
  async read(name: string, service: ServiceType, type: CharacteristicType, subtype?: string): Promise<unknown> {
    try {
      return await this.characteristic(name, service, type, subtype).handleGetRequest();
    } catch {
      return 'No Response';
    }
  }

  /** What the last update said, without asking. */
  shown(name: string, service: ServiceType, type: CharacteristicType, subtype?: string): unknown {
    const characteristic = this.characteristic(name, service, type, subtype);
    return characteristic.statusCode === hap.HAPStatus.SUCCESS ? characteristic.value : 'No Response';
  }

  async write(name: string, service: ServiceType, type: CharacteristicType, value: hap.CharacteristicValue): Promise<string> {
    try {
      await this.characteristic(name, service, type).handleSetRequest(value);
      return 'ok';
    } catch {
      return 'No Response';
    }
  }
}

export { hap };
