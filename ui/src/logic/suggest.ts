// Switches that are most likely something else: a wall switch mostly has a
// lamp behind it, and HomeKit can't tell. The plugin never goes by names (a
// name may change at any time), so the page only offers, and writes what the
// user agrees to.
import type { Settings } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';

export type Guess = 'light' | 'fan';

const LIGHT = /燈|灯|\b(lights?|lighting|lamps?|bulbs?|spots?|spotlights?|downlights?|chandeliers?|sconces?|leds?)\b/i;
const FAN = /風扇|吊扇|抽風|排風|換氣|\b(fans?|ventilation|ventilator|extractor)\b/i;
const OTHER = /插座|\b(plugs?|sockets?|outlets?)\b/i;

/** What a name sounds like, if it sounds like one thing only. */
export function guessOf(name: string): Guess | undefined {
  const light = LIGHT.test(name);
  const fan = FAN.test(name);
  if (light === fan || OTHER.test(name)) {
    return undefined;
  }
  return light ? 'light' : 'fan';
}

export interface Suggestion {
  show: Guess;
  /** Things to show as that. */
  ids: string[];
}

/** Things that are plain switches now, without anybody having said so. */
export function plainSwitches(things: Thing[], settings: Pick<Settings, 'accessories'>): Thing[] {
  const said = new Set((settings.accessories ?? []).filter((a) => a.show).map((a) => a.id));
  return things.filter((thing) => !thing.hidden && thing.type === 'switch' && !said.has(thing.id));
}

/**
 * What to offer. `declined`: ids the user has turned an offer down for.
 */
export function suggestionsOf(
  things: Thing[],
  settings: Pick<Settings, 'accessories'>,
  declined: ReadonlySet<string> = new Set(),
): Suggestion[] {
  const result: Suggestion[] = [];
  const open = plainSwitches(things, settings).filter((thing) => !declined.has(thing.id));
  for (const show of ['light', 'fan'] as const) {
    const ids = open.filter((thing) => thing.choices.includes(show) && guessOf(thing.name) === show).map((thing) => thing.id);
    if (ids.length > 0) {
      result.push({ show, ids });
    }
  }
  return result;
}
