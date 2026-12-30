// An offer above the accessories: switches whose names sound like lamps or
// fans, to be shown as that at one go.
import { useState } from 'preact/hooks';

import type { Show } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import { Icon } from '../icons.js';
import type { Suggestion } from '../logic/suggest.js';
import type { Strings } from '../strings.js';
import { Alert } from './bits.js';

/** An offer: switches whose names sound like lamps, to be shown as lights at one go. */
export function Hint({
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
