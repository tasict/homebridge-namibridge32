// Brings the devices of all bridges into HomeKit and keeps them there.
//
// The order at a start matters more than anything else in here. HomeKit's ids
// of an accessory are lost for good when it is missing at the moment
// Homebridge publishes its own bridge, and rooms, scenes and automations go
// with them. So all accessories are made at once from what was stored, and
// only then the bridges are asked.
import { createRequire } from 'node:module';

import type { API, DynamicPlatformPlugin, Logging, MatterAccessory, PlatformAccessory, PlatformConfig } from 'homebridge';

import { ClientError } from './bridge/client.js';
import { CommandLine } from './bridge/commands.js';
import { findBridges } from './bridge/discovery.js';
import { BridgeHome } from './bridge/home.js';
import { BridgeWatch, WrongBridge } from './bridge/watch.js';
import type { Source } from './device/source.js';
import { ThingAccessory, type AccessoryContext } from './hap/accessory.js';
import { ClimateHistory } from './hap/history.js';
import { MatterSide, noMatter } from './matter/side.js';
import { missingInMatter } from './model/matter.js';
import { PLATFORM_NAME, PLUGIN_NAME, type BridgeSetting, type Settings } from './model/settings.js';
import { thingsOf, touches, type Thing } from './model/things.js';
import type { WireDevice, WirePress } from './model/wire.js';
import { historyStore, readSnapshot, writeSnapshot } from './store.js';

const { version: VERSION } = createRequire(import.meta.url)('../package.json') as { version: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** HomeKit doesn't wait long for a value. */
const SETTLE_MS = 2500;
const STORE_MS = 3000;
const MINUTE_MS = 60_000;

type Accessory = PlatformAccessory<AccessoryContext>;
type Wanted = Map<string, { thing: Thing; connection: Connection }>;

/** In the place of a bridge nobody can ask: whatever it is asked, there is no answer. */
const NOBODY: Source = {
  settled: async () => undefined,
  reachable: () => false,
  value: () => undefined,
  battery: () => undefined,
  device: () => undefined,
  send: () => Promise.reject(new ClientError('no_answer')),
};

/** One bridge of the settings with all that belongs to it. */
class Connection implements Source {
  readonly home: BridgeHome;
  readonly watch: BridgeWatch;
  private readonly commands: CommandLine;
  private readonly first: Promise<void>;
  private heard!: () => void;

  constructor(
    readonly setting: BridgeSetting,
    storage: string,
  ) {
    this.home = new BridgeHome(setting.id, readSnapshot(storage, setting.id));
    this.watch = new BridgeWatch({
      id: setting.id,
      hosts: [setting.host, this.home.host ?? ''],
      password: setting.password,
      seek: async (id) => (await findBridges({ id })).find((f) => f.info.bridge_id.toUpperCase() === id.toUpperCase())?.host,
    });
    this.commands = new CommandLine(() => this.watch.way);
    this.first = new Promise((resolve) => {
      this.heard = resolve;
    });
  }

  get label(): string {
    return this.setting.name || `NamiBridge32 ${this.setting.id}`;
  }

  answered(): void {
    this.home.heard = true;
    this.heard();
  }

  giveUp(): void {
    this.heard();
  }

  settled = () => this.first;
  reachable = (dev: string) => this.home.reachable(dev);
  value = (ref: Parameters<Source['value']>[0], attr: string) => this.home.value(ref, attr);
  battery = (dev: string) => this.home.battery(dev);
  device = (dev: string) => this.home.remembered.get(dev);
  send = (...command: Parameters<Source['send']>) => this.commands.send(...command);
}

function bridgesOf(settings: Settings, log: Logging): { bridges: BridgeSetting[]; sure: boolean } {
  if (!Array.isArray(settings.bridges)) {
    return { bridges: [], sure: false };
  }
  const bridges = new Map<string, BridgeSetting>();
  let sure = true;
  for (const one of settings.bridges) {
    if (typeof one?.id !== 'string' || !/^[0-9a-f]{4}$/i.test(one.id) || typeof one.host !== 'string') {
      log.error('A bridge in the settings has no "id" of four digits or no "host", and is left out.');
      sure = false;
      continue;
    }
    const id = one.id.toUpperCase();
    if (!bridges.has(id)) {
      bridges.set(id, { ...one, id });
    }
  }
  return { bridges: [...bridges.values()], sure };
}

/**
 * Whether what the settings say of accessories can be read. Somebody who edits
 * config.json by hand soon forgets the brackets around a list.
 */
function listsAreFine(settings: Settings, log: Logging): boolean {
  let fine = true;
  for (const key of ['accessories', 'devices'] as const) {
    const list: unknown = settings[key] ?? [];
    if (!Array.isArray(list) || !list.every((one) => typeof one === 'object' && one !== null)) {
      log.error(`"${key}" in the settings has to be a list: [{ … }, { … }]. Until it is, all accessories stay as they were.`);
      fine = false;
    }
  }
  const matter: unknown = settings.matter ?? false;
  if (typeof matter !== 'boolean') {
    log.error('"matter" in the settings has to be true or false. Until it is, all accessories stay as they were.');
    fine = false;
  }
  return fine;
}

export class NamiBridgePlatform implements DynamicPlatformPlugin {
  private readonly settings: Settings;
  private readonly cached = new Map<string, Accessory>();
  private readonly things = new Map<string, ThingAccessory>();
  private readonly connections = new Map<string, Connection>();
  /** For the Eve app, by the accessory's UUID. */
  private readonly histories = new Map<string, ClimateHistory>();
  private minutes: NodeJS.Timeout | undefined;
  /** False when a mistake in the settings may be why an accessory isn't wanted. */
  private readonly sure: boolean;
  /** False when nobody can tell from the settings what the accessories should be. */
  private readonly readable: boolean;
  private storing: NodeJS.Timeout | undefined;
  /** Undefined where Homebridge has no Matter for us. */
  private readonly matter: MatterSide | undefined;
  private readonly noMatter: string | undefined;

  constructor(
    private readonly log: Logging,
    config: PlatformConfig,
    private readonly api: API,
  ) {
    this.settings = config as unknown as Settings;
    const { bridges, sure } = bridgesOf(this.settings, log);
    this.readable = listsAreFine(this.settings, log);
    this.sure = sure && this.readable;
    for (const setting of bridges) {
      this.connections.set(setting.id, new Connection(setting, api.user.storagePath()));
    }
    this.noMatter = noMatter(api);
    this.matter = this.noMatter === undefined ? new MatterSide(api, log, VERSION) : undefined;
    api.on('didFinishLaunching', () => this.launch());
    api.on('shutdown', () => this.shutdown());
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory as unknown as Accessory);
  }

  /** The same for those over Matter. */
  configureMatterAccessory(accessory: MatterAccessory): void {
    this.matter?.configure(accessory);
  }

  private launch(): void {
    for (const connection of this.connections.values()) {
      connection.home.forget();
    }
    if (this.settings.matter === true && !this.matter) {
      this.log.warn(`The settings ask for Matter, but ${this.noMatter}. The accessories are in HomeKit until then.`);
    }
    this.sync();
    if (this.connections.size === 0) {
      this.log.info('No bridge is set up yet. Open the settings of this plugin: it finds the bridges at home by itself.');
    }
    for (const connection of this.connections.values()) {
      this.connect(connection);
    }
    this.minutes = setInterval(() => this.things.forEach((one) => this.guard(one, () => one.record())), MINUTE_MS);
    this.minutes.unref();
  }

  /** The history of an accessory; the same one for as long as we run. */
  private historyOf({ history }: Thing, uuid: string): ClimateHistory | undefined {
    if (!history) {
      return undefined;
    }
    const found = this.histories.get(uuid) ?? new ClimateHistory(historyStore(this.api.user.storagePath(), uuid));
    this.histories.set(uuid, found);
    return found;
  }

  /** A full disk is no reason to stop. */
  private guard({ thing }: ThingAccessory, what: () => void): void {
    try {
      what();
    } catch (error) {
      this.log.error(`The history of "${thing.name}" could not be stored:`, error);
    }
  }

  private connect(connection: Connection): void {
    const { home, watch, label } = connection;
    setTimeout(() => connection.giveUp(), SETTLE_MS).unref();
    watch.on('info', (info, host) => {
      if (home.host !== host) {
        if (home.host || host !== connection.setting.host) {
          this.log.info(`${label} is at ${host} now.`);
        }
        home.host = host;
        this.store();
      }
      this.log.debug(`${label} runs ${info.version}`);
    });
    watch.on('online', (online) => {
      home.online = online;
      if (online) {
        this.log.info(`Connected to ${label}.`);
      } else {
        this.log.warn(`${label} hasn't answered for two minutes. Its accessories show No Response until it does.`);
        connection.giveUp();
        this.refresh(connection);
      }
    });
    watch.on('trouble', (error) => {
      if (home.online && error instanceof ClientError && error.code === 'no_answer') {
        this.log.debug(`${label} doesn't answer (${error.reason}).`); // an update, most likely
      } else {
        this.explain(label, error);
      }
    });
    watch.on('devices', (devices, all, state) => {
      const { changed, shape, alarm } = home.take(devices, all, state);
      const first = !home.heard;
      connection.answered();
      if (shape) {
        this.sync();
      }
      if (shape || alarm) {
        this.store();
      }
      this.refresh(connection, first ? undefined : changed);
    });
    watch.on('press', (press) => this.press(connection, press));
    watch.start();
  }

  private explain(label: string, error: ClientError | WrongBridge): void {
    if (error instanceof WrongBridge) {
      this.log.warn(`${label}: ${error.message}. Looking for it on the network.`);
      return;
    }
    const words: Record<ClientError['code'], string> = {
      no_answer: `doesn't answer (${error.reason}). Trying again.`,
      not_a_bridge: 'something else answers at its address. Trying again.',
      password_needed: 'it has a password now. Enter it in the settings of this plugin.',
      password_wrong: 'the password in the settings is wrong. It is tried again in 15 minutes.',
      too_many_attempts: `takes no password for now, after too many wrong ones. Trying again in ${error.retryS} s.`,
      refused: `refused to answer (${error.reason}).`,
    };
    this.log.warn(`${label}: ${words[error.code]}`);
  }

  /** The things of all bridges; of a device on two of them, where it was heard last. */
  private wanted(): Wanted {
    if (!this.readable) {
      return this.asTheyWere();
    }
    const where = new Map<string, { connection: Connection; device: WireDevice }>();
    for (const connection of this.connections.values()) {
      for (const device of connection.home.devices()) {
        const other = where.get(device.ieee);
        const better =
          !other ||
          (other.connection.home.gone.has(device.ieee) && !connection.home.gone.has(device.ieee)) ||
          (!connection.home.gone.has(device.ieee) && (device.seen ?? 0) > (other.device.seen ?? 0));
        if (better) {
          where.set(device.ieee, { connection, device });
        }
      }
    }
    const wanted: Wanted = new Map();
    for (const connection of this.connections.values()) {
      const devices = connection.home.devices().filter((d) => where.get(d.ieee)?.connection === connection);
      for (const thing of thingsOf(devices, this.settings)) {
        if (thing.hidden) {
          continue;
        }
        const uuid = this.uuidOf(thing);
        const twin = wanted.get(uuid);
        if (twin) {
          this.log.error(`"${thing.name}" has the same "uuid" in the settings as "${twin.thing.name}", and is left out.`);
          continue;
        }
        wanted.set(uuid, { thing, connection });
      }
    }
    return wanted;
  }

  /**
   * The accessories there are, unchanged. Made by the defaults instead, a
   * switch that is shown as a light would lose its service and automations.
   */
  private asTheyWere(): Wanted {
    const same: Wanted = new Map();
    for (const [uuid, { context }] of this.cached) {
      const connection = this.connections.get(context.bridge);
      if (context.thing && connection) {
        same.set(uuid, { thing: context.thing, connection });
      }
    }
    return same;
  }

  private uuidOf(thing: Thing): string {
    if (thing.uuid && UUID.test(thing.uuid)) {
      return thing.uuid.toLowerCase();
    }
    return this.api.hap.uuid.generate(`${PLATFORM_NAME}:${thing.id}`);
  }

  /** Makes the accessories what the devices and the settings say. */
  private sync(): void {
    const wanted = this.wanted();
    const matter = this.overMatter(wanted);
    const fresh: Accessory[] = [];
    const updated: Accessory[] = [];

    for (const [uuid, { thing, connection }] of wanted) {
      if (matter.has(uuid) && !this.cached.has(uuid)) {
        continue; // One that is in HomeKit stays until it has arrived in Matter
      }
      const before = this.things.get(uuid);
      if (before && JSON.stringify(before.thing) === JSON.stringify(thing) && before.accessory.context.bridge === connection.setting.id) {
        continue;
      }
      const cached = this.cached.get(uuid);
      const accessory = cached ?? (new this.api.platformAccessory(thing.name, uuid) as unknown as Accessory);
      try {
        this.build(accessory, thing, connection);
      } catch (error) {
        this.log.error(`"${thing.name}" could not be set up:`, error);
        continue;
      }
      if (cached) {
        updated.push(accessory);
      } else {
        this.cached.set(uuid, accessory);
        fresh.push(accessory);
      }
    }

    const gone: Accessory[] = [];
    for (const [uuid, accessory] of this.cached) {
      if (wanted.has(uuid)) {
        continue;
      }
      if (this.mayGo(accessory.context.bridge)) {
        gone.push(accessory);
      } else if (!this.things.has(uuid)) {
        this.standIn(accessory);
      }
    }

    if (fresh.length) {
      this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, fresh as unknown as PlatformAccessory[]);
    }
    if (updated.length) {
      this.api.updatePlatformAccessories(updated as unknown as PlatformAccessory[]);
    }
    if (gone.length) {
      for (const accessory of gone) {
        this.things.get(accessory.UUID)?.stop();
        this.things.delete(accessory.UUID);
        this.cached.delete(accessory.UUID);
        this.histories.delete(accessory.UUID);
        historyStore(this.api.user.storagePath(), accessory.UUID).remove();
      }
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, gone as unknown as PlatformAccessory[]);
    }
    if (fresh.length || gone.length) {
      this.log.info(`${this.things.size} accessories (${fresh.length} new, ${gone.length} removed).`);
    }
    this.syncMatter(wanted, matter);
  }

  /** Those that are to be over Matter instead of HomeKit. */
  private overMatter(wanted: Wanted): Wanted {
    const all = this.matter && this.readable && this.settings.matter === true ? [...wanted] : [];
    return new Map(all.filter(([, { thing }]) => missingInMatter(thing).length === 0));
  }

  private syncMatter(wanted: Wanted, matter: Wanted): void {
    if (!this.matter) {
      return;
    }
    const known = this.matter.known();
    if (!this.readable) {
      // As they were, here too
      void this.matter.sync({
        wanted: known.map(({ thing, bridge }) => ({ thing, bridge, source: this.connections.get(bridge) ?? NOBODY })),
        arrived: () => undefined,
      });
      return;
    }
    const inHomeKit = new Set([...wanted].filter(([uuid]) => !matter.has(uuid)).map(([, { thing }]) => thing.id));
    const uuids = new Map([...matter].map(([uuid, { thing }]) => [thing.id, uuid]));
    // One that nobody can ask about now stays, without response
    const waiting = known.filter(({ thing, bridge }) => !uuids.has(thing.id) && !inHomeKit.has(thing.id) && !this.mayGo(bridge));
    void this.matter.sync({
      wanted: [
        ...[...matter.values()].map(({ thing, connection }) => ({ thing, bridge: connection.setting.id, source: connection })),
        ...waiting.map(({ thing, bridge }) => ({ thing, bridge, source: NOBODY })),
      ],
      arrived: (things) => this.leaveHomeKit(things.flatMap((thing) => uuids.get(thing.id) ?? [])),
    });
  }

  /**
   * Takes accessories out of HomeKit that are over Matter by now. Not before:
   * their rooms and automations are lost with this, and without Matter
   * nothing would be left of them. Their history stays on the disk.
   */
  private leaveHomeKit(uuids: string[]): void {
    const leaving = uuids.flatMap((uuid) => this.cached.get(uuid) ?? []);
    if (leaving.length === 0) {
      return;
    }
    for (const { UUID } of leaving) {
      const one = this.things.get(UUID);
      if (one) {
        this.guard(one, () => this.histories.get(UUID)?.save());
        one.stop();
      }
      this.things.delete(UUID);
      this.cached.delete(UUID);
      this.histories.delete(UUID);
    }
    this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, leaving as unknown as PlatformAccessory[]);
    this.log.info(`${leaving.length} accessories are over Matter now and have left HomeKit.`);
  }

  private build(accessory: Accessory, thing: Thing, source: Source & { setting?: BridgeSetting }): void {
    const before = this.things.get(accessory.UUID);
    before?.stop();
    if (accessory.displayName !== thing.name) {
      accessory.updateDisplayName(thing.name);
    }
    accessory.context.thing = thing;
    accessory.context.bridge = source.setting?.id ?? accessory.context.bridge;
    this.things.set(accessory.UUID, new ThingAccessory(this.api, accessory, thing, source, VERSION, before, this.historyOf(thing, accessory.UUID)));
  }

  /**
   * Whether an accessory nobody wants can be removed. Its automations go with
   * it, so only when it is known why: not while a bridge of the settings has
   * never told us its devices, or a setting can't be read.
   */
  private mayGo(bridge: string): boolean {
    if (!this.sure) {
      return false;
    }
    const connection = this.connections.get(bridge);
    return !connection || connection.home.remembered.size > 0;
  }

  /** Keeps an accessory in its place, saying that it doesn't answer. */
  private standIn(accessory: Accessory): void {
    const { thing } = accessory.context;
    if (thing) {
      this.build(accessory, thing, NOBODY);
    }
  }

  private refresh(connection: Connection, changed?: Set<string>): void {
    for (const one of this.things.values()) {
      if (one.accessory.context.bridge === connection.setting.id && (!changed || touches(one.thing, changed))) {
        one.refresh();
      }
    }
    this.matter?.refresh(connection.setting.id, changed);
  }

  private press(connection: Connection, { dev, ep, press }: WirePress): void {
    for (const one of this.things.values()) {
      if (one.accessory.context.bridge === connection.setting.id && one.thing.buttons?.some((b) => b.dev === dev && b.ep === ep)) {
        one.press({ dev, ep }, press);
      }
    }
    this.matter?.press(connection.setting.id, { dev, ep }, press);
  }

  private store(): void {
    this.storing ??= setTimeout(() => this.storeNow(), STORE_MS);
  }

  private storeNow(): void {
    clearTimeout(this.storing);
    this.storing = undefined;
    for (const { home, label } of this.connections.values()) {
      if (home.heard) {
        try {
          writeSnapshot(this.api.user.storagePath(), home.snapshot());
        } catch (error) {
          this.log.error(`What ${label} has could not be stored:`, error);
        }
      }
    }
  }

  private shutdown(): void {
    this.storeNow();
    clearInterval(this.minutes);
    for (const [uuid, one] of this.things) {
      this.guard(one, () => this.histories.get(uuid)?.save());
      one.stop();
    }
    this.matter?.stop();
    for (const { watch } of this.connections.values()) {
      void watch.stop();
    }
  }
}
