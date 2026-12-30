// Everything on every bridge, a block per device: how each is now, whether it
// is in the Home app, and the ways to find some of them and to change one or
// many.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { BridgeSetting, Settings, Show } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import { Icon, iconOf } from '../icons.js';
import type { Broken } from '../logic/changes.js';
import { countsInDark } from '../logic/dark.js';
import type { Edit } from '../logic/edit.js';
import { nowOf } from '../logic/now.js';
import { kindOf, sayOf, type Said as State } from '../logic/say.js';
import { plainSwitches, suggestionsOf, type Suggestion } from '../logic/suggest.js';
import {
  blocksOf,
  columnsOf,
  countsOf,
  FILTERS,
  found,
  foundDevice,
  isClimate,
  namesOnBridge,
  passes,
  thingsIn,
  type Block,
  type Filter,
} from '../logic/view.js';
import { declined, decline } from '../prefs.js';
import type { Known, Note } from '../state.js';
import type { Strings } from '../strings.js';
import { Alert, Said, Skeleton, Switch } from './bits.js';
import { agoText } from './Bridges.js';
import { Editor } from './Editor.js';

/** A bridge of the settings with what it has. */
export interface HomeView {
  bridge: BridgeSetting;
  name: string;
  known: Known | undefined;
  devices: WireDevice[];
  things: Thing[];
}

interface Props {
  t: Strings;
  homes: HomeView[];
  settings: Settings;
  /** Accessories HomeKit has by now, as it has them. */
  exists: ReadonlyMap<string, Thing>;
  broken: ReadonlyMap<string, Broken>;
  now: number;
  note?: Note;
  onEdit: (home: HomeView, id: string, edit: Edit) => void;
  onMany: (ids: string[], edit: Edit, said: (n: number) => string) => void;
  /** Gives back the things the device has after it. */
  onSplit: (home: HomeView, ieee: string, split: boolean) => Thing[];
  onAddNew: (on: boolean) => void;
  /** A history was kept by the settings as they were saved. */
  hadHistory: boolean;
  onHistory: (on: boolean) => void;
}

const SHOWS: readonly Show[] = ['light', 'switch', 'outlet', 'fan', 'motion', 'occupancy'];

/** What a thing is shown as now, in the words of its choices. */
function shownAs(thing: Thing): Show | undefined {
  if (thing.type === 'sensor') {
    return thing.readings?.find((r) => r.kind === 'motion' || r.kind === 'occupancy')?.kind as Show | undefined;
  }
  return thing.choices.includes(thing.type as Show) ? (thing.type as Show) : undefined;
}

const refId = (ref: { dev: string; ep: number } | undefined) => (ref ? `${ref.dev}/${ref.ep}` : '');

/** What else the list says of it that stays as it is whatever the device does. */
function notesOf(t: Strings, thing: Thing, things: Thing[]): string[] {
  const notes: string[] = [];
  if (thing.hidden === 'key') {
    const lamp = things.find((other) => other.id !== thing.id && other.type === 'light' && refId(other.power) === thing.id);
    notes.push(t.outKey(lamp?.name ?? ''));
  }
  if (thing.type === 'light' && refId(thing.power) !== thing.id) {
    const key = things.find((other) => other.id === refId(thing.power));
    if (key) {
      notes.push(t.switchedBy(key.name));
    }
  }
  if (countsInDark(thing)) {
    notes.push(t.onlyDarkShort);
  }
  return notes;
}

/**
 * The line under a name: how it is now, after its kind where that is chosen on
 * this page. Without `state` nobody knows how anything is, and only what it is
 * is left to say.
 */
function Line({ t, thing, state, kind, cls }: { t: Strings; thing: Thing; state: State | undefined; kind: string; cls: string }) {
  const named = thing.type !== 'sensor' && thing.type !== 'curtain';
  if (!state?.text) {
    return <span class={cls}>{kind}</span>;
  }
  return (
    <span class={cls}>
      {named && kind + t.kindSep}
      {state.bad ? <b class="n-ill">{state.text}</b> : state.text}
    </span>
  );
}

/**
 * In the Home app or not. A tick, and no switch: the bridge's own page has a
 * lamp's power switch in its rows, and one here would be taken for that.
 * `still`: only shown, while the row itself is being selected.
 */
function Tick({ t, thing, still, onChange }: { t: Strings; thing: Thing; still?: boolean; onChange?: (inHome: boolean) => void }) {
  const inHome = !thing.hidden;
  const box = (
    <span class={`n-box${inHome ? ' n-on' : ''}${still ? ' n-still' : ''}`} aria-hidden="true">
      <Icon name="check" size={16} />
    </span>
  );
  return still ? (
    box
  ) : (
    <button type="button" class="n-tick" role="checkbox" aria-checked={inHome} aria-label={t.inHomeOf(thing.name)} onClick={() => onChange?.(!inHome)}>
      {box}
    </button>
  );
}

function useColumns(): [RefObject<HTMLElement | null>, number] {
  const ref = useRef<HTMLElement>(null);
  const [count, setCount] = useState(1);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => setCount(node.clientWidth >= 1020 ? 3 : node.clientWidth >= 680 ? 2 : 1));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, count];
}

export function Things({ t, homes, settings, exists, broken, now, note, onEdit, onMany, onSplit, onAddNew, hadHistory, onHistory }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  // What was ticked while only the unticked are listed stays in sight, to be taken back.
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<string>();
  const [more, setMore] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [turnedDown, setTurnedDown] = useState(declined);
  const [ref, columns] = useColumns();

  const all = homes.flatMap((home) => home.things);
  const narrowed = filter !== 'all' || query.trim() !== '';
  const inHome = all.filter((thing) => !thing.hidden).length;
  const history = settings.history === true;
  const at = Date.now();

  const lists = homes.map((home) => {
    const blocks = blocksOf(home.devices, home.things, t.lang);
    const names = namesOnBridge(home.devices, settings);
    /** What the bridge calls a thing, where that isn't its name here. */
    const alias = (thing: Thing) => (names.get(thing.id) && names.get(thing.id) !== thing.name ? names.get(thing.id) : undefined);
    // Only what a thing is: a search that went by how it is now would change under the hand
    const wanted = (block: Block, thing: Thing) =>
      (passes(thing, filter) || kept.has(thing.id)) &&
      found(thing, block, query, [home.name, kindOf(t, thing), ...notesOf(t, thing, home.things), alias(thing) ?? '']);
    const wantedBare = (block: Block) =>
      (filter === 'all' || filter === 'out') && foundDevice(block, query, [home.name, block.none ? t.bare[block.none] : '']);
    const shown = narrowed
      ? blocks.filter((block) => (block.none ? wantedBare(block) : thingsIn(block).some((thing) => thing.id === open || wanted(block, thing))))
      : blocks;
    return { home, blocks, shown, alias, wanted };
  });
  const bare = lists.reduce((sum, { blocks }) => sum + blocks.filter((block) => block.none).length, 0);
  const counts = countsOf(all, bare);
  const listed = lists.flatMap(({ shown, wanted }) => shown.flatMap((block) => thingsIn(block).filter((thing) => !narrowed || wanted(block, thing))));
  const byId = new Map(all.map((thing) => [thing.id, thing]));
  const chosen = [...picked].map((id) => byId.get(id)).filter((thing): thing is Thing => !!thing);

  const narrow = (next: Filter) => {
    setFilter(next);
    setKept(new Set());
  };
  const keep = (ids: string[]) => {
    if (filter === 'out') {
      setKept(new Set([...kept, ...ids]));
    }
  };
  const select = (on: boolean, ids: string[] = []) => {
    setSelecting(on);
    setPicked(new Set(ids));
    setOpen(undefined);
  };
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) {
      next.add(id);
    }
    setPicked(next);
  };
  const press = (thing: Thing) => {
    if (selecting) {
      toggle(thing.id);
    } else {
      setOpen(open === thing.id ? undefined : thing.id);
      setMore(false);
    }
  };
  const many = (ids: string[], edit: Edit, said: (n: number) => string) => {
    keep(ids);
    onMany(ids, edit, said);
    select(false);
  };

  const bulk = selecting && (
    <Bulk
      t={t}
      chosen={chosen}
      listed={listed}
      exists={exists}
      onAll={() => setPicked(new Set([...picked, ...listed.map((thing) => thing.id)]))}
      onNone={() => setPicked(new Set())}
      onDone={() => select(false)}
      onMany={many}
    />
  );

  const suggestions = selecting ? [] : suggestionsOf(all, settings, turnedDown);
  const plain = plainSwitches(all, settings).filter((thing) => !turnedDown.has(thing.id));
  const suggested = new Set(suggestions.flatMap((s) => s.ids));
  const rest = plain.filter((thing) => !suggested.has(thing.id));

  const renderBlock = ({ home, alias, wanted }: (typeof lists)[number], block: Block) => {
    // How things are is only known from a bridge that answers
    const live = home.known?.result?.ok ? home.known.home : undefined;
    const stateOf = (thing: Thing) => live && sayOf(t, thing, nowOf(thing, live), at);
    const domId = (thing: Thing) => `nb-e-${thing.id.replace(/\W/g, '-')}`;
    const miss = (thing: Thing) => narrowed && thing.id !== open && !wanted(block, thing);
    const leaves = (thing: Thing) => broken.get(thing.id)?.why === 'gone';
    const tick = (thing: Thing) => (
      <Tick
        t={t}
        thing={thing}
        still={selecting}
        onChange={(visible) => {
          keep([thing.id]);
          onEdit(home, thing.id, { visible });
        }}
      />
    );
    const editor = (thing: Thing) =>
      open === thing.id &&
      !selecting && (
        <Editor
          key={thing.id}
          t={t}
          id={domId(thing)}
          thing={thing}
          block={block}
          things={home.things}
          devices={home.devices}
          home={live}
          settings={settings}
          was={exists.get(thing.id)}
          broken={broken}
          more={more}
          onMore={setMore}
          onEdit={(edit) => onEdit(home, thing.id, edit)}
          onSplit={(split) => {
            const after = onSplit(home, block.device.ieee, split);
            setOpen(after[0]?.id);
          }}
        />
      );
    /** The row or key itself: it opens its editor, or is one of those selected. */
    const hit = (thing: Thing, cls: string, children: ComponentChildren) =>
      selecting ? (
        <button type="button" class={cls} role="checkbox" aria-checked={picked.has(thing.id)} onClick={() => press(thing)}>
          {children}
        </button>
      ) : (
        <button type="button" class={cls} aria-expanded={open === thing.id} aria-controls={domId(thing)} onClick={() => press(thing)}>
          {children}
        </button>
      );

    if (block.none) {
      return (
        <div key={block.device.ieee} class="n-card n-blk">
          <div class="n-row n-out">
            <span class="n-box n-no" aria-hidden="true" />
            <span class="n-tile n-unk">
              <Icon name="device" />
            </span>
            <span class="n-tx">
              <span class="n-t1">{block.name}</span>
              <span class="n-t2">{t.bare[block.none]}</span>
            </span>
          </div>
        </div>
      );
    }

    const headed = block.keys.length > 0 || block.rows.length > 1;
    const openKey = block.keys.find((thing) => thing.id === open);
    const count = block.keys.length;
    const across = count <= 4 ? count : count <= 6 ? 3 : 4;

    return (
      <div
        key={block.device.ieee}
        class="n-card n-blk"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open && thingsIn(block).some((thing) => thing.id === open)) {
            // back to the row it came from: what had the focus may be gone in a moment
            event.currentTarget.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
            setOpen(undefined);
          }
        }}
      >
        {headed && (
          <div class="n-blkh">
            <span>{block.name}</span>
            {block.device.ready === false && <small>{t.notReady}</small>}
          </div>
        )}
        {count > 0 && (
          <div class={count >= 3 ? 'n-plate n-many' : 'n-plate'} style={`--n:${across}`}>
            {block.keys.map((thing) => {
              const state = stateOf(thing);
              const cls = `n-key${state?.lit ? ' n-lit' : ''}${state && !state.unknown ? '' : ' n-unk'}${thing.hidden ? ' n-out' : ''}${miss(thing) ? ' n-miss' : ''}${open === thing.id ? ' n-open' : ''}`;
              const face = (
                <>
                  <i />
                  <span class="n-kn">{thing.name}</span>
                  {alias(thing) && <span class="n-aka">{t.onBridge(alias(thing)!)}</span>}
                  <Line t={t} thing={thing} state={state} kind={thing.hidden === 'key' ? t.lampKey : t.kind[thing.type]} cls="n-ks" />
                </>
              );
              return (
                <div key={thing.id} class={cls + (picked.has(thing.id) ? ' n-picked' : '')}>
                  {hit(
                    thing,
                    'n-face',
                    <>
                      {face}
                      {selecting && tick(thing)}
                      {selecting && (
                        <span class="n-tck">
                          <Icon name="check" size={14} />
                        </span>
                      )}
                    </>,
                  )}
                  {!selecting && tick(thing)}
                </div>
              );
            })}
          </div>
        )}
        {block.keys.filter(leaves).map((thing) => (
          <p key={thing.id} class="n-leave" role="status">
            <Icon name="warn" size={18} />
            {t.leavingOf(thing.name)}
          </p>
        ))}
        {openKey && editor(openKey)}
        {block.rows.map((thing) => {
          const state = stateOf(thing);
          const face = (
            <>
              <span class={`n-tile${state?.lit ? ' n-lit' : ''}${state && !state.unknown ? '' : ' n-unk'}`}>
                <Icon name={iconOf(thing)} />
              </span>
              <span class="n-tx">
                <span class="n-t1">{thing.name}</span>
                <Line t={t} thing={thing} state={state} kind={kindOf(t, thing)} cls="n-t2" />
                {notesOf(t, thing, home.things).map((line) => (
                  <span key={line} class="n-t2">
                    {line}
                  </span>
                ))}
                {!headed && block.device.ready === false && <span class="n-t2">{t.notReady}</span>}
                {state?.battery && <b class="n-aka n-ill">{state.battery}</b>}
                {alias(thing) && <span class="n-aka">{t.onBridge(alias(thing)!)}</span>}
              </span>
            </>
          );
          return (
            <div key={thing.id} class={`n-line n-acc${thing.hidden ? ' n-out' : ''}${miss(thing) ? ' n-miss' : ''}`}>
              {selecting ? (
                hit(
                  thing,
                  'n-row',
                  <>
                    {tick(thing)}
                    {face}
                    <span class="n-tck">
                      <Icon name="check" size={16} />
                    </span>
                  </>,
                )
              ) : (
                <div class="n-row n-pre">
                  {tick(thing)}
                  {hit(
                    thing,
                    'n-hit',
                    <>
                      {face}
                      <Icon name="chevron" cls="n-chev" />
                    </>,
                  )}
                </div>
              )}
              {leaves(thing) && (
                <p class="n-leave" role="status">
                  <Icon name="warn" size={18} />
                  {t.leaving}
                </p>
              )}
              {editor(thing)}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <section class="n-sec" aria-labelledby="nb-h-things" ref={ref}>
      <div class="n-head">
        <h2 class="n-h" id="nb-h-things">
          {t.things}
        </h2>
        <span class="n-lead">{t.ticked(inHome)}</span>
      </div>

      {(all.length > 0 || bare > 0) && (
        <div class="n-tools">
          <div class="n-search">
            <Icon name="search" size={22} />
            <input
              class="n-in"
              type="search"
              value={query}
              placeholder={t.search}
              aria-label={t.search}
              autocomplete="off"
              autocorrect="off"
              spellcheck={false}
              enterkeyhint="search"
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            {query && (
              <button type="button" class="n-ib" aria-label={t.clearSearch} onClick={() => setQuery('')}>
                <Icon name="x" size={20} />
              </button>
            )}
          </div>
          <div class="n-chips" role="group" aria-label={t.filterBy}>
            {FILTERS.filter((each) => each === 'all' || counts[each] > 0 || each === filter).map((each) => (
              <button key={each} type="button" class="n-pill" aria-pressed={filter === each} onClick={() => narrow(each)}>
                {t.filter[each]}
                {each !== 'all' && <span class="n-cnt">{counts[each]}</span>}
              </button>
            ))}
            <span class="n-sp" />
            {!selecting && all.length > 0 && (
              <button type="button" class="n-pill" onClick={() => select(true)}>
                {t.selectSeveral}
              </button>
            )}
          </div>
        </div>
      )}

      {note && (
        <div class="n-gap">
          <Said t={t} text={note.text} undo={note.undo} />
        </div>
      )}

      {(suggestions.length > 0 || rest.length >= 3) && !selecting && !narrowed && (
        <Hint
          t={t}
          suggestions={suggestions}
          rest={rest}
          byId={byId}
          exists={exists}
          onApply={(ids, show) => onMany(ids, { show }, (n) => t.nowShownAs(n, show))}
          onDecline={(ids) => {
            decline(ids);
            setTurnedDown(declined());
          }}
          onPick={() => {
            narrow('switch');
            setQuery('');
            select(true, rest.map((thing) => thing.id));
          }}
        />
      )}

      {bulk}

      {lists.map((list) => {
        const { home, shown } = list;
        const old = home.known?.devices && home.known.at !== undefined;
        const reading = !home.known?.result;
        const said = home.known?.result?.ok && home.known.result.state !== 'online' ? home.known.result.state : undefined;
        const headed = homes.length > 1 || old || !!said || home.devices.length === 0;
        const isFolded = folded.has(home.bridge.id);
        if (narrowed && shown.length === 0) {
          return null;
        }
        return (
          <div key={home.bridge.id} class="n-home">
            {headed && (
              <button
                type="button"
                class="n-homeh"
                aria-expanded={!isFolded}
                aria-label={t.fold(home.name)}
                onClick={() => {
                  const next = new Set(folded);
                  if (!next.delete(home.bridge.id)) {
                    next.add(home.bridge.id);
                  }
                  setFolded(next);
                }}
              >
                <b>{home.name}</b>
                <span>{home.things.filter((thing) => !thing.hidden).length}</span>
                {old && <span class="n-old">{t.asOf(agoText(t, home.known!.at!, now))}</span>}
                {said && <span class="n-old n-w">{t.state[said] ?? t.stateOther(said)}</span>}
                <span class="n-grow" />
                <Icon name="chevron" size={20} cls="n-chev" />
              </button>
            )}
            {!isFolded &&
              (reading ? (
                <Skeleton rows={3} />
              ) : home.devices.length === 0 ? (
                <p class="n-note">{home.known?.result?.ok ? t.nothingForHome : t.nothingKnown}</p>
              ) : (
                <div class="n-cols">
                  {columnsOf(shown, columns).map((column, index) => (
                    <div key={index} class="n-col">
                      {column.map((block) => renderBlock(list, block))}
                    </div>
                  ))}
                </div>
              ))}
          </div>
        );
      })}

      {narrowed && lists.every(({ shown }) => shown.length === 0) && (
        <div class="n-card n-empty" role="status">
          <b>{t.noMatch}</b>
          <button
            type="button"
            class="n-pill"
            onClick={() => {
              setQuery('');
              narrow('all');
            }}
          >
            {t.clearFilters}
          </button>
        </div>
      )}

      {selecting && listed.length > 8 && bulk}

      <div class="n-card n-newdev">
        <div class="n-line">
          <div class="n-f">
            <span class="n-fl">
              {t.addNew}
              <small>{settings.addNew === false ? t.addNewOff : t.addNewOn}</small>
            </span>
            <Switch on={settings.addNew !== false} label={t.addNew} disabled={homes.some((home) => !home.known?.devices)} onChange={onAddNew} />
          </div>
          {homes.some((home) => home.known?.result && !home.known.devices) && <p class="n-hint n-pad">{t.addNewBlocked}</p>}
        </div>
        {(history || all.some(isClimate)) && (
          <div class="n-line">
            <div class="n-f">
              <span class="n-fl">
                {t.history}
                <small>{t.historyHelp}</small>
              </span>
              <Switch on={history} label={t.history} onChange={onHistory} />
            </div>
            {hadHistory && !history && (
              <p class="n-hint n-pad" role="status">
                {t.historyKept}
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** What can be done to all that is selected. Each button says how many it would change. */
function Bulk({
  t,
  chosen,
  listed,
  exists,
  onAll,
  onNone,
  onDone,
  onMany,
}: {
  t: Strings;
  chosen: Thing[];
  listed: Thing[];
  exists: ReadonlyMap<string, Thing>;
  onAll: () => void;
  onNone: () => void;
  onDone: () => void;
  onMany: (ids: string[], edit: Edit, said: (n: number) => string) => void;
}) {
  const ids = (things: Thing[]) => things.map((thing) => thing.id);
  const kinds = SHOWS.map((show) => ({
    show,
    offered: chosen.some((thing) => thing.choices.includes(show)),
    things: chosen.filter((thing) => thing.choices.includes(show) && shownAs(thing) !== show),
  })).filter((kind) => kind.offered);
  const inHome = chosen.filter((thing) => !thing.hidden);
  const out = chosen.filter((thing) => thing.hidden);
  const known = chosen.filter((thing) => exists.has(thing.id)).length;
  const unpicked = listed.filter((thing) => !chosen.includes(thing)).length;

  return (
    <div class="n-bulk" role="group" aria-label={t.selectSeveral}>
      <div class="n-bulkrow">
        <b role="status">{chosen.length > 0 ? t.selected(chosen.length) : t.tapToSelect}</b>
        {unpicked > 0 && (
          <button type="button" class="n-pill" onClick={onAll}>
            {t.selectAll(listed.length)}
          </button>
        )}
        {chosen.length > 0 && (
          <button type="button" class="n-pill" onClick={onNone}>
            {t.clear}
          </button>
        )}
        <span class="n-grow" />
        <button type="button" class="n-pill" onClick={onDone}>
          {t.done}
        </button>
      </div>
      {chosen.length > 0 && (
        <div class="n-bulkrow">
          {kinds.length > 0 && <span>{t.makeThem}</span>}
          {kinds.map(({ show, things }) => (
            <button
              key={show}
              type="button"
              class="n-pill"
              disabled={things.length === 0}
              onClick={() => onMany(ids(things), { show }, (n) => t.nowShownAs(n, show))}
            >
              {t.show[show]}
              <span class="n-cnt">{things.length}</span>
            </button>
          ))}
          <span class="n-grow" />
          {inHome.length > 0 && (
            <button type="button" class="n-pill" onClick={() => onMany(ids(inHome), { visible: false }, t.nowOut)}>
              {t.leaveOut}
              <span class="n-cnt">{inHome.length}</span>
            </button>
          )}
          {out.length > 0 && (
            <button type="button" class="n-pill" onClick={() => onMany(ids(out), { visible: true }, t.nowIn)}>
              {t.putIn}
              <span class="n-cnt">{out.length}</span>
            </button>
          )}
        </div>
      )}
      {known > 0 && (
        <Alert kind="warn">{t.selectedExist(known)}</Alert>
      )}
    </div>
  );
}

/** An offer: switches whose names sound like lamps, to be shown as lights at one go. */
function Hint({
  t,
  suggestions,
  rest,
  byId,
  exists,
  onApply,
  onDecline,
  onPick,
}: {
  t: Strings;
  suggestions: Suggestion[];
  /** Plain switches whose names don't tell. */
  rest: Thing[];
  byId: ReadonlyMap<string, Thing>;
  exists: ReadonlyMap<string, Thing>;
  onApply: (ids: string[], show: Show) => void;
  onDecline: (ids: string[]) => void;
  onPick: () => void;
}) {
  const [open, setOpen] = useState('');
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  return (
    <div class="n-card n-offer">
      {suggestions.map(({ show, ids }) => {
        const taken = ids.filter((id) => !left.has(id));
        const known = taken.filter((id) => exists.has(id)).length;
        return (
          <div key={show} class="n-line">
            <div class="n-row">
              <span class="n-tile">
                <Icon name={show} />
              </span>
              <span class="n-tx">
                <span class="n-t1">{t.namedLike(ids.length, show)}</span>
                <span class="n-t2">{show === 'light' ? t.namedLikeWhy : t.namedLikeFanWhy}</span>
              </span>
            </div>
            {open === show && (
              <div class="n-pick">
                {ids.map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="checkbox"
                    aria-checked={!left.has(id)}
                    onClick={() => {
                      const next = new Set(left);
                      if (!next.delete(id)) {
                        next.add(id);
                      }
                      setLeft(next);
                    }}
                  >
                    <span class="n-tck">
                      <Icon name="check" size={16} />
                    </span>
                    <span>{byId.get(id)?.name}</span>
                  </button>
                ))}
              </div>
            )}
            {known > 0 && <Alert kind="warn">{t.someExist(known)}</Alert>}
            <div class="n-offerb">
              <button type="button" class="n-pill n-pri" disabled={taken.length === 0} onClick={() => onApply(taken, show)}>
                {t.showThemAs(taken.length, show)}
              </button>
              <button type="button" class="n-pill" aria-expanded={open === show} onClick={() => setOpen(open === show ? '' : show)}>
                {t.seeWhich}
              </button>
              <button type="button" class="n-pill" onClick={() => onDecline(ids)}>
                {t.noThanks}
              </button>
            </div>
          </div>
        );
      })}
      {rest.length >= 3 &&
        (suggestions.length > 0 ? (
          <div class="n-more2 n-line">
            <span>{t.moreSwitches(rest.length)}</span>
            <button type="button" class="n-pill" onClick={onPick}>
              {t.pickLights}
            </button>
          </div>
        ) : (
          <div class="n-line">
            <div class="n-row">
              <span class="n-tile">
                <Icon name="switch" />
              </span>
              <span class="n-tx">
                <span class="n-t1">{t.moreSwitchesOnly(rest.length)}</span>
                <span class="n-t2">{t.namedLikeWhy}</span>
              </span>
            </div>
            <div class="n-offerb">
              <button type="button" class="n-pill n-pri" onClick={onPick}>
                {t.pickLights}
              </button>
              <button type="button" class="n-pill" onClick={() => onDecline(rest.map((thing) => thing.id))}>
                {t.noThanks}
              </button>
            </div>
          </div>
        ))}
    </div>
  );
}
