// What the settings page asks for (ui/src/api.ts). homebridge-ui/server.js
// hands its requests on to here. Nothing in here throws at the page: what went
// wrong is part of the answer, so that the page can say it in its own words.
import { BridgeClient, ClientError } from './bridge/client.js';
import { findBridges, type Found, type Listen } from './bridge/discovery.js';
import { remember } from './bridge/home.js';
import type { WireDevice, WireInfo } from './model/wire.js';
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

export type ReadResult =
  | { ok: true; bridge: FoundBridge; info: WireInfo; state: string; devices: WireDevice[]; old: string[] }
  | { ok: false; error: BridgeError; retry_s?: number; bridge?: FoundBridge; known?: { at: number; devices: WireDevice[] } };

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

const readingsOf = (devices: WireDevice[]) =>
  devices.flatMap((d) => d.eps.flatMap((ep) => Object.keys(ep.values ?? {}).map((attr) => `${d.ieee}/${ep.id}/${attr}`)));

/** Readings whose value is only remembered: the bridge doesn't know them now. */
function oldOf(devices: WireDevice[], told: WireDevice[]): string[] {
  const now = new Set(readingsOf(told));
  return readingsOf(devices).filter((reading) => !now.has(reading));
}

export async function read(
  storage: string | undefined,
  at: { host?: unknown; id?: unknown; password?: unknown } | undefined,
): Promise<ReadResult> {
  const host = typeof at?.host === 'string' ? at.host.trim() : '';
  const id = typeof at?.id === 'string' ? at.id.toUpperCase() : '';
  const password = typeof at?.password === 'string' ? at.password : '';

  let bridge: FoundBridge | undefined;
  const fail = (error: BridgeError, retry_s?: number): ReadResult => {
    const snapshot = storage && id ? readSnapshot(storage, id) : undefined;
    return {
      ok: false,
      error,
      ...(retry_s ? { retry_s } : {}),
      ...(bridge ? { bridge } : {}),
      ...(snapshot ? { known: { at: snapshot.at, devices: snapshot.devices } } : {}),
    };
  };

  if (!host) {
    return fail('no_answer');
  }
  const client = new BridgeClient(host, password, PATIENCE_MS);
  try {
    const info = await client.info();
    bridge = describe({ host, info });
    if (id && bridge.id !== id) {
      return fail('other_bridge');
    }
    if (bridge.setup) {
      return fail('setup');
    }
    const list = await client.devices(0);
    // The plugin goes by all it ever heard of a device. A bridge that just
    // started, or a sensor that has been silent for long, tells less.
    const before = new Map((storage ? readSnapshot(storage, bridge.id) : undefined)?.devices.map((d) => [d.ieee, d]));
    const devices = list.devices.map((device) => remember(before.get(device.ieee), device) ?? device);
    return { ok: true, bridge, info, state: list.state, devices, old: oldOf(devices, list.devices) };
  } catch (error) {
    if (error instanceof ClientError && error.code !== 'refused') {
      return fail(error.code, error.retryS);
    }
    return fail('no_answer');
  } finally {
    await client.close(); // a bridge has only four sessions
  }
}
