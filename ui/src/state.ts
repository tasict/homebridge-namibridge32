// What the page holds of each bridge, and small things its sections share.
import type { WireDevice } from '../../src/model/wire.js';
import type { ReadResult } from './api.js';

/** What is known of one bridge, in the settings or only offered. */
export interface Known {
  reading: boolean;
  /** Its last answer. */
  result?: ReadResult;
  /** Its devices: as it just told them, or as the plugin knew them last. */
  devices?: WireDevice[];
  /** When `devices` are from, if the bridge didn't tell them just now. */
  at?: number;
  /** Until when it takes no password, after too many wrong ones. */
  lockedUntil?: number;
  /** The password its last answer was given to. */
  password?: string;
}

/** Something that was just done, said where it happened. */
export interface Note {
  text: string;
  undo?: () => void;
}

/** What a rejected request says, in words. */
export function messageOf(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return typeof error === 'string' ? error : '';
}
