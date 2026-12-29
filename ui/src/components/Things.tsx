// What will be in the Home app: every accessory of every bridge, a block per
// device, with the ways to find some of them and to change one or many.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { BridgeSetting, Settings, Show } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import { Icon, iconOf } from '../icons.js';
import type { Broken } from '../logic/changes.js';
import { countsInDark } from '../logic/dark.js';
import type { Edit } from '../logic/edit.js';
import { plainSwitches, suggestionsOf, type Suggestion } from '../logic/suggest.js';
import { blocksOf, columnsOf, countsOf, FILTERS, found, isClimate, passes, thingsIn, type Block, type Filter } from '../logic/view.js';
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

/** One line on what an accessory is, or on why it isn't in HomeKit. */
function describe(t: Strings, thing: Thing, things: Thing[]): string[] {
  if (thing.hidden === 'key') {
    const lamp = things.find((other) => other.id !== thing.id && other.type === 'light' && refId(other.power) === thing.id);
    return [t.outKey(lamp?.name ?? '')];
  }
  if (thing.hidden) {
    return [t.out[thing.hidden]];
  }
  switch (thing.type) {
    case 'light': {
      const what = thing.colour ? t.lightColour : thing.white ? t.lightWhite : thing.dimmer ? t.lightDim : t.kind.light;
      const key = refId(thing.power) !== thing.id ? things.find((other) => other.id === refId(thing.power)) : undefined;
      return key ? [what, t.switchedBy(key.name)] : [what];
    }
    case 'buttons':
      return [t.buttons(thing.buttons?.length ?? 1)];
    case 'sensor': {
      const what = t.list([...new Set((thing.readings ?? []).map((r) => t.readings[r.kind]))]);
      return countsInDark(thing) ? [what, t.onlyDarkShort] : [what];
    }
    default:
      return [t.kind[thing.type]];
  }
}

/** The same in a word or two, for a key on a plate. */
function describeKey(t: Strings, thing: Thing): string {
  return thing.hidden ? t.outShort[thing.hidden] : t.kind[thing.type];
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
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<string>();
  const [more, setMore] = useState(false);
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [turnedDown, setTurnedDown] = useState(declined);
  const [ref, columns] = useColumns();

  const all = homes.flatMap((home) => home.things);
  const counts = countsOf(all);
  const narrowed = filter !== 'all' || query.trim() !== '';
  const inHome = all.length - counts.out;
  const history = settings.history === true;

  const wanted = (home: HomeView, block: Block, thing: Thing) =>
    passes(thing, filter) && found(thing, block, query, [home.name, t.kind[thing.type], ...describe(t, thing, home.things)]);

  const lists = homes.map((home) => {
    const blocks = blocksOf(home.devices, home.things, t.lang);
    const shown = narrowed ? blocks.filter((block) => thingsIn(block).some((thing) => thing.id === open || wanted(home, block, thing))) : blocks;
    return { home, blocks, shown };
  });
  const listed = lists.flatMap(({ home, shown }) => shown.flatMap((block) => thingsIn(block).filter((thing) => !narrowed || wanted(home, block, thing))));
  const byId = new Map(all.map((thing) => [thing.id, thing]));
  const chosen = [...picked].map((id) => byId.get(id)).filter((thing): thing is Thing => !!thing);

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

  const renderBlock = (home: HomeView, block: Block) => {
    const miss = (thing: Thing) => narrowed && thing.id !== open && !wanted(home, block, thing);
    const editor = (thing: Thing) =>
      open === thing.id &&
      !selecting && (
        <Editor
          key={thing.id}
          t={t}
          id={`nb-e-${thing.id.replace(/\W/g, '-')}`}
          thing={thing}
          block={block}
          things={home.things}
          devices={home.devices}
          live={home.known?.result?.ok === true}
          old={home.known?.result?.ok ? home.known.result.old : undefined}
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
    const state = (thing: Thing) =>
      selecting
        ? { role: 'checkbox' as const, 'aria-checked': picked.has(thing.id) }
        : { 'aria-expanded': open === thing.id, 'aria-controls': `nb-e-${thing.id.replace(/\W/g, '-')}` };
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
            {block.keys.map((thing) => (
              <button
                key={thing.id}
                type="button"
                class={`n-key${thing.type === 'light' && !thing.hidden ? ' n-lit' : ''}${thing.hidden ? ' n-outk' : ''}${miss(thing) ? ' n-miss' : ''}`}
                {...state(thing)}
                onClick={() => press(thing)}
              >
                <i />
                <span class="n-kn">{thing.name}</span>
                <span class="n-ks">{describeKey(t, thing)}</span>
                {selecting && (
                  <span class="n-tck">
                    <Icon name="check" size={14} />
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        {openKey && editor(openKey)}
        {block.rows.map((thing) => (
          <>
            <button
              key={thing.id}
              type="button"
              class={`n-row n-line n-tiled${thing.hidden ? ' n-dim' : ''}${miss(thing) ? ' n-miss' : ''}`}
              {...state(thing)}
              onClick={() => press(thing)}
            >
              <span class={`n-tile${thing.type === 'light' && !thing.hidden ? ' n-lit' : ''}${thing.hidden ? ' n-away' : ''}`}>
                <Icon name={iconOf(thing)} />
              </span>
              <span class="n-tx">
                <span class="n-t1">{thing.name}</span>
                {describe(t, thing, home.things).map((line) => (
                  <span key={line} class="n-t2">
                    {line}
                  </span>
                ))}
                {!headed && block.device.ready === false && <span class="n-t2">{t.notReady}</span>}
              </span>
              {selecting ? (
                <span class="n-tck">
                  <Icon name="check" size={16} />
                </span>
              ) : (
                <Icon name="chevron" cls="n-chev" />
              )}
            </button>
            {editor(thing)}
          </>
        ))}
      </div>
    );
  };

  return (
    <section class="n-sec" aria-labelledby="nb-h-things" ref={ref}>
      <div class="n-head">
        <h2 class="n-h" id="nb-h-things">
          {t.things}
        </h2>
        <span class="n-lead">{t.willAppear(inHome)}</span>
      </div>

      {all.length > 0 && (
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
            {FILTERS.filter((each) => each === 'all' || counts[each] > 0).map((each) => (
              <button key={each} type="button" class="n-pill" aria-pressed={filter === each} onClick={() => setFilter(each)}>
                {t.filter[each]}
                {each !== 'all' && <span class="n-cnt">{counts[each]}</span>}
              </button>
            ))}
            <span class="n-sp" />
            {!selecting && (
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
            setFilter('switch');
            setQuery('');
            select(true, rest.map((thing) => thing.id));
          }}
        />
      )}

      {bulk}

      {lists.map(({ home, shown }) => {
        const old = home.known?.devices && home.known.at !== undefined;
        const reading = !home.known?.result;
        const headed = homes.length > 1 || old || home.devices.length === 0;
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
                <span class="n-grow" />
                <Icon name="chevron" size={20} cls="n-chev" />
              </button>
            )}
            {!isFolded &&
              (reading ? (
                <Skeleton rows={3} />
              ) : home.devices.length === 0 ? (
                <p class="n-note">{home.known?.result?.ok ? t.nothingForHome : t.nothingKnown}</p>
              ) : home.things.length === 0 ? (
                <p class="n-note">{t.nothingForHome}</p>
              ) : (
                <div class="n-cols">
                  {columnsOf(shown, columns).map((column, index) => (
                    <div key={index} class="n-col">
                      {column.map((block) => renderBlock(home, block))}
                    </div>
                  ))}
                </div>
              ))}
          </div>
        );
      })}

      {narrowed && listed.length === 0 && (
        <div class="n-card n-empty" role="status">
          <b>{t.noMatch}</b>
          <button
            type="button"
            class="n-pill"
            onClick={() => {
              setQuery('');
              setFilter('all');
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
              <span class={show === 'light' ? 'n-tile n-lit' : 'n-tile'}>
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
