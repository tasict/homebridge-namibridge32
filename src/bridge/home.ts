// What is known of the devices of one bridge.
//
// Two views of the same devices:
// - `live`, what the bridge says now. Values come from here only.
// - `remembered`, what each device is: its endpoints and what it can say.
//   HomeKit's accessories are made from this one. It outlives a restart of
//   either side and never shrinks by accident, since a service that is gone
//   for a moment loses its automations: a bridge that just started doesn't
//   know a sensor's readings yet, and asking a device anew empties it.
import { isAlarm, isKnown, type Ref } from '../model/things.js';
import type { WireDevice, WireEndpoint } from '../model/wire.js';

/** A device that was removed at the bridge stays this long, for it may come back. */
export const GONE_MS = 7 * 24 * 3600 * 1000;
/** One with a battery that says nothing for so long has none left, or is out of reach. */
const SILENT_S = 26 * 3600;
/** The radio takes half a minute to start. Until then nothing is wrong. */
const STARTING_MS = 120_000;

/** Why nobody can say how a device is: the bridge, no answer, or a battery sensor that has been silent for long. */
export type Away = 'bridge' | 'failed' | 'silent';

export interface HomeSnapshot {
  id: string;
  host?: string;
  at: number;
  devices: WireDevice[];
  /** Since when a device isn't on the bridge's list any more. */
  gone: Record<string, number>;
}

function mergeEndpoints(old: WireEndpoint[], now: WireEndpoint[]): WireEndpoint[] {
  return now.map((ep) => {
    const before = old.find((e) => e.id === ep.id);
    return before ? { ...ep, values: { ...before.values, ...ep.values } } : ep;
  });
}

/** What a device is, by what it was and what the bridge says now. */
export function remember(old: WireDevice | undefined, now: WireDevice): WireDevice | undefined {
  if (!isKnown(now) || (old && now.ready === false)) {
    // It is being asked: only its name can be newer
    return old && { ...old, name: now.name, fed: now.fed, others: now.others };
  }
  return {
    ...now,
    battery: now.battery ?? old?.battery,
    eps: old ? mergeEndpoints(old.eps, now.eps) : now.eps,
  };
}

/** Whether the accessories made from two versions of a device could differ. */
function shapeOf(device: WireDevice | undefined): string {
  return JSON.stringify(
    device && [
      device.name,
      device.model,
      device.manuf,
      device.sleepy,
      device.zone,
      device.battery === undefined,
      device.fed,
      device.others,
      device.eps.map((ep) => [ep.id, ep.name, ep.device, ep.in, ep.out, Object.keys(ep.values ?? {}).sort()]),
    ],
  );
}

/** What the alarms of a device said last, to see when one of them changes. */
function alarmsOf(device: WireDevice | undefined): string {
  return JSON.stringify(
    device?.eps.map((ep) => Object.entries(ep.values ?? {}).filter(([attr]) => isAlarm(device, ep, attr))) ?? [],
  );
}

export class BridgeHome {
  readonly live = new Map<string, WireDevice>();
  readonly remembered = new Map<string, WireDevice>();
  readonly gone = new Map<string, number>();
  online = false;
  /** Whether the bridge has answered since we started. */
  heard = false;
  host: string | undefined;
  private state = '';
  private notUpSince = 0;

  constructor(
    readonly id: string,
    snapshot?: HomeSnapshot,
  ) {
    this.host = snapshot?.host;
    for (const device of snapshot?.devices ?? []) {
      this.remembered.set(device.ieee, device);
    }
    for (const [ieee, since] of Object.entries(snapshot?.gone ?? {})) {
      this.gone.set(ieee, since);
    }
  }

  snapshot(): HomeSnapshot {
    return {
      id: this.id,
      host: this.host,
      at: Date.now(),
      devices: [...this.remembered.values()],
      gone: Object.fromEntries(this.gone),
    };
  }

  /**
   * Takes an answer in. `shape`: the accessories have to be looked at again.
   * `alarm`: one began or ended, which is worth storing at once.
   */
  take(
    devices: WireDevice[],
    all: boolean,
    state: string,
    now = Date.now(),
  ): { changed: Set<string>; shape: boolean; alarm: boolean } {
    const changed = new Set<string>();
    let shape = false;
    let alarm = false;

    if (state !== this.state) {
      this.state = state;
      this.notUpSince = state === 'online' ? 0 : this.notUpSince || now;
      for (const ieee of this.live.keys()) {
        changed.add(ieee);
      }
    }
    if (all) {
      const there = new Set(devices.map((d) => d.ieee));
      for (const ieee of [...this.live.keys()]) {
        if (!there.has(ieee)) {
          this.live.delete(ieee);
          changed.add(ieee);
        }
      }
      // A bridge that isn't up, or lists nothing at all, says nothing of who was removed.
      if (state === 'online' && there.size > 0) {
        for (const ieee of this.remembered.keys()) {
          if (!there.has(ieee) && !this.gone.has(ieee)) {
            this.gone.set(ieee, now);
            shape = true;
          }
        }
      }
    }
    for (const device of devices) {
      if (typeof device?.ieee !== 'string' || !Array.isArray(device.eps)) {
        continue;
      }
      this.live.set(device.ieee, device);
      changed.add(device.ieee);
      if (this.gone.delete(device.ieee)) {
        shape = true;
      }
      const old = this.remembered.get(device.ieee);
      const next = remember(old, device);
      if (next) {
        this.remembered.set(device.ieee, next);
        shape ||= shapeOf(old) !== shapeOf(next);
        alarm ||= alarmsOf(old) !== alarmsOf(next);
      }
    }
    return { changed, shape, alarm };
  }

  /** The devices accessories are made from; without those that are gone for good. */
  devices(now = Date.now()): WireDevice[] {
    return [...this.remembered.values()].filter((d) => now - (this.gone.get(d.ieee) ?? now) < GONE_MS);
  }

  forget(now = Date.now()): boolean {
    let any = false;
    for (const [ieee, since] of this.gone) {
      if (now - since >= GONE_MS) {
        this.gone.delete(ieee);
        this.remembered.delete(ieee);
        any = true;
      }
    }
    return any;
  }

  away(dev: string, now = Date.now()): Away | undefined {
    const device = this.live.get(dev);
    if (!this.online || !device || (this.notUpSince && now - this.notUpSince > STARTING_MS)) {
      return 'bridge';
    }
    if (device.failed && !device.power) {
      return 'failed'; // one that a wall switch cut off isn't at fault
    }
    return device.sleepy && device.seen && now / 1000 - device.seen > SILENT_S ? 'silent' : undefined;
  }

  reachable(dev: string, now = Date.now()): boolean {
    return !this.away(dev, now);
  }

  value({ dev, ep }: Ref, attr: string): number | undefined {
    const device = this.live.get(dev);
    const endpoint = device?.eps.find((e) => e.id === ep);
    const value = device?.held?.[attr] ?? endpoint?.values?.[attr];
    if (attr === 'Power' && device?.power) {
      return 0;
    }
    if (value === undefined && device?.seen && device.ready !== false && endpoint && isAlarm(device, endpoint, attr)) {
      // Some leak sensors tell of their battery and of water, never of the lack
      // of it. The bridge hears from this one, so there is nothing to tell.
      // Not so if the last we know of is an alarm: the bridge forgot it when
      // its power was cut, and nobody knows whether it is over.
      const before = this.remembered.get(dev)?.eps.find((e) => e.id === ep)?.values?.[attr];
      return before ? undefined : 0;
    }
    return typeof value === 'number' ? value : undefined;
  }

  battery(dev: string): number | undefined {
    return this.live.get(dev)?.battery;
  }
}
