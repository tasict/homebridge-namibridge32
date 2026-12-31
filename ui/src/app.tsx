// The page: it holds the settings as they are being changed, what each bridge
// has said, and hands both to its three sections. Every change goes to the
// Homebridge UI at once, so its own Save button always writes the latest.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { PLATFORM_NAME, type BridgeSetting, type Settings } from '../../src/model/settings.js';
import { thingsOf, type Thing } from '../../src/model/things.js';
import type { Api, FoundBridge, MatterState, NewsResult, ReadResult, StoredThing } from './api.js';
import { Bridges, type BridgeActions } from './components/Bridges.js';
import { Alert, Skeleton } from './components/bits.js';
import { Save, type SaveState } from './components/Save.js';
import { Things, type HomeView } from './components/Things.js';
import { Icon } from './icons.js';
import { changesOf, countsByBridge, existing, type Home } from './logic/changes.js';
import { addBridge, editAccessory, editMany, removeBridge, setAddNew, setHistory, setMatter, setSplit, updateBridge } from './logic/edit.js';
import { awaits, matterOf, openedWith, overOnly, pointsTo, type Opened } from './logic/matter.js';
import { homeOf, messageOf, withNews, type Known, type Note } from './state.js';
import { stringsFor } from './strings.js';

const PUSH_MS = 250;
/** How often a bridge is asked what is new, while somebody looks at the page. */
const NEWS_MS = 2000;
/** It is silent for a while when it looks for updates or starts again. The plugin waits as long, too. */
const GONE_MS = 120_000;
/** How often Homebridge is asked how it stands with Matter, while a restart or a pairing is awaited. */
const MATTER_MS = 4000;

export function App({ api }: { api: Api }) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [t, setT] = useState(() => stringsFor('en'));
  const [scheme, setScheme] = useState<'light' | 'dark'>('light');
  const [saved, setSaved] = useState<Settings>();
  const [settings, setSettings] = useState<Settings>({ platform: PLATFORM_NAME });
  /** What HomeKit has, by Homebridge's word. It stays what it is when the settings are saved: only a restart changes it. */
  const [stored, setStored] = useState<StoredThing[]>();
  const [matter, setMatterState] = useState<MatterState>();
  const [data, setData] = useState<Record<string, Known>>({});
  const [heard, setHeard] = useState<FoundBridge[]>([]);
  const [finding, setFinding] = useState(false);
  const [searched, setSearched] = useState(false);
  const [notes, setNotes] = useState<{ bridges?: Note; things?: Note }>({});
  const [save, setSave] = useState<SaveState>({ kind: 'idle' });
  const [now, setNow] = useState(() => Date.now());

  // What callbacks that outlive a render have to see as it is now.
  const current = useRef(settings);
  const known = useRef(data);
  known.current = data;
  const byHand = useRef(new Set<string>());
  const overWas = useRef<string | undefined>(undefined);
  const opened = useRef<Opened>(undefined);
  const pushing = useRef<{ timer?: ReturnType<typeof setTimeout>; sent?: Settings }>({});

  const send = () => {
    pushing.current.sent = current.current;
    // If this fails, saving fails as well, and says so there.
    api.change(current.current).catch(() => undefined);
  };
  const commit = (next: Settings) => {
    current.current = next;
    setSettings(next);
    setSave({ kind: 'idle' });
    // at once, and once more after a burst of typing
    if (pushing.current.timer === undefined) {
      send();
      pushing.current.timer = setTimeout(() => {
        pushing.current.timer = undefined;
        if (pushing.current.sent !== current.current) {
          send();
        }
      }, PUSH_MS);
    }
  };
  /** Makes a change, and says what was done where it can be undone. */
  const apply = (next: Settings, where?: 'bridges' | 'things', text?: string) => {
    const before = current.current;
    if (next === before) {
      return;
    }
    commit(next);
    setNotes(
      where && text
        ? {
            [where]: {
              text,
              undo: () => {
                commit(before);
                setNotes({});
              },
            },
          }
        : {},
    );
  };

  const take = (id: string, result: ReadResult, password?: string) => {
    setData((all) => {
      const old = all[id];
      const next: Known = { reading: false, result, password };
      if (result.ok) {
        Object.assign(next, homeOf(result));
      } else if (result.known) {
        next.devices = result.known.devices;
        next.at = result.known.at;
      } else if (old?.devices) {
        // what it said earlier on this visit is better than nothing
        next.devices = old.devices;
        next.at = old.at ?? Date.now();
      }
      if (!result.ok && result.error === 'too_many_attempts') {
        next.lockedUntil = Date.now() + (result.retry_s ?? 60) * 1000;
      }
      return { ...all, [id]: next };
    });
  };
  const ask = async (id: string, at: { host: string; password?: string }, keep = false): Promise<ReadResult> => {
    setData((all) => ({ ...all, [id]: { ...all[id], reading: true } }));
    let result: ReadResult;
    try {
      result = await api.read({ host: at.host, id, password: at.password });
    } catch {
      result = { ok: false, error: 'no_answer' };
    }
    if (result.ok || !keep || result.error === 'too_many_attempts') {
      take(id, result, at.password);
    } else {
      setData((all) => ({ ...all, [id]: { ...all[id], reading: false } }));
    }
    return result;
  };

  const hear = (bridge: FoundBridge) =>
    setHeard((list) => (list.some((b) => b.id === bridge.id) ? list.map((b) => (b.id === bridge.id ? bridge : b)) : [...list, bridge]));
  const find = async () => {
    setFinding(true);
    try {
      const all = await api.find(hear);
      all.forEach(hear);
      // what was heard before and isn't any more is gone, unless it was typed in
      const there = new Set(all.map((b) => b.id));
      setHeard((list) => list.filter((b) => there.has(b.id) || byHand.current.has(b.id)));
    } catch {
      // nothing found is what the page shows then
    } finally {
      setFinding(false);
      setSearched(true);
    }
  };

  /** An answer that doesn't come leaves the last one standing. */
  const askMatter = async () => {
    const next = await (async () => api.matter())().catch(() => undefined);
    if (!next) {
      return;
    }
    setMatterState((was) => (was && JSON.stringify(was) === JSON.stringify(next) ? was : next));
    const over = next.over.map((one) => one.thing.id).join();
    if (overWas.current !== undefined && overWas.current !== over) {
      // Homebridge has started again, and HomeKit has other accessories than before
      void (async () => api.accessories())().then(setStored, () => undefined);
      setSave((was) => (was.kind === 'saved' ? { kind: 'idle' } : was));
    }
    overWas.current = over;
  };

  const load = async () => {
    setPhase('loading');
    // Nothing waits for these: until they are there, and if they never are, the saved settings stand in for them.
    void (async () => api.accessories())().then(setStored, () => undefined);
    void askMatter();
    const [look, language, own] = await Promise.allSettled([api.scheme(), api.language(), api.settings()]);
    if (look.status === 'fulfilled' && (look.value === 'dark' || look.value === 'light')) {
      setScheme(look.value);
    }
    if (language.status === 'fulfilled' && typeof language.value === 'string') {
      setT(stringsFor(language.value));
    }
    if (own.status === 'rejected') {
      setPhase('failed');
      return;
    }
    const start: Settings = own.value ?? { platform: PLATFORM_NAME, name: PLATFORM_NAME };
    setSaved(own.value);
    current.current = start;
    setSettings(start);
    setPhase('ready');
    // each bridge is asked once; one that doesn't answer isn't asked again by itself
    for (const bridge of start.bridges ?? []) {
      void ask(bridge.id, bridge);
    }
    void find();
  };
  useEffect(() => {
    void load();
    return () => clearTimeout(pushing.current.timer);
  }, []);

  // The bridges of the settings that answer go on telling what changes.
  const telling = (settings.bridges ?? []).filter((b) => data[b.id]?.result?.ok).map((b) => b.id).join();
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    let over = false;
    const follow = async (id: string, silentSince?: number) => {
      const each = known.current[id];
      const bridge = bridgeOf(id);
      if (!document.hidden && bridge && each?.rev !== undefined && !each.reading) {
        const news = await api
          .news({ host: bridge.host, password: bridge.password, since: each.rev })
          .catch((): NewsResult => ({ ok: false, error: 'no_answer' }));
        if (over) {
          return;
        }
        if (news.ok) {
          silentSince = undefined;
          setData((all) => {
            const next = all[id] === undefined ? undefined : withNews(all[id], news);
            return next === undefined || next === all[id] ? all : { ...all, [id]: next };
          });
        } else {
          silentSince ??= Date.now();
          if (news.error !== 'no_answer' || Date.now() - silentSince >= GONE_MS) {
            take(id, news, bridge.password); // and this ends here
            return;
          }
        }
      }
      timers.set(id, setTimeout(() => void follow(id, silentSince), NEWS_MS));
    };
    for (const id of telling.split(',').filter(Boolean)) {
      timers.set(id, setTimeout(() => void follow(id), NEWS_MS));
    }
    return () => {
      over = true;
      timers.forEach((timer) => clearTimeout(timer));
    };
  }, [telling]);

  // While a bridge takes no passwords, the time left is counted down.
  const waiting = Object.values(data).some((each) => (each.lockedUntil ?? 0) > now);
  useEffect(() => {
    if (!waiting) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, [waiting]);

  const bridges = settings.bridges ?? [];
  const derived = useMemo(() => {
    const mine = new Set(bridges.map((b) => b.id));
    const things: Record<string, Thing[]> = {};
    const all: Home[] = [];
    for (const [id, each] of Object.entries(data)) {
      if (each.devices) {
        all.push({ id, devices: each.devices });
        // a bridge that is only offered shows what it would bring
        things[id] = thingsOf(each.devices, mine.has(id) ? settings : { ...settings, addNew: true });
      }
    }
    // What the Home app has, in HomeKit or over Matter. If the saved settings ask for
    // Matter and nobody can tell what came of it, they are taken to be in effect.
    const over = overOnly(matter, stored);
    const both = stored && (matter || saved?.matter !== true) ? [...stored, ...over] : undefined;
    const ids = over.map((one) => one.thing.id);
    const exists = existing(saved, all, both);
    const view = matterOf({
      saved,
      now: settings,
      state: matter,
      things: bridges.flatMap((b) => things[b.id] ?? []).filter((thing) => !thing.hidden),
      over: ids,
      exists,
    });
    const changes = changesOf(saved, settings, all, both, matter && { over: ids, able: view.able });
    return {
      mine,
      things,
      changes,
      exists,
      matter: view,
      broken: new Map(changes.broken.map((b) => [b.id, b])),
      inHomeKit: both && countsByBridge(both),
    };
  }, [settings, data, saved, stored, matter]);

  // While a restart of Homebridge or a pairing is awaited, the page sees it happen.
  const awaited = awaits(derived.matter.phase);
  useEffect(() => {
    if (!awaited) {
      return;
    }
    const timer = setInterval(() => {
      if (!document.hidden) {
        void askMatter();
      }
    }, MATTER_MS);
    return () => clearInterval(timer);
  }, [awaited]);

  const homes: HomeView[] = bridges.map((bridge) => {
    const each = data[bridge.id];
    return {
      bridge,
      name: (each?.result?.ok && each.result.bridge.name) || bridge.name || `NamiBridge32 ${bridge.id}`,
      known: each,
      devices: each?.devices ?? [],
      things: derived.things[bridge.id] ?? [],
    };
  });

  const bridgeOf = (id: string) => (current.current.bridges ?? []).find((b) => b.id === id);
  const act: BridgeActions = {
    find: () => {
      void find();
      // and those that couldn't be reached get another try, but not those that turned a password down
      for (const bridge of current.current.bridges ?? []) {
        const result = known.current[bridge.id]?.result;
        if (result && !result.ok && !['password_wrong', 'password_needed', 'too_many_attempts'].includes(result.error)) {
          void ask(bridge.id, bridge);
        }
      }
    },
    look: (bridge, password) => ask(bridge.id, { host: bridge.host, password }, true),
    add: async (bridge, password) => {
      const had = known.current[bridge.id];
      const result = had?.result?.ok && had.password === password ? had.result : await ask(bridge.id, { host: bridge.host, password }, true);
      if (!result.ok) {
        return result;
      }
      const entry: BridgeSetting = { id: bridge.id, host: bridge.host, name: result.bridge.name || bridge.name, password };
      const next = addBridge(current.current, entry, result.devices);
      const count = thingsOf(result.devices, next).filter((thing) => !thing.hidden).length;
      apply(next, 'bridges', t.added(entry.name || bridge.id, count));
      requestAnimationFrame(() => document.getElementById(`nb-b-${bridge.id}`)?.focus());
      return result;
    },
    lookUp: async (host, password) => {
      let result: ReadResult;
      try {
        result = await api.read({ host, password });
      } catch {
        result = { ok: false, error: 'no_answer' };
      }
      if (!result.ok) {
        return result;
      }
      const bridge = { ...result.bridge, host: result.bridge.host || host };
      if ((current.current.bridges ?? []).some((b) => b.id === bridge.id)) {
        return 'added';
      }
      byHand.current.add(bridge.id);
      take(bridge.id, result, password);
      hear(bridge);
      return result;
    },
    retry: (id) => {
      const bridge = bridgeOf(id);
      if (bridge) {
        void ask(id, bridge);
      }
    },
    reach: async (id, change) => {
      const bridge = bridgeOf(id);
      if (!bridge) {
        return { ok: false, error: 'no_answer' };
      }
      const host = change.host ?? bridge.host;
      const password = 'password' in change ? change.password || undefined : bridge.password;
      const result = await ask(id, { host, password }, true);
      if (result.ok) {
        apply(updateBridge(current.current, id, { host, password: password ?? '', name: result.bridge.name || bridge.name }));
      }
      return result;
    },
    remove: (id) => {
      const bridge = bridgeOf(id);
      const name = homes.find((home) => home.bridge.id === id)?.name ?? id;
      if (bridge) {
        apply(removeBridge(current.current, id), 'bridges', t.removed(name));
      }
    },
  };

  const doSave = async () => {
    setSave({ kind: 'saving' });
    clearTimeout(pushing.current.timer);
    pushing.current.timer = undefined;
    const writing = current.current;
    try {
      await api.change(writing);
      await api.save();
      setSaved(writing);
      setNotes({});
      setSave({ kind: 'saved' });
      void askMatter();
    } catch (error) {
      setSave({ kind: 'failed', message: messageOf(error) });
    }
  };

  if (phase !== 'ready') {
    return (
      <div class="nb" data-theme={scheme} lang={t.lang}>
        {phase === 'loading' ? (
          <div role="status" aria-label={t.loading}>
            <Skeleton rows={2} />
          </div>
        ) : (
          <Alert title={t.loadFailed} live>
            <button type="button" class="n-pill n-gap" onClick={() => void load()}>
              {t.retry}
            </button>
          </Alert>
        )}
      </div>
    );
  }

  opened.current = openedWith(opened.current, derived.matter.phase, !!matter);
  const pointer = homes.length > 0 ? pointsTo(derived.matter, opened.current) : undefined;
  return (
    <div class="nb" data-theme={scheme} lang={t.lang}>
      {pointer && (
        <div class={pointer === 'pair' ? 'n-alert n-ag n-top' : 'n-alert n-aw n-top'}>
          <Icon name={pointer === 'pair' ? 'ok' : 'warn'} size={22} />
          <div class="n-tx">
            <b>{pointer === 'pair' ? t.matterToPair : t.blocked(derived.matter.own)}</b>
          </div>
          <button
            type="button"
            class="n-pill"
            onClick={() => {
              document.getElementById('nb-mt')?.scrollIntoView({ block: 'start' });
              document.getElementById('nb-matter')?.focus({ preventScroll: true });
            }}
          >
            {t.matterGo}
          </button>
        </div>
      )}
      <Bridges
        t={t}
        bridges={bridges}
        data={data}
        offers={heard.filter((b) => !derived.mine.has(b.id))}
        seen={Object.fromEntries(heard.filter((b) => derived.mine.has(b.id)).map((b) => [b.id, b]))}
        things={derived.things}
        saved={new Set((saved?.bridges ?? []).map((b) => b.id))}
        inHomeKit={derived.inHomeKit}
        finding={finding}
        searched={searched}
        now={now}
        note={notes.bridges}
        act={act}
      />
      {homes.length > 0 && (
        <Things
          t={t}
          homes={homes}
          settings={settings}
          exists={derived.exists}
          broken={derived.broken}
          now={now}
          note={notes.things}
          onEdit={(home, id, edit) => apply(editAccessory(current.current, home.devices, id, edit))}
          onMany={(ids, edit, said) =>
            apply(
              editMany(
                current.current,
                homes.map((home) => home.devices),
                ids,
                edit,
              ),
              'things',
              said(ids.length),
            )
          }
          onSplit={(home, ieee, split) => {
            const next = setSplit(current.current, ieee, split);
            apply(next);
            return thingsOf(home.devices, next).filter((thing) => thing.device === ieee);
          }}
          onAddNew={(on) =>
            apply(
              setAddNew(
                current.current,
                homes.map((home) => home.devices),
                on,
              ),
            )
          }
          hadHistory={saved?.history === true}
          onHistory={(on) => apply(setHistory(current.current, on))}
          matter={derived.matter}
          onMatter={(on) => apply(setMatter(current.current, on, saved, derived.matter.over > 0))}
        />
      )}
      <Save t={t} changes={derived.changes} state={save} onSave={() => void doSave()} onClose={() => api.close()} />
    </div>
  );
}
