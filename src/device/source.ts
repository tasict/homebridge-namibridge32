// What an accessory needs of the bridge its device is on.
import type { Ref } from '../model/things.js';
import type { WireDevice } from '../model/wire.js';

export interface Source {
  /** Resolves with the bridge's first answer, or when it takes too long. */
  settled(): Promise<void>;
  reachable(dev: string): boolean;
  value(ref: Ref, attr: string): number | undefined;
  battery(dev: string): number | undefined;
  device(dev: string): WireDevice | undefined;
  send(ref: Ref, cmd: string, v: number[]): Promise<void>;
}
