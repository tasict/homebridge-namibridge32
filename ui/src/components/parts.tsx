// What a card and a line of the list are both made of: the tick for the Home
// app, the words for how a thing is now, and what opens under it. Whatever
// somebody does is kept by the section, so the two views can be changed
// between without losing any of it.
import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';

import type { BridgeSetting, Settings } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import { Icon } from '../icons.js';
import type { Broken } from '../logic/changes.js';
import type { Edit } from '../logic/edit.js';
import { nowOf } from '../logic/now.js';
import { sayOf, type Said as State } from '../logic/say.js';
import { thingsIn, type Block } from '../logic/view.js';
import type { Known } from '../state.js';
import type { Strings } from '../strings.js';
import { Editor } from './Editor.js';

/** A bridge of the settings with what it has. */
export interface HomeView {
  bridge: BridgeSetting;
  name: string;
  known: Known | undefined;
  devices: WireDevice[];
  things: Thing[];
}

/** A bridge's devices as they are listed now. */
export interface Listed {
  home: HomeView;
  /** Those the search and the filter leave. */
  shown: Block[];
  /** What the bridge calls a thing, where that isn't its name here. */
  alias: (thing: Thing) => string | undefined;
  wanted: (block: Block, thing: Thing) => boolean;
}

/** What the section knows, and every block is told. */
export interface Shared {
  t: Strings;
  settings: Settings;
  /** Accessories HomeKit has by now, as it has them. */
  exists: ReadonlyMap<string, Thing>;
  broken: ReadonlyMap<string, Broken>;
  at: number;
  query: string;
  /** Searched or filtered: not everything is listed. */
  narrowed: boolean;
  selecting: boolean;
  picked: ReadonlySet<string>;
  open: string | undefined;
  more: boolean;
  onMore: (open: boolean) => void;
  onOpen: (id: string | undefined) => void;
  /** A row or key was pressed: it opens, or is one more of those selected. */
  onPress: (thing: Thing) => void;
  onTick: (home: HomeView, thing: Thing, inHome: boolean) => void;
  onEdit: (home: HomeView, id: string, edit: Edit) => void;
  /** Gives back the things the device has after it. */
  onSplit: (home: HomeView, ieee: string, split: boolean) => Thing[];
}

export interface BlockProps {
  shared: Shared;
  list: Listed;
  block: Block;
}

/**
 * How a thing is now, after its kind where that is chosen on this page.
 * Without `state` nobody knows how anything is, and only what it is is left
 * to say.
 */
export function Line({ t, thing, state, kind, cls, brief }: { t: Strings; thing: Thing; state: State | undefined; kind: string; cls?: string; brief?: boolean }) {
  // `brief`: where there is little room, what is wrong goes before what it is
  const named = thing.type !== 'sensor' && thing.type !== 'curtain' && !(brief && state?.bad);
  if (!state?.text) {
    return <span class={cls}>{kind}</span>;
  }
  const text = (brief && state.brief) || state.text;
  return (
    <span class={cls}>
      {named && kind + t.kindSep}
      {state.bad ? <b class="n-ill">{text}</b> : text}
    </span>
  );
}

/** Everything a card says under a name, a line each. The list has it in what opens under a line. */
export function Facts({
  t,
  thing,
  state,
  kind,
  notes,
  alias,
}: {
  t: Strings;
  thing: Thing;
  state: State | undefined;
  kind: string;
  notes: string[];
  alias: string | undefined;
}) {
  return (
    <>
      <Line t={t} thing={thing} state={state} kind={kind} cls="n-t2" />
      {notes.map((line) => (
        <span key={line} class="n-t2">
          {line}
        </span>
      ))}
      {state?.battery && <b class="n-aka n-ill">{state.battery}</b>}
      {alias && <span class="n-aka">{t.onBridge(alias)}</span>}
    </>
  );
}

/**
 * In the Home app or not. A tick, and no switch: the bridge's own page has a
 * lamp's power switch in its rows, and one here would be taken for that.
 * `still`: only shown, while the row itself is being selected.
 */
export function Tick({ t, thing, still, onChange }: { t: Strings; thing: Thing; still?: boolean; onChange?: (inHome: boolean) => void }) {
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

/** What the things of one device are shown with, whichever way they are laid out. */
export function partsOf({ t, settings, exists, broken, at, narrowed, selecting, picked, open, more, onMore, onOpen, onPress, onTick, onEdit, onSplit }: Shared, { home, wanted }: Listed, block: Block) {
  // How things are is only known from a bridge that answers
  const live = home.known?.result?.ok ? home.known.home : undefined;
  const domId = (thing: Thing) => `nb-e-${thing.id.replace(/\W/g, '-')}`;
  return {
    stateOf: (thing: Thing) => live && sayOf(t, thing, nowOf(thing, live), at),
    /** Not what was looked for, on a device that has something that was. */
    miss: (thing: Thing) => narrowed && thing.id !== open && !wanted(block, thing),
    /** In the Home app now, and gone from it once this is saved. */
    leaves: (thing: Thing) => broken.get(thing.id)?.why === 'gone',
    tick: (thing: Thing) => <Tick t={t} thing={thing} still={selecting} onChange={(inHome) => onTick(home, thing, inHome)} />,
    /** `about`: what the line above it has no room for. */
    editor: (thing: Thing, about?: ComponentChildren) =>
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
          about={about}
          onMore={onMore}
          onEdit={(edit) => onEdit(home, thing.id, edit)}
          onSplit={(split) => {
            const after = onSplit(home, block.device.ieee, split);
            onOpen(after[0]?.id);
          }}
        />
      ),
    /**
     * The row or key itself: it opens its editor, or is one of those selected.
     * `under`: the id of what stands over it and belongs to what it is.
     */
    hit: (thing: Thing, cls: string, children: ComponentChildren, under?: string) =>
      selecting ? (
        <button type="button" class={cls} role="checkbox" aria-checked={picked.has(thing.id)} aria-describedby={under} onClick={() => onPress(thing)}>
          {children}
        </button>
      ) : (
        <button type="button" class={cls} aria-expanded={open === thing.id} aria-controls={domId(thing)} aria-describedby={under} onClick={() => onPress(thing)}>
          {children}
        </button>
      ),
    /** Escape closes what is open in this block. */
    onKeyDown: (event: TargetedKeyboardEvent<HTMLElement>) => {
      if (event.key === 'Escape' && open && thingsIn(block).some((thing) => thing.id === open)) {
        // back to the row it came from: what had the focus may be gone in a moment
        event.currentTarget.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
        onOpen(undefined);
      }
    },
  };
}
