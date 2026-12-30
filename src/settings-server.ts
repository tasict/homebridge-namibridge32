// What the settings page asks for (ui/src/api.ts). homebridge-ui/server.js
// hands its requests on to here. Nothing in here throws at the page: what went
// wrong is part of the answer, so that the page can say it in its own words.
import { BridgeClient, ClientError } from './bridge/client.js';
import { findBridges, type Found, type Listen } from './bridge/discovery.js';
import type { WireDevice, WireInfo, WireList } from './model/wire.js';
import { readSnapshot } from './store.js';

export interface FoundBridge {
  id: string;
  host: string;
  name: string;
  version: string;
  locked: boolean;
  setup: boolean;
}

export type BridgeError =
  'no_answer' | 'not_a_bridge' | 'other_bridge' | 'setup' | 'password_needed' | 'password_wrong' | 'too_many_attempts';

interface Failure {
  ok: false;
  error: BridgeError;
  retry_s?: number;
}

/** What is on a bridge, and with `all` missing or false, only what is new there. */
export interface News {
  ok: true;
  /** To ask for what is new after this. */
  rev: number;
  /** `devices` are all there are. */
  all: boolean;
  state: string;
  devices: WireDevice[];
}

export type NewsResult = News | Failure;

export type ReadResult =
  | (News & { bridge: FoundBridge; info: WireInfo; before: WireDevice[] })
  | (Failure & { bridge?: FoundBridge; known?: { at: number; devices: WireDevice[] } });

/** Where a bridge is, as the page says it. */
type At = { host?: unknown; id?: unknown; password?: unknown; since?: unknown } | undefined;

/** Somebody sits before the page and waits. */
const PATIENCE_MS = 8000;

export function describe({ host, info }: Found): FoundBridge {
  return {
    id: info.bridge_id.toUpperCase(),
    host,
    name: info.hostname?.replace(/\.local\.?$/i, '') || `NamiBridge32 ${info.bridge_id}`,
    version: info.version,
    locked: info.admin === 'set',
    setup: info.mode === 'setup',
  };
}

export async function find(onFound: (bridge: FoundBridge) => void, listen?: Listen): Promise<FoundBridge[]> {
  const found = await findBridges({ onFound: (one) => onFound(describe(one)), listen });
  return found.map(describe);
}

/**
 * Connections that are kept as long as the page goes on asking, so that it
 * doesn't sign in for every question: a bridge has only four sessions.
 */
const KEEP_MS = 15_000;
const kept = new Map<string, { client: BridgeClient; timer?: NodeJS.Timeout }>();

function clientOf(host: string, password: string): { key: string; client: BridgeClient; fresh: boolean } {
  const key = `${host}\n${password}`;
  const fresh = !kept.has(key);
  const one = kept.get(key) ?? { client: new BridgeClient(host, password, PATIENCE_MS) };
  clearTimeout(one.timer);
  kept.set(key, one);
  return { key, client: one.client, fresh };
}

async function drop(key: string): Promise<void> {
  const one = kept.get(key);
  kept.delete(key);
  clearTimeout(one?.timer);
  await one?.client.close();
}

function keep(key: string): void {
  const one = kept.get(key);
  if (one) {
    clearTimeout(one.timer);
    one.timer = setTimeout(() => void drop(key), KEEP_MS);
    one.timer.unref();
  }
}

/** Gives all sessions back, when the page is closed. */
export async function closeAll(): Promise<void> {
  await Promise.all([...kept.keys()].map(drop));
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

function failureOf(error: unknown): Failure {
  return error instanceof ClientError && error.code !== 'refused'
    ? { ok: false, error: error.code, ...(error.retryS ? { retry_s: error.retryS } : {}) }
    : { ok: false, error: 'no_answer' };
}

const newsOf = ({ rev, all, state, devices }: WireList): News => ({ ok: true, rev, all, state, devices });

/** Who a bridge is and everything on it. */
export async function read(storage: string | undefined, at: At): Promise<ReadResult> {
  const host = text(at?.host).trim();
  const id = text(at?.id).toUpperCase();
  let bridge: FoundBridge | undefined;
  const failed = (failure: Failure): ReadResult => {
    const snapshot = storage && id ? readSnapshot(storage, id) : undefined;
    return {
      ...failure,
      ...(bridge ? { bridge } : {}),
      ...(snapshot ? { known: { at: snapshot.at, devices: snapshot.devices } } : {}),
    };
  };
  if (!host) {
    return failed({ ok: false, error: 'no_answer' });
  }
  const { key, client } = clientOf(host, text(at?.password));
  try {
    const info = await client.info();
    bridge = describe({ host, info });
    if ((id && bridge.id !== id) || bridge.setup) {
      await drop(key);
      return failed({ ok: false, error: bridge.setup && (!id || bridge.id === id) ? 'setup' : 'other_bridge' });
    }
    const list = await client.devices(0);
    keep(key);
    // The plugin goes by all it ever heard of a device. A bridge that just
    // started, or a sensor that has been silent for long, tells less.
    const there = new Set(list.devices.map((device) => device.ieee));
    const before = (storage ? readSnapshot(storage, bridge.id) : undefined)?.devices.filter((device) => there.has(device.ieee)) ?? [];
    return { ...newsOf(list), bridge, info, before };
  } catch (error) {
    await drop(key);
    return failed(failureOf(error));
  }
}

/** What changed on a bridge that was read, after `since`. */
export async function news(at: At): Promise<NewsResult> {
  const { key, client, fresh } = clientOf(text(at?.host).trim(), text(at?.password));
  try {
    // After a failure the bridge may have started again, and counts anew
    const list = await client.devices(!fresh && typeof at?.since === 'number' ? at.since : 0);
    keep(key);
    return newsOf(list);
  } catch (error) {
    await drop(key);
    return failureOf(error);
  }
}
