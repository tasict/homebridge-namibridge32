// The accessories as a list: a line for each, to see many at once and to run
// down them. It says the same as a card in fewer words; what has no room on
// a line is in what opens under it.
import { Icon, iconOf } from '../icons.js';
import { kindOf, notesOf, whereOf } from '../logic/say.js';
import { foundBy, thingsIn } from '../logic/view.js';
import { Line, partsOf, type BlockProps } from './parts.js';

export function RowBlock({ shared, list, block }: BlockProps) {
  const { t, selecting, query } = shared;
  const { home, alias } = list;
  const { stateOf, miss, leaves, tick, editor, hit, onKeyDown } = partsOf(shared, list, block);

  if (block.none) {
    return (
      <div class="n-lg">
        <div class="n-li n-out" role="listitem">
          <div class="n-lr">
            <span class="n-tick">
              <span class="n-box n-no" aria-hidden="true" />
            </span>
            {/* It can't be opened, so the line itself has to say all of why */}
            <span class="n-lh n-lb">
              <span class="n-g n-unk" aria-hidden="true">
                <Icon name="device" size={16} />
              </span>
              <span class="n-ln">{block.name}</span>
              <span class="n-lw">{t.bare[block.none]}</span>
            </span>
          </div>
        </div>
      </div>
    );
  }

  const things = thingsIn(block).filter((thing) => !miss(thing));
  // A device with several: its name stands over them once, as on its card
  const headed = thingsIn(block).length > 1;
  // A screen reader says it after each of them: nothing else ties a key to its switch
  const under = headed ? `nb-c-${block.device.ieee.replace(/\W/g, '-')}` : undefined;

  return (
    <div class="n-lg" onKeyDown={onKeyDown}>
      {headed && (
        <div class="n-lc" id={under}>
          <span>{block.name}</span>
          {block.device.ready === false && <small>{t.notReady}</small>}
        </div>
      )}
      {things.map((thing) => {
        const state = stateOf(thing);
        const kind = thing.hidden === 'key' ? t.lampKey : kindOf(t, thing);
        const aka = alias(thing);
        const notes = notesOf(t, thing, home.things);
        if (!headed && block.device.ready === false) {
          notes.push(t.notReady);
        }
        // Found by something this line doesn't show: then it says that, and why it is here
        const by = query.trim()
          ? foundBy(query, [thing.name, kind, home.name, headed ? block.name : ''], [...notes, aka ? t.onBridge(aka) : '', block.device.model ?? ''])
          : undefined;
        const cells = (
          <>
            <span class={`n-g${state?.lit ? ' n-lit' : ''}${state && !state.unknown ? '' : ' n-unk'}`} aria-hidden="true">
              <Icon name={iconOf(thing)} size={16} />
            </span>
            <span class="n-ln" title={thing.name}>
              {thing.name}
            </span>
            {by ? (
              <span class="n-lw">{by}</span>
            ) : (
              <span class={state?.battery ? 'n-lw n-low' : 'n-lw'}>
                <Line t={t} thing={thing} state={state} kind={kind} brief cls="n-lt" />
                {state?.battery && (
                  <b class="n-ill" role="img" aria-label={state.battery} title={state.battery}>
                    <Icon name="battery" size={15} />
                    {state.low}%
                  </b>
                )}
              </span>
            )}
          </>
        );
        // What a card says besides: here it waits until the line is opened
        const about = [whereOf(t, block, thing) ?? '', ...notes, aka ? t.onBridge(aka) : ''].filter(Boolean);
        return (
          <div key={thing.id} class={`n-li${thing.hidden ? ' n-out' : ''}${shared.open === thing.id ? ' n-open' : ''}`} role="listitem">
            {selecting ? (
              hit(
                thing,
                'n-lr',
                <>
                  <span class="n-tick">{tick(thing)}</span>
                  <span class="n-lh">
                    {cells}
                    <span class="n-tck">
                      <Icon name="check" size={12} />
                    </span>
                  </span>
                </>,
                under,
              )
            ) : (
              <div class="n-lr">
                {tick(thing)}
                {hit(
                  thing,
                  'n-lh',
                  <>
                    {cells}
                    <Icon name="chevron" size={16} cls="n-chev" />
                  </>,
                  under,
                )}
              </div>
            )}
            {leaves(thing) && (
              <p class="n-leave" role="status">
                <Icon name="warn" size={18} />
                {t.leaving}
              </p>
            )}
            {editor(thing, about.length > 0 && about.map((line) => <span key={line}>{line}</span>))}
          </div>
        );
      })}
    </div>
  );
}
