// The plugin's block in config.json. Only what differs from the defaults is
// in it, so a home without wishes of its own has nothing but its bridges.

export const PLUGIN_NAME = 'homebridge-namibridge32';
export const PLATFORM_NAME = 'NamiBridge32';

export interface BridgeSetting {
  /** The bridge's own four digits, by which it is found again. */
  id: string;
  /** IP address or hostname, as it was reached last. */
  host: string;
  name?: string;
  /** The password of the bridge's page, if it has one. */
  password?: string;
}

/** What an accessory is shown as, where there is a choice. */
export type Show = 'light' | 'switch' | 'outlet' | 'fan' | 'motion' | 'occupancy';

/** One accessory that isn't as it would be by itself. */
export interface AccessorySetting {
  /** Of a Thing (things.ts). */
  id: string;
  name?: string;
  show?: Show;
  /** True: not in HomeKit. False: there although it would be left out. */
  hide?: boolean;
  /** `<ieee>/<ep>` of the key that switches this lamp instead of itself. */
  power?: string;
  /** The coldest and the warmest white it can do, in mired. */
  white?: [number, number];
  /** False: a lamp for white only that says it can do colours. */
  colour?: boolean;
  /**
   * A motion or presence sensor that tells of somebody only while it is dark:
   * up to so many lux, or `true` for what the sensor itself calls dark.
   */
  dark?: true | number;
  /** The HomeKit accessory to be, in the place of one of its own. */
  uuid?: string;
}

export interface DeviceSetting {
  /** The device's address, `ieee`. */
  id: string;
  /** Every reading or key becomes an accessory of its own. */
  split?: boolean;
}

/** The bridge of its own that the plugin runs on, if it has one. Made and kept by Homebridge. */
export interface ChildBridge {
  matter?: boolean | { enabled?: boolean; port?: number };
  hap?: boolean | { enabled?: boolean };
  [other: string]: unknown;
}

export interface Settings {
  platform: string;
  name?: string;
  bridges?: BridgeSetting[];
  /** False: only what is in `accessories` gets into HomeKit. */
  addNew?: boolean;
  /** True: temperature and humidity are kept for the Eve app to show. */
  history?: boolean;
  /** True: the accessories are in Matter instead of HomeKit, all that can be. */
  matter?: boolean;
  accessories?: AccessorySetting[];
  devices?: DeviceSetting[];
  _bridge?: ChildBridge;
}
