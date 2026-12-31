// HomeKit or Matter: the one switch for all accessories, the question before
// it costs anything, and what is left to do after it: save, restart, pair.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { MATTER_HOMEBRIDGE } from '../../../src/model/matter.js';
import { Icon } from '../icons.js';
import { asks, type MatterView } from '../logic/matter.js';
import type { Strings } from '../strings.js';
import { Alert, Switch } from './bits.js';

const NAMES = 8;

function namesOf(t: Strings, names: string[]): string {
  const shown = names.slice(0, NAMES);
  return t.list(names.length > shown.length ? [...shown, t.others(names.length - shown.length)] : shown);
}

/** Which accessories something is true of, and why. Loud in the question only: after it, it is nothing to act on. */
function Fact({ t, loud, title, names, children }: { t: Strings; loud: boolean; title: string; names: string[]; children: ComponentChildren }) {
  return loud ? (
    <Alert kind="warn" title={title}>
      <div class="n-names">{namesOf(t, names)}</div>
      {children}
    </Alert>
  ) : (
    <div class="n-fact">
      <b>{title}</b>
      <div class="n-names">{namesOf(t, names)}</div>
      {children}
    </div>
  );
}

function Steps({ t, at, steps }: { t: Strings; at: number; steps: { title: string; text: ComponentChildren }[] }) {
  return (
    <div class="n-steps" role="list" aria-label={t.steps}>
      {steps.map((step, index) => (
        <div key={step.title} role="listitem" class={index < at ? 'n-step n-done' : index === at ? 'n-step n-now' : 'n-step'} aria-current={index === at ? 'step' : undefined}>
          <span class="n-dot" aria-hidden="true">
            {index < at ? <Icon name="check" size={16} /> : index + 1}
          </span>
          <div class="n-tx">
            <b>
              {step.title}
              {index < at && <span class="n-sr"> {t.done}</span>}
            </b>
            {index === at && step.text}
          </div>
        </div>
      ))}
    </div>
  );
}

export function Matter({ t, view, onSet }: { t: Strings; view: MatterView; onSet: (on: boolean) => void }) {
  const [asking, setAsking] = useState(false);
  const { phase, wanted, over, own, pairing } = view;

  const sub =
    phase === 'off'
      ? view.tooOld
        ? t.matterNeeds(MATTER_HOMEBRIDGE, view.homebridge)
        : t.matterHelp
      : phase === 'old'
        ? `${t.matterNeeds(MATTER_HOMEBRIDGE, view.homebridge)} ${t.matterStays}`
        : phase === 'blocked'
          ? over > 0
            ? t.matterStill(over)
            : t.matterStays
          : phase === 'unsaved' || phase === 'back'
            ? t.matterUnsaved
            : phase === 'restart' || phase === 'backRestart'
              ? t.matterWaiting
              : phase === 'pair'
                ? t.matterReady
                : phase === 'paired'
                  ? t.matterIn(over, pairing?.homes ?? 0)
                  : t.matterUnknown;

  const press = () => {
    if (asking) {
      setAsking(false);
    } else if (asks(view)) {
      setAsking(true);
    } else {
      onSet(!wanted);
    }
  };
  /** The question goes, and with it the button that was pressed: back to the switch. */
  const answer = (on?: boolean) => {
    setAsking(false);
    if (on !== undefined) {
      onSet(on);
    }
    requestAnimationFrame(() => document.getElementById('nb-matter')?.focus());
  };

  const blocked = (
    <Alert kind="warn" title={t.blocked(own)}>
      {t.blockedWhy(own, over)}
      {own && (
        <div class="n-gap">
          <button type="button" class="n-pill" onClick={() => onSet(true)}>
            {t.matterTurnOn}
          </button>
        </div>
      )}
    </Alert>
  );
  const nowhere = (all: boolean) => (
    <Alert kind="warn" title={t.nowhere}>
      {t.nowhereWhy(all)}
    </Alert>
  );
  const facts = (loud: boolean) => (
    <>
      {view.staying.length > 0 && (
        <Fact t={t} loud={loud} title={t.stays(view.staying.length)} names={view.staying}>
          {t.staysWhy}
        </Fact>
      )}
      {view.unlisted.names.length > 0 && (
        <Fact t={t} loud={loud} title={t.unlisted(view.unlisted.names.length)} names={view.unlisted.names}>
          {t.unlistedWhy(view.unlisted.kinds.map((kind) => t.unlistedKind[kind]))}
        </Fact>
      )}
    </>
  );
  const question = (on: boolean) => {
    const loses = on ? view.movable > 0 : true;
    return (
      <>
        <Alert kind={loses ? 'bad' : 'warn'} title={on ? t.matterAsk : t.backAsk} live>
          {on ? t.matterLoss(view.movable) : t.backLoss(over)}
          <p class="n-then">{on ? t.matterWhen : t.backWhen}</p>
        </Alert>
        {on && !own && !view.able && blocked}
        {on ? view.nowhere && nowhere(view.nowhere === 'all') : view.hapOff && nowhere(true)}
        {on && facts(true)}
        <div class="n-acts">
          <button type="button" class="n-b n-b2 n-sm" onClick={() => answer()}>
            {t.cancel}
          </button>
          <button type="button" id="nb-matter-yes" class={loses ? 'n-b n-red n-sm' : 'n-b n-sm'} onClick={() => answer(on)}>
            {on ? t.matterYes : t.backYes}
          </button>
        </div>
      </>
    );
  };

  const save = { title: t.save, text: <p>{t.stepSave}</p> };
  const code = pairing && /^<svg[\s>]/.test(pairing.qr) && (
    <div class="n-pair">
      <div class="n-qr">
        <div aria-hidden="true" dangerouslySetInnerHTML={{ __html: pairing.qr }} />
        <span class="n-sr">{t.pairCode}</span>
        <span class="n-code">{pairing.code}</span>
      </div>
      <p>{t.stepPairWhy}</p>
    </div>
  );
  const there = phase === 'unsaved' ? 0 : phase === 'restart' ? 1 : phase === 'pair' ? 2 : -1;
  const back = phase === 'back' ? 0 : phase === 'backRestart' ? 1 : -1;

  const body = asking ? (
    question(!wanted)
  ) : (
    <>
      {phase === 'blocked' && blocked}
      {there >= 0 && (
        <Steps
          t={t}
          at={there}
          steps={[
            save,
            { title: t.stepRestart, text: <p>{t.stepRestartWhy}</p> },
            { title: t.stepPair, text: code || <p>{t.stepPairWait}</p> },
          ]}
        />
      )}
      {back >= 0 && <Steps t={t} at={back} steps={[save, { title: t.stepRestart, text: <p>{t.backAfter(own)}</p> }]} />}
      {phase === 'paired' && <p class="n-hint">{t.pairedHint}</p>}
      {view.nowhere && nowhere(view.nowhere === 'all')}
      {wanted && facts(false)}
    </>
  );
  const filled =
    asking || phase === 'blocked' || there >= 0 || back >= 0 || phase === 'paired' || !!view.nowhere || (wanted && view.staying.length + view.unlisted.names.length > 0);

  return (
    <div class="n-line" id="nb-mt">
      <div class="n-f">
        <span class="n-fl">
          {t.matter}
          <small>{sub}</small>
        </span>
        <Switch id="nb-matter" on={wanted} label={t.matter} disabled={!wanted && view.tooOld} onChange={press} />
      </div>
      {filled && <div class="n-mt">{body}</div>}
    </div>
  );
}
