// Keeps what each bridge's devices are, beside Homebridge's own files, so
// that all accessories are there at the next start before any bridge answers.
// HomeKit forgets rooms and automations of those that come late.
import fs from 'node:fs';
import path from 'node:path';

import type { HomeSnapshot } from './bridge/home.js';
import type { EveData } from './hap/eve.js';

const FOLDER = 'namibridge32';

export function snapshotPath(storage: string, id: string): string {
  return path.join(storage, FOLDER, `${id.toUpperCase().replace(/[^0-9A-Z]/g, '')}.json`);
}

/** Undefined when there is none, or none that can be read. */
export function readSnapshot(storage: string, id: string): HomeSnapshot | undefined {
  try {
    const found = JSON.parse(fs.readFileSync(snapshotPath(storage, id), 'utf8')) as HomeSnapshot;
    return Array.isArray(found?.devices) && found.devices.every((d) => typeof d?.ieee === 'string' && Array.isArray(d.eps))
      ? { ...found, gone: found.gone ?? {} }
      : undefined;
  } catch {
    return undefined;
  }
}

/** In one step, so that a power cut leaves the old one or the new one. */
function write(file: string, what: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fresh = `${file}.new`;
  fs.writeFileSync(fresh, JSON.stringify(what));
  fs.renameSync(fresh, file);
}

export function writeSnapshot(storage: string, snapshot: HomeSnapshot): void {
  write(snapshotPath(storage, snapshot.id), snapshot);
}

/** Where the history of one accessory is kept. */
export interface HistoryStore {
  /** Undefined when there is none, or none that can be read. */
  read(): EveData | undefined;
  write(data: EveData): void;
  remove(): void;
}

/** By the accessory's UUID, which outlives its name. */
export function historyStore(storage: string, uuid: string): HistoryStore {
  const file = path.join(storage, FOLDER, 'history', `${uuid.toLowerCase()}.json`);
  return {
    read() {
      try {
        const found = JSON.parse(fs.readFileSync(file, 'utf8')) as EveData;
        return Number.isInteger(found?.ref) &&
          Number.isInteger(found.first) &&
          Array.isArray(found.entries) &&
          found.entries.every((e) => Array.isArray(e) && Number.isInteger(e[0]))
          ? found
          : undefined;
      } catch {
        return undefined;
      }
    },
    write: (data) => write(file, data),
    remove: () => fs.rmSync(file, { force: true }),
  };
}
