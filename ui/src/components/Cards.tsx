// The accessories as cards: one for each device, the keys of a wall switch
// side by side as on the wall.
import { Icon, iconOf } from '../icons.js';
import { kindOf, notesOf } from '../logic/say.js';
import type { Strings } from '../strings.js';
import { Facts, Line, partsOf, type BlockProps } from './parts.js';

/** A device that is no accessory: listed all the same, with the reason. */
export function BareCard({ t, name, why }: { t: Strings; name: string; why: 'learning' | 'nothing' }) {
  return (
    <div class="n-card n-blk">
      <div class="n-row n-out">
        <span class="n-box n-no" aria-hidden="true" />
        <span class="n-tile n-unk">
          <Icon name="device" />
        </span>
        <span class="n-tx">
          <span class="n-t1">{name}</span>
          <span class="n-t2">{t.bare[why]}</span>
        </span>
      </div>
    </div>
  );
}

export function CardBlock({ shared, list, block }: BlockProps) {
  const { t, selecting, picked, open } = shared;
  const { home, alias } = list;
  const { stateOf, miss, leaves, tick, editor, hit, onKeyDown } = partsOf(shared, list, block);

  if (block.none) {
    return <BareCard t={t} name={block.name} why={block.none} />;
  }

  const headed = block.keys.length > 0 || block.rows.length > 1;
  const openKey = block.keys.find((thing) => thing.id === open);
  const count = block.keys.length;
  const across = count <= 4 ? count : count <= 6 ? 3 : 4;

  return (
    <div class="n-card n-blk" onKeyDown={onKeyDown}>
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
        const notes = notesOf(t, thing, home.things);
        const face = (
          <>
            <span class={`n-tile${state?.lit ? ' n-lit' : ''}${state && !state.unknown ? '' : ' n-unk'}`}>
              <Icon name={iconOf(thing)} />
            </span>
            <span class="n-tx">
              <span class="n-t1">{thing.name}</span>
              <Facts
                t={t}
                thing={thing}
                state={state}
                kind={kindOf(t, thing)}
                notes={!headed && block.device.ready === false ? [...notes, t.notReady] : notes}
                alias={alias(thing)}
              />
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
}
