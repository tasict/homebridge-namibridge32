// Keeps temperature and humidity of an accessory for the Eve app: an entry
// every ten minutes, for four weeks. HomeKit itself has no history. Other
// apps don't see the service it is in.
import type { Characteristic, HAP, PlatformAccessory, Service } from 'homebridge';

import type { HistoryStore } from '../store.js';
import { EveLog } from './eve.js';

const uuid = (short: string) => `E863F${short}-079E-48FF-8F27-9C2605A29F52`;
/** Never change these, nor give the service a subtype: they are what HomeKit knows them by. */
export const HISTORY_SERVICE = uuid('007');
const STATUS = uuid('116');
const ENTRIES = uuid('117');
const REQUEST = uuid('11C');
const SET_TIME = uuid('121');

export const EVERY_S = 600;
/** It is looked at once a minute, which is never quite a minute. */
const EARLY_S = 30;
const SAVE_MS = 3600_000;
/** A computer without a clock of its own starts in 1970. */
const NO_CLOCK_S = 1_600_000_000;

export interface Climate {
  temperature?: number;
  humidity?: number;
}

export class ClimateHistory {
  private readonly log: EveLog;
  /** How far each phone has read. */
  private readonly places = new WeakMap<object, number>();
  private status: Characteristic | undefined;
  private savedAt = Date.now();
  private unsaved = false;

  constructor(private readonly store: HistoryStore) {
    this.log = new EveLog(store.read());
  }

  /** Puts it into an accessory; `name` is the accessory's. */
  attach(hap: HAP, accessory: PlatformAccessory, name: string): Service {
    const { Formats, Perms } = hap;
    const service =
      accessory.services.find((s) => s.UUID === HISTORY_SERVICE && !s.subtype) ??
      accessory.addService(new hap.Service(`${name} History`, HISTORY_SERVICE));
    const characteristic = (title: string, type: string, ...perms: string[]): Characteristic =>
      service.characteristics.find((c) => c.UUID === type) ??
      service.addCharacteristic(
        new hap.Characteristic(title, type, { format: Formats.DATA, perms: [...perms, Perms.HIDDEN] as never }),
      );

    this.status = characteristic('S2R1', STATUS, Perms.PAIRED_READ, Perms.NOTIFY);
    this.status.updateValue(this.log.status().toString('base64'));

    characteristic('S2R2', ENTRIES, Perms.PAIRED_READ, Perms.NOTIFY).onGet((_context, connection) => {
      const who = connection ?? this;
      const { bytes, next } = this.log.read(this.places.get(who) ?? Infinity);
      this.places.set(who, bytes.length > 1 ? next : Infinity);
      return bytes.toString('base64');
    });
    characteristic('S2W1', REQUEST, Perms.PAIRED_WRITE).onSet((value, _context, connection) => {
      const bytes = Buffer.from(String(value), 'base64');
      if (bytes.length >= 6) {
        this.places.set(connection ?? this, bytes.readUInt32LE(2));
      }
    });
    characteristic('S2W2', SET_TIME, Perms.PAIRED_WRITE).onSet(() => undefined); // we have a clock
    return service;
  }

  /** Makes an entry if it is time for one. What isn't known isn't made up: that leaves a gap. */
  tick({ temperature, humidity }: Climate, now = Date.now()): void {
    const time = Math.round(now / 1000);
    const since = time - this.log.last;
    if (time > NO_CLOCK_S && (since < 0 || since >= EVERY_S - EARLY_S) && (temperature ?? humidity) !== undefined) {
      this.log.add(time, temperature, humidity);
      this.status?.updateValue(this.log.status().toString('base64'));
      this.unsaved = true;
    }
    if (now - this.savedAt >= SAVE_MS) {
      this.save(now);
    }
  }

  save(now = Date.now()): void {
    this.savedAt = now;
    if (this.unsaved) {
      this.store.write(this.log.toJSON());
      this.unsaved = false;
    }
  }
}
