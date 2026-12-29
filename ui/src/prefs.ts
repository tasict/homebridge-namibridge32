// What the page remembers in the browser between visits: only which switches
// somebody didn't want shown as something else, so that it doesn't ask again.
// The Homebridge UI serves the page from its own origin, so there is a
// localStorage; where there is none, the offer simply comes back.
const KEY = 'namibridge32.declined';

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
