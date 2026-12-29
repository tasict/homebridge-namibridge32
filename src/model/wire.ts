// What a bridge says over its HTTP API: only the fields this plugin uses.
//
// The API is made for the bridge's own page, so everything here may be
// missing, and members we don't know are ignored. Keep this file the one
// place that names them: it is what a new firmware has to stay compatible to.

/** `GET /api/info`, open to anybody. */
export interface WireInfo {
  product: string;
  version: string;
  /** Four hex digits from the MAC address. Stays when name or address change. */
  bridge_id: string;
  hostname?: string;
  /** `setup` until somebody has set the bridge up. */
  mode?: 'setup' | 'normal';
  /** `declined`: the bridge has no password, by choice. */
  admin?: 'unset' | 'set' | 'declined';
  /** Whether this request counted as signed in. */
  session?: boolean;
  features?: string[];
}

export interface WireEndpoint {
  id: number;
  name?: string;
  /** The device type of its Zigbee profile. */
  device?: number;
  /** Clusters it serves, and clusters it sends commands to. */
  in?: number[];
  out?: number[];
  /** By Tasmota's attribute names. */
  values?: Record<string, unknown>;
}

export interface WireDevice {
  ieee: string;
  name?: string;
  model?: string;
  manuf?: string;
  /** Runs on a battery and sleeps. */
  sleepy?: boolean;
  /** False while the bridge still asks it what it is. */
  ready?: boolean;
  /** How far the asking is; 0 when it hasn't begun, as with one that is away. */
  step?: number;
  /** It fell asleep while it was asked: the rest may take days. */
  asleep?: boolean;
  /** What an alarm sensor watches, as Zigbee numbers it (IAS Zone Type). */
  zone?: number;
  /** It didn't answer the last time. */
  failed?: boolean;
  battery?: number;
  /** When it was last heard, UTC in seconds. */
  seen?: number;
  ble?: boolean;
  /** The key of a wall switch that cuts this lamp off from power. */
  fed?: { dev?: string; ep?: number; plain?: boolean };
  /** Keys of this switch that have ordinary bulbs as well. */
  others?: number[];
  /** A lamp on such a key while it has no power, or starts. */
  power?: 'off' | 'waking';
  /** What such a lamp will be told once it has power. */
  held?: Record<string, number>;
  eps: WireEndpoint[];
}

export interface WirePress {
  dev: string;
  ep: number;
  press: string;
}

/** `GET /api/devices?since=<rev>`. */
export interface WireList {
  rev: number;
  /** The list is complete: what isn't on it is gone. */
  all: boolean;
  /** `online`, `starting`, `disabled`, `repeater`, … */
  state: string;
  presses: WirePress[];
  devices: WireDevice[];
  /** False: we asked to wait and the bridge had no place for that. */
  waited?: false;
}

/** The feature of bridges that keep a request until something changes. */
export const FEATURE_WAIT = 'devices_wait';
