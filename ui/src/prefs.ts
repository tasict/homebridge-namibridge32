// What the page remembers in the browser between visits: which switches
// somebody didn't want shown as something else, so that it doesn't ask again,
// and whether the accessories were last looked at as cards or as a list.
// The Homebridge UI serves the page from its own origin, so there is a
// localStorage; where there is none, the offer simply comes back and the
// accessories are cards again.
import type { View } from './logic/view.js';

const KEY = 'namibridge32.declined';
const VIEW = 'namibridge32.view';

export function declined(): ReadonlySet<string> {
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

export function decline(ids: string[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...new Set([...declined(), ...ids])]));
  } catch {
    // nothing to do
  }
}

export function lastView(): View {
  try {
    return window.localStorage.getItem(VIEW) === 'list' ? 'list' : 'cards';
  } catch {
    return 'cards';
  }
}

export function keepView(view: View): void {
  try {
    window.localStorage.setItem(VIEW, view);
  } catch {
    // nothing to do
  }
}
