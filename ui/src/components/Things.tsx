// Everything on every bridge: how each is now, whether it is in the Home app,
// and the ways to find some of them and to change one or many. As cards, a
// device each, or as a list, a line for each accessory; what is searched for,
// selected or open stays as it is between the two.
import type { RefObject } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { Settings } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import { Icon } from '../icons.js';
import type { Broken } from '../logic/changes.js';
import type { Edit } from '../logic/edit.js';
import type { MatterView } from '../logic/matter.js';
import { kindOf, notesOf } from '../logic/say.js';
import { plainSwitches, suggestionsOf } from '../logic/suggest.js';
import {
  blocksOf,
  columnsOf,
  countsOf,
  FILTERS,
  found,
  foundDevice,
  isClimate,
  linesIn,
  namesOnBridge,
  passes,
  thingsIn,
  VIEWS,
  type Block,
  type Filter,
  type View,
} from '../logic/view.js';
import { declined, decline, keepView, lastView } from '../prefs.js';
import type { Note } from '../state.js';
import type { Strings } from '../strings.js';
import { Said, Segments, Skeleton, Switch } from './bits.js';
import { agoText } from './Bridges.js';
import { Bulk } from './Bulk.js';
import { CardBlock } from './Cards.js';
import { Hint } from './Hint.js';
import { Matter } from './Matter.js';
import type { HomeView, Listed, Shared } from './parts.js';
import { RowBlock } from './Rows.js';

export type { HomeView } from './parts.js';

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
  matter: MatterView;
  onMatter: (on: boolean) => void;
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

export function Things({ t, homes, settings, exists, broken, now, note, onEdit, onMany, onSplit, onAddNew, hadHistory, onHistory, matter, onMatter }: Props) {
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
  const [view, setView] = useState<View>(lastView);
  const [ref, columns] = useColumns();

  const all = homes.flatMap((home) => home.things);
  const narrowed = filter !== 'all' || query.trim() !== '';
  const inHome = all.filter((thing) => !thing.hidden).length;
  const history = settings.history === true;
  const at = Date.now();

  const lists = homes.map((home): Listed & { blocks: Block[] } => {
    const blocks = blocksOf(home.devices, home.things, t.lang);
    const names = namesOnBridge(home.devices, settings);
    const over = new Map(blocks.filter((block) => thingsIn(block).length > 1).flatMap((block) => thingsIn(block).map((thing) => [thing.id, block.name])));
    /** What the bridge calls a thing, where neither its name here nor its device's over it says so. */
    const alias = (thing: Thing) => {
      const name = names.get(thing.id);
      return name !== thing.name && name !== over.get(thing.id) ? name : undefined;
    };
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
  const toggle = (id: string) =>
    setPicked((was) => {
      const next = new Set(was);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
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

  const shared: Shared = {
    t,
    settings,
    exists,
    broken,
    at,
    query,
    narrowed,
    selecting,
    picked,
    open,
    more,
    onMore: setMore,
    onOpen: setOpen,
    onPress: press,
    onTick: (home, thing, visible) => {
      keep([thing.id]);
      onEdit(home, thing.id, { visible });
    },
    onEdit,
    onSplit,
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

  return (
    <section class="n-sec" aria-labelledby="nb-h-things" ref={ref}>
      <div class="n-head">
        <h2 class="n-h" id="nb-h-things">
          {t.things}
        </h2>
        <span class="n-lead">{t.ticked(inHome)}</span>
        {(all.length > 0 || bare > 0) && (
          <Segments
            cls="n-view"
            label={t.viewAs}
            value={view}
            options={VIEWS.map((each) => ({ value: each, text: t.view[each], icon: each }))}
            onChange={(next) => {
              setView(next);
              keepView(next);
            }}
          />
        )}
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
                  {view === 'list'
                    ? columnsOf(shown, columns, linesIn).map((column, index) => (
                        <div key={index} class="n-col n-card n-list" role="list">
                          {column.map((block) => (
                            <RowBlock key={block.device.ieee} shared={shared} list={list} block={block} />
                          ))}
                        </div>
                      ))
                    : columnsOf(shown, columns).map((column, index) => (
                        <div key={index} class="n-col">
                          {column.map((block) => (
                            <CardBlock key={block.device.ieee} shared={shared} list={list} block={block} />
                          ))}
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
            {history && matter.wanted && <p class="n-hint n-pad">{t.historyMatter}</p>}
          </div>
        )}
        <Matter t={t} view={matter} onSet={onMatter} />
      </div>
    </section>
  );
}
