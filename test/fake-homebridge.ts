// Homebridge around the plugin, with the real accessories of HomeKit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

import * as hap from '@homebridge/hap-nodejs';
import type { API, Characteristic, Logging, PlatformAccessory as PlatformAccessoryType, PlatformConfig, Service, WithUUID } from 'homebridge';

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

export class Home {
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
