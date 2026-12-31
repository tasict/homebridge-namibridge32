// The bridges: those in the settings, with how each of them is doing, and
// those heard on the network, which are offered and never added unasked.
import { useEffect, useState } from 'preact/hooks';

import type { BridgeSetting } from '../../../src/model/settings.js';
import type { Thing } from '../../../src/model/things.js';
import type { BridgeError, FoundBridge, ReadResult } from '../api.js';
import { Icon, Wave } from '../icons.js';
import { hostOf } from '../logic/host.js';
import { agoOf } from '../logic/view.js';
import type { Known, Note } from '../state.js';
import type { Strings } from '../strings.js';
import { Alert, PasswordField, Said } from './bits.js';

export interface BridgeActions {
  find(): void;
  /** Reads an offered bridge without adding it, to show what is on it. */
  look(bridge: FoundBridge, password?: string): Promise<ReadResult>;
  add(bridge: FoundBridge, password?: string): Promise<ReadResult>;
  /** Asks an address who is there. `added`: that bridge is in the settings already. */
  lookUp(host: string, password?: string): Promise<ReadResult | 'added'>;
  retry(id: string): void;
  /** A new address or a new password: written only if the bridge answers to it. */
  reach(id: string, change: { host?: string; password?: string }): Promise<ReadResult>;
  remove(id: string): void;
}

interface Props {
  t: Strings;
  bridges: BridgeSetting[];
  data: Record<string, Known>;
  /** Bridges on the network that aren't in the settings. */
  offers: FoundBridge[];
  /** Where the network search saw a bridge of the settings. */
  seen: Record<string, FoundBridge>;
  /** What each bridge would put into the Home app. */
  things: Record<string, Thing[]>;
  /** Bridges that were in the settings before this visit. */
  saved: ReadonlySet<string>;
  /** How many accessories of each bridge HomeKit has, where Homebridge can tell; by the id in capitals. */
  inHomeKit?: ReadonlyMap<string, number | undefined>;
  finding: boolean;
  searched: boolean;
  now: number;
  note?: Note;
  act: BridgeActions;
}

const inHome = (things: Thing[] | undefined) => (things ?? []).filter((thing) => !thing.hidden);

/** What went wrong, with how long to wait where that is known. */
function errorText(t: Strings, result: Extract<ReadResult, { ok: false }>, host: string): string {
  if (result.error === 'too_many_attempts' && result.retry_s) {
    return t.lockedFor(t.duration(result.retry_s));
  }
  return result.error === 'setup' ? t.notSetUp(host) : t.error[result.error];
}

export function Bridges({ t, bridges, data, offers, seen, things, saved, inHomeKit, finding, searched, now, note, act }: Props) {
  const nothing = searched && !finding && bridges.length === 0 && offers.length === 0;
  /** What HomeKit loses with a bridge. Without Homebridge's word: what it shows now, if it was saved and shows anything. */
  const leaving = ({ id }: BridgeSetting) => {
    if (inHomeKit) {
      const key = id.toUpperCase();
      return inHomeKit.has(key) ? inHomeKit.get(key) : 0;
    }
    if (!saved.has(id)) {
      return 0;
    }
    return data[id]?.devices ? inHome(things[id]).length : undefined;
  };
  return (
    <section class="n-sec" aria-labelledby="nb-h-bridges">
      <div class="n-head">
        <h2 class="n-h" id="nb-h-bridges">
          {t.bridges}
        </h2>
        <span class="n-grow" />
        <button type="button" class="n-pill" disabled={finding} onClick={act.find}>
          <Icon name="refresh" size={18} cls={finding ? 'n-spin' : undefined} />
          {finding ? t.finding : t.findAgain}
        </button>
      </div>

      <div class="n-card">
        {bridges.map((bridge) => (
          <Bridge
            key={bridge.id}
            t={t}
            bridge={bridge}
            known={data[bridge.id]}
            seen={seen[bridge.id]}
            count={inHome(things[bridge.id]).length}
            leaving={leaving(bridge)}
            now={now}
            act={act}
          />
        ))}
        {offers.length > 0 && bridges.length > 0 && <div class="n-grp n-line">{t.foundHere}</div>}
        {offers.map((offer) => (
          <Offer key={offer.id} t={t} offer={offer} known={data[offer.id]} things={things[offer.id]} act={act} />
        ))}
        {finding && (
          <div class="n-row n-line n-tiled" role="status">
            <span class="n-tile n-slot">
              <i />
              <i />
            </span>
            <span class="n-tx n-t2">{t.slotFinding}</span>
          </div>
        )}
        {nothing && (
          <div class="n-empty" role="status">
            <b>{t.noneFound}</b>
            <p>{t.noneFoundWhy}</p>
          </div>
        )}
      </div>

      {note && <NoteLine t={t} note={note} />}
      {searched && !finding && offers.length === 0 && bridges.length > 0 && !note && <p class="n-note">{t.noOthers}</p>}
      <Manual t={t} open={nothing} act={act} />
    </section>
  );
}

function NoteLine({ t, note }: { t: Strings; note: Note }) {
  return (
    <div class="n-gap">
      <Said t={t} text={note.text} undo={note.undo} />
    </div>
  );
}

/** How a bridge of the settings is doing, in one line. */
function statusOf(t: Strings, bridge: BridgeSetting, known: Known | undefined, seen: FoundBridge | undefined, count: number, now: number) {
  const result = known?.result;
  if (!result) {
    return { tone: '', text: t.reading, need: '' as const };
  }
  if (result.ok) {
    const state = result.state === 'online' ? t.connected : (t.state[result.state] ?? t.stateOther(result.state));
    return { tone: result.state === 'online' ? '' : 'n-w', text: state, more: t.accessories(count), need: '' as const };
  }
  const old = known?.devices && known.at !== undefined ? t.showingOld(agoText(t, known.at, now)) : undefined;
  const elsewhere = seen && seen.host !== bridge.host && ['no_answer', 'other_bridge', 'not_a_bridge'].includes(result.error);
  if (elsewhere) {
    return { tone: 'n-w', text: t.nowAt(seen.host), more: old, need: 'move' as const };
  }
  switch (result.error) {
    case 'no_answer':
      return { tone: 'n-b0', text: t.notReachable, more: old ?? t.nothingKnown, need: 'retry' as const };
    case 'password_needed':
      return { tone: 'n-w', text: t.needsPassword, more: old, need: 'password' as const };
    case 'password_wrong':
      return { tone: 'n-w', text: t.passwordStale, more: old, need: 'password' as const };
    case 'too_many_attempts': {
      const left = Math.max(0, ((known?.lockedUntil ?? 0) - now) / 1000);
      return { tone: 'n-b0', text: left > 0 ? t.lockedFor(t.duration(left)) : t.error.too_many_attempts, more: old, need: 'wait' as const };
    }
    default:
      return { tone: 'n-b0', text: errorText(t, result, bridge.host), more: old, need: 'retry' as const };
  }
}

export function agoText(t: Strings, at: number, now: number): string {
  const { n, unit } = agoOf(at, now);
  return t.ago(n, unit);
}

type Panel = '' | 'manage' | 'address' | 'password' | 'remove';

function Bridge({
  t,
  bridge,
  known,
  seen,
  count,
  leaving,
  now,
  act,
}: {
  t: Strings;
  bridge: BridgeSetting;
  known: Known | undefined;
  seen: FoundBridge | undefined;
  count: number;
  /** How many accessories leave HomeKit with it; undefined where nobody can tell. */
  leaving: number | undefined;
  now: number;
  act: BridgeActions;
}) {
  const [panel, setPanel] = useState<Panel>('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [host, setHost] = useState(bridge.host);
  const [password, setPassword] = useState('');

  const status = statusOf(t, bridge, known, seen, count, now);
  const live = known?.result?.ok ? known.result : undefined;
  const name = live?.bridge.name || bridge.name || `NamiBridge32 ${bridge.id}`;
  const away = !!known?.result && !known.result.ok;
  const locked = status.need === 'wait' && (known?.lockedUntil ?? 0) > now;
  // The password is asked for where it is missing, without a tap on anything.
  const shown: Panel = panel || (status.need === 'password' ? 'password' : '');
  const id = `nb-b-${bridge.id}`;

  const open = (next: Panel) => {
    setPanel(next);
    setFailed(undefined);
    setHost(bridge.host);
    setPassword('');
  };

  const reach = async (change: { host?: string; password?: string }) => {
    if (change.host !== undefined) {
      const clean = hostOf(change.host);
      if (!clean) {
        setFailed(t.badAddress);
        return;
      }
      change = { host: clean };
    }
    setBusy(true);
    setFailed(undefined);
    const result = await act.reach(bridge.id, change);
    setBusy(false);
    if (result.ok) {
      setPanel('');
      setPassword('');
    } else {
      setFailed(`${errorText(t, result, change.host ?? bridge.host)} ${t.nothingChanged}`);
    }
  };

  return (
    <div class="n-bri n-line n-tiled n-still">
      <button type="button" class="n-row" id={id} aria-expanded={panel === 'manage'} aria-controls={`${id}-p`} aria-label={t.manage(name)} onClick={() => open(panel ? '' : 'manage')}>
        <span class={away ? 'n-tile n-mark n-away' : 'n-tile n-mark'}>
          <Wave />
        </span>
        <span class="n-tx">
          <span class="n-t1">{name}</span>
          <span class="n-t2">{bridge.host}</span>
          <span class="n-t3">
            <span class={status.tone}>{status.text}</span>
            {status.more && <span>{status.more}</span>}
          </span>
        </span>
        <Icon name="chevron" cls="n-chev" />
      </button>

      {!shown && status.need === 'move' && seen && (
        <div class="n-strip">
          <button type="button" class="n-pill n-pri" disabled={busy} onClick={() => reach({ host: seen.host })}>
            {busy ? t.connecting : t.updateAddress}
          </button>
          {failed && (
            <span class="n-fe" role="alert">
              {failed}
            </span>
          )}
        </div>
      )}
      {!shown && (status.need === 'retry' || status.need === 'wait') && (
        <div class="n-strip">
          <button type="button" class="n-pill" disabled={known?.reading || locked} onClick={() => act.retry(bridge.id)}>
            {known?.reading ? t.reading : t.retry}
          </button>
        </div>
      )}

      <div id={`${id}-p`}>
        {shown === 'manage' && (
          <div class="n-manage">
            <a class="n-row n-line" href={`http://${bridge.host}`} target="_blank" rel="noopener noreferrer">
              <span class="n-tx">
                {t.openPage}
                <small>http://{bridge.host}</small>
              </span>
              <Icon name="out" size={20} />
            </a>
            <button type="button" class="n-row n-line" onClick={() => open('address')}>
              {t.changeAddress}
            </button>
            <button type="button" class="n-row n-line" onClick={() => open('password')}>
              {t.changePassword}
            </button>
            <div class="n-kv n-line">
              <span>{t.bridgeId(bridge.id)}</span>
              <span class="n-v">{live ? t.version(live.bridge.version) : ''}</span>
            </div>
            <button type="button" class="n-row n-line n-danger" onClick={() => open('remove')}>
              {t.remove}
            </button>
          </div>
        )}

        {shown === 'address' && (
          <form
            class="n-form"
            onSubmit={(event) => {
              event.preventDefault();
              void reach({ host });
            }}
          >
            <div>
              <label class="n-lbl" for={`${id}-host`}>
                {t.newAddress}
              </label>
              <input
                id={`${id}-host`}
                class={failed ? 'n-in n-bad' : 'n-in'}
                value={host}
                placeholder={t.addressPlaceholder}
                inputMode="url"
                autocomplete="off"
                autocapitalize="off"
                autocorrect="off"
                spellcheck={false}
                disabled={busy}
                onInput={(event) => setHost(event.currentTarget.value)}
              />
              {failed && (
                <p class="n-fe" role="alert">
                  {failed}
                </p>
              )}
            </div>
            <div class="n-acts">
              <button type="button" class="n-b n-b2 n-sm" onClick={() => open('')}>
                {t.cancel}
              </button>
              <button type="submit" class="n-b n-sm" disabled={busy || !host.trim()}>
                {busy ? t.connecting : t.updateAddress}
              </button>
            </div>
          </form>
        )}

        {shown === 'password' && (
          <form
            class="n-form"
            onSubmit={(event) => {
              event.preventDefault();
              void reach({ password });
            }}
          >
            <div>
              <label class="n-lbl" for={`${id}-pw`}>
                {t.newPassword}
              </label>
              <PasswordField id={`${id}-pw`} t={t} value={password} bad={!!failed} disabled={busy} describedBy={`${id}-pwh`} onInput={setPassword} />
              {failed && (
                <p class="n-fe" role="alert">
                  {failed}
                </p>
              )}
              <p class="n-note" id={`${id}-pwh`}>
                {t.newPasswordHint} {t.passwordHint}
              </p>
            </div>
            <div class="n-acts">
              {panel === 'password' && (
                <button type="button" class="n-b n-b2 n-sm" onClick={() => open('')}>
                  {t.cancel}
                </button>
              )}
              <button type="submit" class="n-b n-sm" disabled={busy}>
                {busy ? t.connecting : t.updatePassword}
              </button>
            </div>
          </form>
        )}

        {shown === 'remove' && (
          <div class="n-form">
            <Alert kind={leaving === 0 ? 'warn' : 'bad'} title={t.removeTitle(name)}>
              {leaving === 0 ? t.removeBodyNew : leaving === undefined ? t.removeBodyAll : t.removeBody(leaving)}
            </Alert>
            <div class="n-acts">
              <button type="button" class="n-b n-b2 n-sm" onClick={() => open('')}>
                {t.cancel}
              </button>
              <button type="button" class="n-b n-red n-sm" onClick={() => act.remove(bridge.id)}>
                {t.removeNow}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** A bridge that was heard on the network: what it is, and a button to add it. */
function Offer({ t, offer, known, things, act }: { t: Strings; offer: FoundBridge; known: Known | undefined; things: Thing[] | undefined; act: BridgeActions }) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<'' | 'look' | 'add'>('');
  const [failed, setFailed] = useState<string>();
  const [wrong, setWrong] = useState<BridgeError>();
  const [password, setPassword] = useState('');
  const id = `nb-o-${offer.id}`;
  // A password that a read has gone through with needn't be asked for again.
  const proven = known?.result?.ok ? known.password : undefined;
  const needsPassword = offer.locked && proven === undefined;
  const read = known?.result?.ok ? known.result : undefined;

  const fail = (result: Extract<ReadResult, { ok: false }>) => {
    if (result.error === 'password_needed' || result.error === 'password_wrong') {
      setAsking(true);
      setOpen(false);
    }
    setWrong(result.error);
    setFailed(result.error === 'password_needed' ? undefined : errorText(t, result, offer.host));
  };

  const add = async (with_?: string) => {
    if (needsPassword && with_ === undefined) {
      setAsking(true);
      setOpen(false);
      return;
    }
    setBusy('add');
    setFailed(undefined);
    const result = await act.add(offer, with_ ?? proven);
    // on success this row is gone
    if (!result.ok) {
      setBusy('');
      fail(result);
    }
  };

  const look = async () => {
    if (open) {
      setOpen(false);
      return;
    }
    if (needsPassword) {
      setAsking(!asking);
      return;
    }
    setOpen(true);
    if (read) {
      return;
    }
    setBusy('look');
    setFailed(undefined);
    const result = await act.look(offer, proven);
    setBusy('');
    if (!result.ok) {
      fail(result);
    }
  };

  const shown = inHome(things);
  const few = shown.slice(0, 14);

  return (
    <div class="n-bri n-line n-tiled">
      <div class="n-row n-two">
        <button type="button" class="n-hit" disabled={offer.setup} aria-disabled={undefined} aria-expanded={open || asking} aria-controls={`${id}-p`} aria-label={t.see(offer.name)} onClick={look}>
          <span class="n-tile n-mark">
            <Wave />
          </span>
          <span class="n-tx">
            <span class="n-t1">{offer.name}</span>
            <span class="n-t2">{offer.host}</span>
            {offer.locked && !offer.setup && (
              <span class="n-t3">
                <span>
                  <Icon name="lock" size={14} />
                  {t.hasPassword}
                </span>
              </span>
            )}
          </span>
        </button>
        {!offer.setup && !asking && (
          <button type="button" class="n-pill n-pri" disabled={busy !== ''} onClick={() => add()}>
            {busy === 'add' ? t.adding : t.add}
          </button>
        )}
      </div>

      {offer.setup && <p class="n-under">{t.notSetUp(offer.host)}</p>}

      <div id={`${id}-p`}>
        {asking && (
          <form
            class="n-form"
            onSubmit={(event) => {
              event.preventDefault();
              void add(password);
            }}
          >
            <div>
              <label class="n-lbl" for={`${id}-pw`}>
                {t.password}
              </label>
              <PasswordField id={`${id}-pw`} t={t} value={password} bad={wrong === 'password_wrong'} disabled={busy !== ''} describedBy={`${id}-pwh`} onInput={setPassword} />
              {failed && (
                <p class="n-fe" role="alert">
                  {failed}
                </p>
              )}
              <p class="n-note" id={`${id}-pwh`}>
                {t.passwordHint}
              </p>
            </div>
            <div class="n-acts">
              <button type="button" class="n-b n-b2 n-sm" onClick={() => setAsking(false)}>
                {t.cancel}
              </button>
              <button type="submit" class="n-b n-sm" disabled={busy !== '' || !password || wrong === 'too_many_attempts'}>
                {busy === 'add' ? t.adding : t.add}
              </button>
            </div>
          </form>
        )}

        {!asking && failed && (
          <p class="n-under n-fe" role="alert">
            {failed}
          </p>
        )}

        {open && !asking && !failed && (
          <div class="n-under" role="status">
            {busy === 'look' || !read ? (
              t.reading
            ) : shown.length === 0 ? (
              t.nothingOnIt
            ) : (
              <>
                <p class="n-sum">
                  {t.wouldAppear(shown.length)} · {t.version(offer.version)}
                </p>
                <div class="n-tags" role="list">
                  {few.map((thing) => (
                    <span key={thing.id} role="listitem">
                      {thing.name}
                    </span>
                  ))}
                  {shown.length > few.length && (
                    <span class="n-rest" role="listitem">
                      {t.andMore(shown.length - few.length)}
                    </span>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** An address by hand, for a bridge the search can't hear: mDNS stays in its subnet. */
function Manual({ t, open, act }: { t: Strings; open: boolean; act: BridgeActions }) {
  const [shown, setShown] = useState(false);
  const [host, setHost] = useState('');
  const [password, setPassword] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [wrong, setWrong] = useState<BridgeError>();
  /** Who asks for the password. */
  const [who, setWho] = useState('');

  useEffect(() => {
    if (open) {
      setShown(true);
    }
  }, [open]);

  const go = async () => {
    const clean = hostOf(host);
    if (!clean) {
      setFailed(t.badAddress);
      setWrong(undefined);
      return;
    }
    setBusy(true);
    setFailed(undefined);
    const result = await act.lookUp(clean, asking && password ? password : undefined);
    setBusy(false);
    if (result === 'added') {
      setFailed(t.alreadyAdded);
      setWrong(undefined);
    } else if (result.ok) {
      setHost('');
      setPassword('');
      setAsking(false);
      setWrong(undefined);
      setShown(open);
    } else {
      setWrong(result.error);
      if (result.error === 'password_needed' || result.error === 'password_wrong') {
        setAsking(true);
        setWho(result.bridge?.name ?? '');
      }
      setFailed(result.error === 'password_needed' ? undefined : errorText(t, result, clean));
    }
  };

  if (!shown) {
    return (
      <button type="button" class="n-link n-manualb" aria-expanded="false" onClick={() => setShown(true)}>
        {t.enterAddress}
      </button>
    );
  }
  const addressBad = !!failed && wrong !== 'password_wrong' && wrong !== 'too_many_attempts';
  return (
    <form
      class="n-card n-manual"
      onSubmit={(event) => {
        event.preventDefault();
        void go();
      }}
    >
      <label class="n-lbl" for="nb-manual">
        {t.address}
      </label>
      <div class="n-inline">
        <div class="n-grow">
          <input
            id="nb-manual"
            class={addressBad ? 'n-in n-bad' : 'n-in'}
            value={host}
            placeholder={t.addressPlaceholder}
            inputMode="url"
            autocomplete="off"
            autocapitalize="off"
            autocorrect="off"
            spellcheck={false}
            disabled={busy}
            aria-invalid={addressBad}
            onInput={(event) => {
              setHost(event.currentTarget.value);
              setAsking(false);
              setFailed(undefined);
            }}
          />
          {asking && (
            <div class="n-gap">
              <label class="n-lbl" for="nb-manual-pw">
                {who ? t.passwordOf(who) : t.password}
              </label>
              <PasswordField id="nb-manual-pw" t={t} value={password} bad={wrong === 'password_wrong'} disabled={busy} onInput={setPassword} />
            </div>
          )}
          {failed && (
            <p class="n-fe" role="alert">
              {failed}
            </p>
          )}
          {asking && !failed && <p class="n-fnote">{t.passwordHint}</p>}
        </div>
        <button type="submit" class="n-b n-sm" disabled={busy || !host.trim() || (asking && !password)}>
          {busy ? t.finding : t.find}
        </button>
      </div>
    </form>
  );
}
