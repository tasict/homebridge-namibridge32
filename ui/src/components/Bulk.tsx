// What can be done to several accessories at once, while they are selected.
import type { Show } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { Edit } from '../logic/edit.js';
import type { Strings } from '../strings.js';
import { Alert } from './bits.js';

const SHOWS: readonly Show[] = ['light', 'switch', 'outlet', 'fan', 'motion', 'occupancy'];

/** What a thing is shown as now, in the words of its choices. */
function shownAs(thing: Thing): Show | undefined {
  if (thing.type === 'sensor') {
    return thing.readings?.find((r) => r.kind === 'motion' || r.kind === 'occupancy')?.kind as Show | undefined;
  }
  return thing.choices.includes(thing.type as Show) ? (thing.type as Show) : undefined;
}

/** What can be done to all that is selected. Each button says how many it would change. */
export function Bulk({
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
