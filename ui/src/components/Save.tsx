// The end of the page: what this visit changed, what it costs, and the button
// that writes it. The Homebridge UI's own Save under the dialog writes the
// same; this one stays and says that Homebridge has to be restarted.
import type { Changes } from '../logic/changes.js';
import type { Strings } from '../strings.js';
import { Alert } from './bits.js';

export type SaveState = { kind: 'idle' | 'saving' | 'saved' } | { kind: 'failed'; message: string };

export function Save({ t, changes, state, onSave, onClose }: { t: Strings; changes: Changes; state: SaveState; onSave: () => void; onClose: () => void }) {
  if (state.kind === 'saved' && !changes.dirty) {
    return (
      <section class="n-save" aria-label={t.saved}>
        <Alert kind="ok" icon="ok" title={t.saved} live>
          {t.savedBody}
        </Alert>
        <div class="n-savebar">
          <button type="button" class="n-b n-b2" onClick={onClose}>
            {t.close}
          </button>
        </div>
      </section>
    );
  }
  if (!changes.dirty) {
    return null;
  }

  const gone = changes.broken.filter((b) => b.why === 'gone').length;
  const kind = changes.broken.length - gone;
  const did = [
    changes.bridgesAdded > 0 && t.did.bridgesAdded(changes.bridgesAdded),
    changes.bridgesRemoved > 0 && t.did.bridgesRemoved(changes.bridgesRemoved),
    changes.toMatter > 0 && t.did.toMatter(changes.toMatter),
    changes.toHomeKit > 0 && t.did.toHomeKit(changes.toHomeKit),
    changes.arriving > 0 && t.did.arriving(changes.arriving),
    gone > 0 && t.did.gone(gone),
    kind > 0 && t.did.kind(kind),
    changes.renamed > 0 && t.did.renamed(changes.renamed),
  ].filter((line): line is string => !!line);
  const names = changes.broken.slice(0, 8).map((b) => b.name);
  const others = changes.broken.length - names.length;
  const moving = changes.toMatter + changes.toHomeKit;

  return (
    <section class="n-save" aria-labelledby="nb-h-save">
      <div class="n-card">
        <h2 id="nb-h-save">{t.unsaved}</h2>
        <div class="n-did" role="list">
          {(did.length > 0 ? did : [t.did.other]).map((line) => (
            <div key={line} role="listitem">
              {line}
            </div>
          ))}
        </div>
        {moving > 0 && <Alert kind="warn">{t.movesBreak(moving)}</Alert>}
        {changes.broken.length > 0 && (
          <Alert kind="warn">
            {t.breaks(changes.broken.length)}
            <div class="n-names">{t.list(others > 0 ? [...names, t.others(others)] : names)}</div>
          </Alert>
        )}
        {state.kind === 'failed' && (
          <Alert title={t.notSaved} live>
            {t.notSavedBody}
            {state.message && <div class="n-names">{state.message}</div>}
          </Alert>
        )}
        <div class="n-savebar">
          <p class="n-note">{t.restartNote}</p>
          <button type="button" class="n-b" disabled={state.kind === 'saving'} onClick={onSave}>
            {state.kind === 'saving' ? t.saving : state.kind === 'failed' ? t.retry : t.save}
          </button>
        </div>
      </div>
    </section>
  );
}
