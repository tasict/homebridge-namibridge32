// The accessories over Matter, beside those in HomeKit.
//
// Homebridge brings those of the last start back by itself, with the state
// they had, and waits for us to register each of them again: only then do
// their commands reach us. So all of them are registered at every start, from
// what was stored, before any bridge has answered.
import type { API, Logging, MatterAccessory } from 'homebridge';

import type { Source } from '../device/source.js';
import type { AccessoryContext } from '../hap/accessory.js';
import { MATTER_HOMEBRIDGE } from '../model/matter.js';
import { PLATFORM_NAME, PLUGIN_NAME } from '../model/settings.js';
import { touches, type Ref, type Thing } from '../model/things.js';
import { MatterThing, type MatterApi } from './accessory.js';

type Accessory = MatterAccessory<AccessoryContext>;

/** Homebridge's Matter may still be starting when we are. */
const ATTEMPTS = 10;
const AGAIN_MS = 3000;

export interface MatterWish {
  thing: Thing;
  bridge: string;
  source: Source;
}

export interface MatterPlan {
  /** What is to be over Matter. */
  wanted: MatterWish[];
  /** Whether one that isn't wanted may go, and not only stay silent. */
  mayGo: (context: AccessoryContext) => boolean;
  /** These are over Matter now, for certain. */
  arrived: (things: Thing[]) => void;
}

/** Why accessories can't be over Matter on this bridge of Homebridge, or undefined if they can. */
export function noMatter(api: API): string | undefined {
  // Homebridge 1 has none of these
  if (!api.versionGreaterOrEqual?.(MATTER_HOMEBRIDGE) || api.isMatterAvailable?.() !== true) {
    return `it needs Homebridge ${MATTER_HOMEBRIDGE} or later`;
  }
  if (api.isMatterEnabled?.() !== true || !api.matter) {
    return 'Matter is off for the bridge this plugin runs on';
  }
  return api.isMatterExternalsOnly?.() === true ? 'the bridge this plugin runs on is set to external Matter accessories only' : undefined;
}

export class MatterSide {
  private readonly matter: MatterApi;
  /** All that Homebridge has of ours, by UUID. */
  private readonly cached = new Map<string, Accessory>();
  private readonly things = new Map<string, MatterThing>();
  /** Those that will be different after the next start, by UUID: said once. */
  private readonly later = new Map<string, string>();
  /** Those Homebridge didn't take, by UUID: not asked again until they are different. */
  private readonly refused = new Map<string, string>();
  /** Why registering failed the last time: said once. */
  private failure: string | undefined;
  private plan: MatterPlan | undefined;
  private working: Promise<void> | undefined;
  private over = false;

  constructor(
    api: API,
    private readonly log: Logging,
    private readonly version: string,
    private readonly againMs = AGAIN_MS,
  ) {
    this.matter = api.matter!;
  }

  /** Never of the `uuid` setting, which names an accessory of HomeKit. */
  uuidOf(thing: Pick<Thing, 'id'>): string {
    return this.matter.uuid.generate(`${PLATFORM_NAME}:matter:${thing.id}`);
  }

  /** One of the last start, handed over by Homebridge before the plugin begins. */
  configure(accessory: MatterAccessory): void {
    this.cached.set(accessory.UUID, accessory as Accessory);
  }

  /** What Homebridge has, by what it was made from. */
  known(): AccessoryContext[] {
    return [...this.cached.values()].map((one) => one.context).filter((context) => !!context?.thing);
  }

  /** Makes the accessories what the plan says; what is asked for meanwhile comes next. */
  sync(plan: MatterPlan): Promise<void> {
    this.plan = plan;
    this.working ??= this.work().finally(() => {
      this.working = undefined;
      if (this.plan && !this.over) {
        void this.sync(this.plan); // it came when the work was just over
      }
    });
    return this.working;
  }

  refresh(bridge: string, changed?: Set<string>): void {
    for (const one of this.things.values()) {
      if (one.bridge === bridge && (!changed || touches(one.thing, changed))) {
        one.refresh();
      }
    }
  }

  press(bridge: string, ref: Ref, press: string): void {
    for (const one of this.things.values()) {
      if (one.bridge === bridge && one.thing.buttons?.some((b) => b.dev === ref.dev && b.ep === ref.ep)) {
        one.press(ref, press);
      }
    }
  }

  stop(): void {
    this.over = true;
    this.things.forEach((one) => one.stop());
  }

  private async work(): Promise<void> {
    while (this.plan && !this.over) {
      const { wanted, mayGo, arrived } = this.plan;
      this.plan = undefined;
      try {
        const there = await this.bring(wanted);
        if (there.length) {
          arrived(there);
        }
        await this.dismiss(new Set(wanted.map(({ thing }) => this.uuidOf(thing))), mayGo);
      } catch (error) {
        this.log.error('The accessories could not be brought over Matter:', error);
      }
    }
  }

  /** Returns those that are over Matter for certain. */
  private async bring(wanted: MatterWish[]): Promise<Thing[]> {
    const fresh: MatterThing[] = [];
    const there: Thing[] = [];
    for (const { thing, bridge, source } of wanted) {
      const uuid = this.uuidOf(thing);
      const before = this.things.get(uuid);
      if (before && before.bridge === bridge && JSON.stringify(before.thing) === JSON.stringify(thing)) {
        there.push(thing);
        continue;
      }
      let one: MatterThing;
      try {
        one = new MatterThing(this.matter, uuid, thing, bridge, source, this.version, (what) => this.log.debug(what));
      } catch (error) {
        this.log.error(`"${thing.name}" could not be set up for Matter:`, error);
        continue;
      }
      if (!before) {
        if (this.refused.get(uuid) === one.shape) {
          one.stop();
        } else {
          fresh.push(one);
        }
      } else {
        await this.replace(before, one);
        there.push(thing);
      }
    }
    if (fresh.length === 0 || !(await this.register(fresh))) {
      return there;
    }
    let added = 0;
    for (const one of fresh) {
      const { UUID } = one.accessory;
      // One that fails is only written to the log by Homebridge
      if ((await this.matter.getAccessoryState(UUID, 'bridgedDeviceBasicInformation')) === undefined) {
        this.log.error(`Homebridge did not take "${one.thing.name}" for Matter. Its log says why.`);
        this.refused.set(UUID, one.shape);
        one.stop();
        continue;
      }
      this.refused.delete(UUID);
      added += this.cached.has(UUID) ? 0 : 1;
      this.cached.set(UUID, one.accessory);
      this.things.set(UUID, one);
      one.start();
      there.push(one.thing);
    }
    if (added) {
      this.log.info(`${this.things.size} accessories over Matter (${added} new).`);
    }
    return there;
  }

  private async register(fresh: MatterThing[]): Promise<boolean> {
    for (let attempt = 1; !this.over; attempt++) {
      try {
        await this.matter.registerPlatformAccessories(
          PLUGIN_NAME,
          PLATFORM_NAME,
          fresh.map((one) => one.accessory as MatterAccessory),
        );
        this.failure = undefined;
        return true;
      } catch (error) {
        if (attempt >= ATTEMPTS) {
          if (this.failure !== String(error)) {
            this.failure = String(error);
            this.log.error('The accessories could not be registered for Matter:', error);
          }
          fresh.forEach((one) => one.stop());
          return false;
        }
        this.log.debug(`Matter isn't ready yet (${error}).`);
        await new Promise((resolve) => setTimeout(resolve, this.againMs).unref());
      }
    }
    return false;
  }

  /**
   * Something about an accessory changed while we run. Its commands go to the
   * new one from now on. If its endpoints differ, that waits for the next
   * start: Homebridge then keeps its identity, and here it would lose its room.
   */
  private async replace(before: MatterThing, now: MatterThing): Promise<void> {
    const { UUID } = now.accessory;
    if (before.shape !== now.shape) {
      if (this.later.get(UUID) !== now.shape) {
        this.later.set(UUID, now.shape);
        this.log.info(`"${now.thing.name}" can do other things now. Over Matter it will after the next start of Homebridge.`);
      }
      now.stop();
      return;
    }
    before.replacedBy(now);
    this.things.set(UUID, now);
    this.cached.set(UUID, now.accessory);
    await this.matter.updatePlatformAccessories([now.accessory as MatterAccessory]);
    now.start();
  }

  private async dismiss(wanted: Set<string>, mayGo: MatterPlan['mayGo']): Promise<void> {
    const gone: Accessory[] = [];
    for (const [uuid, accessory] of this.cached) {
      if (wanted.has(uuid)) {
        continue;
      }
      if (!accessory.context?.thing || mayGo(accessory.context)) {
        gone.push(accessory);
      } else if (!this.things.has(uuid)) {
        // Homebridge would go on saying what it was at the last start
        await this.matter.updateAccessoryState(uuid, 'bridgedDeviceBasicInformation', { reachable: false }).catch(() => undefined);
      }
    }
    if (gone.length === 0) {
      return;
    }
    await this.matter.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, gone as MatterAccessory[]);
    for (const { UUID } of gone) {
      this.things.get(UUID)?.stop();
      this.things.delete(UUID);
      this.cached.delete(UUID);
    }
    this.log.info(`${gone.length} accessories are no longer over Matter.`);
  }
}
