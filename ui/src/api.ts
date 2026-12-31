// What the settings page can ask: its own server (homebridge-ui/server.js)
// for the bridges, and the Homebridge UI for the settings. The page never
// talks to a bridge itself, since the Homebridge UI's rules for pages forbid
// connections to other hosts.
import type { Settings } from '../../src/model/settings';
import type { Thing } from '../../src/model/things';
import type { WireDevice, WireInfo } from '../../src/model/wire';

/** A bridge that was heard on the network or answered at an address. */
export interface FoundBridge {
  id: string;
  host: string;
  /** Its hostname without `.local`; people choose it. */
  name: string;
  version: string;
  /** It asks for the password of its page. */
  locked: boolean;
  /** Nobody has set it up yet: it can't be added. */
  setup: boolean;
}

export type BridgeError =
  /** nothing answers at that address */
  | 'no_answer'
  /** something answers, but no NamiBridge32 */
  | 'not_a_bridge'
  /** another NamiBridge32 answers there than the one that was meant */
  | 'other_bridge'
  /** it hasn't been set up yet */
  | 'setup'
  /** it wants a password and none was given */
  | 'password_needed'
  | 'password_wrong'
  /** too many wrong passwords; `retry_s` says how long it takes none */
  | 'too_many_attempts';

/** What a bridge says of its devices, now. */
export interface BridgeNews {
  /** Hand this back to hear what is new after it. */
  rev: number;
  /** `devices` are all there are; else only those that are new or changed. */
  all: boolean;
  /** `online`, or why its devices can't be reached (WireList.state). */
  state: string;
  devices: WireDevice[];
}

export interface BridgeContents extends BridgeNews {
  bridge: FoundBridge;
  info: WireInfo;
  /**
   * The same devices as the plugin remembers them. A bridge that just started
   * doesn't know yet what some of them can say. Their values may be old.
   */
  before: WireDevice[];
}

export type NewsResult = ({ ok: true } & BridgeNews) | { ok: false; error: BridgeError; retry_s?: number };

export type ReadResult =
  | ({ ok: true } & BridgeContents)
  | {
      ok: false;
      error: BridgeError;
      retry_s?: number;
      /** Who answered, if a bridge did. */
      bridge?: FoundBridge;
      /** What the plugin knew last of a bridge that is in the settings. */
      known?: { at: number; devices: WireDevice[] };
    };

/** An accessory Homebridge has stored, which is what HomeKit knows. */
export interface StoredThing {
  /** As it was when the accessory was made, by an earlier version of the plugin perhaps. */
  thing: Thing;
  /** The id of the bridge it came from. */
  bridge?: string;
}

/** How Homebridge stands with Matter on the bridge this plugin runs on. */
export interface MatterState {
  /**
   * Homebridge's version, or '' if nobody says. Matter needs MATTER_HOMEBRIDGE
   * (src/model/matter.ts) at least.
   */
  homebridge: string;
  /** The plugin runs on a bridge of its own (a child bridge), not on Homebridge's main one. */
  own: boolean;
  /** Matter is on for that bridge, by what is in config.json now. */
  on: boolean;
  /** The things over Matter by Homebridge's word, by id. It changes with a restart of Homebridge. */
  over: string[];
  /** There from the first start of that bridge with Matter on. */
  pairing?: {
    /** To be typed in, as `1234-567-8901`. */
    code: string;
    /** To be scanned: an `<svg>` of black modules without any margin. */
    qr: string;
    /** How many home apps it is paired with. */
    homes: number;
  };
}

export interface Api {
  /**
   * Listens on the network for some four seconds. `onFound` is called for each
   * bridge as soon as it is there; the promise has all of them.
   */
  find(onFound: (bridge: FoundBridge) => void): Promise<FoundBridge[]>;
  /** Asks one bridge who it is and what is on it. `id`: it has to be this one. */
  read(at: { host: string; id?: string; password?: string }): Promise<ReadResult>;
  /** What changed on a bridge since the `rev` of its last answer. One question at a time for each bridge. */
  news(at: { host: string; password?: string; since: number }): Promise<NewsResult>;

  /** The plugin's block, or undefined as long as there is none. */
  settings(): Promise<Settings | undefined>;
  /**
   * The plugin's accessories as Homebridge has them stored. An empty list
   * says that there are none yet; undefined, that the Homebridge UI can't
   * tell, and the page has to go by the saved settings.
   */
  accessories(): Promise<StoredThing[] | undefined>;
  /** Undefined when nobody can tell. It is cheap to ask again, to see a restart or a pairing happen. */
  matter(): Promise<MatterState | undefined>;
  /** Hands the block to the Homebridge UI, which enables its Save button. */
  change(settings: Settings): Promise<void>;
  /** Writes config.json. It counts from the next start of Homebridge. */
  save(): Promise<void>;
  close(): void;
  /** `dark` or `light`, as the Homebridge UI is shown now. */
  scheme(): Promise<'dark' | 'light'>;
  /** The language of the Homebridge UI, such as `zh-TW` or `en`. */
  language(): Promise<string>;
}
