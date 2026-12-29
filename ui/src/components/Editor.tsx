// One accessory, opened in its place in the list. What is asked most often
// comes first; what is set once at most waits under "More settings".
// Every change counts at once and is saved with the page.
import { useState } from 'preact/hooks';

import type { Settings, Show } from '../../../src/model/settings.js';
import { DARK_LUX, deviceName, type Thing } from '../../../src/model/things.js';
import type { WireDevice } from '../../../src/model/wire.js';
import { Icon } from '../icons.js';
import { kindDiffers, type Broken } from '../logic/changes.js';
import { countsInDark, lightNow, limitOf, LUX_MAX, LUX_MIN, luxOf, luxText } from '../logic/dark.js';
import { canSplit, isSplit, keysFor, plainOf, whiteOf, type Edit } from '../logic/edit.js';
import { keyNumber, type Block } from '../logic/view.js';
import type { Strings } from '../strings.js';
import { Alert, Segments, Switch } from './bits.js';

interface Props {
  t: Strings;
  id: string;
  thing: Thing;
  block: Block;
  /** Everything on the same bridge. */
  things: Thing[];
  devices: WireDevice[];
  /** The bridge told its devices just now: what they say is how things are, */
  live: boolean;
  /** but for these readings, which are only remembered. */
  old: string[] | undefined;
  settings: Settings;
  /** The thing as HomeKit has it by now, if it has it. */
  was: Thing | undefined;
  broken: ReadonlyMap<string, Broken>;
  more: boolean;
  onMore: (open: boolean) => void;
  onEdit: (edit: Edit) => void;
  onSplit: (split: boolean) => void;
}

const refId = (ref: { dev: string; ep: number } | undefined) => (ref ? `${ref.dev}/${ref.ep}` : '');
const kelvin = (mired: number) => Math.round(1e6 / mired / 100) * 100;

export function Editor({ t, id, thing, block, things, devices, live, old, settings, was, broken, more, onMore, onEdit, onSplit }: Props) {
  const plain = plainOf(settings, devices, thing.id) ?? thing;
  const [draft, setDraft] = useState<string>();
  const [warm, setWarm] = useState<string>();
  const [cool, setCool] = useState<string>();
  const [lux, setLux] = useState<string>();
  const [copied, setCopied] = useState('');

  const inHome = !thing.hidden;
  const key = keyNumber(block, thing);
  const sensor = thing.type === 'sensor';
  const shownAs: Show | undefined = sensor
    ? (thing.readings?.find((r) => r.kind === 'motion' || r.kind === 'occupancy')?.kind as Show | undefined)
    : (thing.type as Show);
  const kindChanged = !!was && inHome && kindDiffers(was, thing);

  // A lamp behind a wall switch: only what is a lamp by itself can have one.
  const keys = plain.type === 'light' && plain.power ? keysFor(things, thing) : [];
  const power = refId(thing.power);
  const powerByBridge = refId(plain.power);
  const powerGone = power !== thing.id && broken.get(power)?.why === 'gone';
  const keyLabel = (other: Thing) => {
    const device = devices.find((d) => d.ieee === other.device);
    const on = device ? deviceName(device) : '';
    return on && on !== other.name ? t.ofDevice(other.name, on) : other.name;
  };

  const splittable = canSplit(block.device) || isSplit(settings, block.device.ieee);
  const split = isSplit(settings, block.device.ieee);
  const lost = [...broken.values()].filter((b) => b.why === 'gone' && b.id !== thing.id && b.id.startsWith(block.device.ieee)).length;

  const range = thing.white ? { warm: kelvin(thing.white.max), cool: kelvin(thing.white.min) } : undefined;
  const custom = !!settings.accessories?.find((a) => a.id === thing.id)?.white;
  const warmText = warm ?? String(range?.warm ?? '');
  const coolText = cool ?? String(range?.cool ?? '');
  const whiteBad =
    (warm !== undefined || cool !== undefined) &&
    !(Number(warmText) >= 1000 && Number(coolText) <= 10000 && Number(warmText) < Number(coolText));
  const setWhite = (nextWarm: string, nextCool: string) => {
    setWarm(nextWarm);
    setCool(nextCool);
    const w = Number(nextWarm);
    const c = Number(nextCool);
    if (w >= 1000 && c <= 10000 && w < c) {
      onEdit({ white: [whiteOf(c), whiteOf(w)] });
    }
  };

  // Only in the dark. An empty field is the usual limit, which it then shows.
  const dark = countsInDark(thing);
  const light = live ? lightNow(devices, thing, old) : undefined;
  const luxBad = lux !== undefined && luxOf(lux) === undefined;
  const shownLux = (value: number) => value.toLocaleString(t.lang, { maximumFractionDigits: value < 10 ? 1 : 0 });

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(thing.id);
      setCopied(t.copied);
    } catch {
      // not allowed in this frame: select it, so that it can be copied by hand
      const node = document.getElementById(`${id}-id`);
      if (node) {
        const selection = window.getSelection();
        selection?.removeAllRanges();
        const span = document.createRange();
        span.selectNodeContents(node);
        selection?.addRange(span);
      }
      setCopied(t.copyFailed);
    }
  };

  return (
    <div class="n-ed" id={id} role="group" aria-label={thing.name}>
      {key > 0 && (
        <div class="n-edh">
          {thing.name}
          <small>{t.keyNumber(key)}</small>
        </div>
      )}

      <div class="n-f">
        <span class="n-fl">{t.inHome}</span>
        <Switch on={inHome} label={t.inHome} onChange={(visible) => onEdit({ visible })} />
      </div>
      {was && !inHome && (
        <Alert kind="warn" live>
          {t.warnGone}
        </Alert>
      )}

      {thing.choices.length > 0 && shownAs && (
        <div class="n-f n-stack">
          <span class="n-fl">{t.showAs}</span>
          <Segments
            label={t.showAs}
            value={shownAs}
            options={thing.choices.map((choice) => ({ value: choice, text: t.show[choice] }))}
            onChange={(show) => onEdit({ show })}
          />
          {sensor && <small>{t.showSensorHelp}</small>}
        </div>
      )}
      {kindChanged && (
        <Alert kind="warn" live>
          {t.warnKind}
        </Alert>
      )}

      <div class="n-f">
        <label class="n-fl" for={`${id}-name`}>
          {t.name}
        </label>
        <input
          id={`${id}-name`}
          class="n-fi"
          value={draft ?? thing.name}
          placeholder={plain.name}
          autocomplete="off"
          autocorrect="off"
          spellcheck={false}
          maxLength={64}
          onInput={(event) => {
            setDraft(event.currentTarget.value);
            onEdit({ name: event.currentTarget.value || null });
          }}
          onBlur={() => setDraft(undefined)}
        />
        {thing.name !== plain.name && (
          <button
            type="button"
            class="n-ib"
            aria-label={t.resetName}
            title={t.resetName}
            onClick={() => {
              setDraft(undefined);
              onEdit({ name: null });
            }}
          >
            <Icon name="undo" size={20} />
          </button>
        )}
      </div>
      {was && was.name !== thing.name && <p class="n-hint">{t.renameSafe}</p>}

      {(thing.light || dark) && (
        <>
          <div class="n-f">
            <span class="n-fl">
              {t.onlyDark}
              {thing.light && <small>{dark ? t.onlyDarkOn : t.onlyDarkOff}</small>}
            </span>
            <Switch
              on={dark}
              label={t.onlyDark}
              onChange={(on) => {
                setLux(undefined);
                onEdit({ dark: on ? true : null });
              }}
            />
          </div>
          {dark && thing.light === 'measured' && (
            <>
              <div class="n-f">
                <span class="n-fl">
                  <label for={`${id}-lux`}>{t.darkUpTo}</label>
                  {light && <small id={`${id}-luxn`}>{light.lux > 0 ? t.lightNow(shownLux(light.lux), light.dark) : t.lightTooLow}</small>}
                </span>
                <input
                  id={`${id}-lux`}
                  class={luxBad ? 'n-fi n-num n-bad' : 'n-fi n-num'}
                  inputMode="decimal"
                  autocomplete="off"
                  maxLength={8}
                  value={lux ?? String(limitOf(settings, thing.id))}
                  placeholder={String(DARK_LUX)}
                  aria-invalid={luxBad}
                  aria-describedby={[light && `${id}-luxn`, luxBad && `${id}-luxe`].filter(Boolean).join(' ') || undefined}
                  onInput={(event) => {
                    const text = luxText(event.currentTarget.value);
                    // what was filtered out must not stay in the field
                    event.currentTarget.value = text;
                    setLux(text);
                    const value = luxOf(text);
                    if (value !== undefined) {
                      onEdit({ dark: value ?? true });
                    }
                  }}
                  onBlur={() => {
                    if (!luxBad) {
                      setLux(undefined);
                    }
                  }}
                />
                <span class="n-unit">lux</span>
              </div>
              {luxBad && (
                <p class="n-hint n-fe" id={`${id}-luxe`} role="alert">
                  {t.luxBad(LUX_MIN, LUX_MAX)}
                </p>
              )}
            </>
          )}
          {dark && thing.light === 'told' && light && <p class="n-hint">{t.lightTold(light.dark)}</p>}
          {!thing.light && <Alert kind="warn">{t.onlyDarkBlind}</Alert>}
        </>
      )}

      <button type="button" class="n-morebtn" aria-expanded={more} aria-controls={`${id}-more`} onClick={() => onMore(!more)}>
        {t.more}
        <Icon name="chevron" size={20} cls="n-chev" />
      </button>
      <div id={`${id}-more`}>
        {more && (
          <>
            {keys.length > 0 && (
              <>
                <div class="n-f n-stack">
                  <label class="n-fl" for={`${id}-power`}>
                    {t.switchedByLabel}
                  </label>
                  <span class="n-selw">
                    <select id={`${id}-power`} value={power} aria-describedby={`${id}-powerh`} onChange={(event) => onEdit({ power: event.currentTarget.value })}>
                      <option value={thing.id}>{t.itself}</option>
                      {keys.map((other) => (
                        <option key={other.id} value={other.id}>
                          {other.id === powerByBridge ? t.asOnBridge(keyLabel(other)) : keyLabel(other)}
                        </option>
                      ))}
                    </select>
                    <Icon name="chevron" size={20} />
                  </span>
                  <small id={`${id}-powerh`}>{t.switchedByHelp}</small>
                </div>
                {powerGone && (
                  <Alert kind="warn" live>
                    {t.warnOthers(1)}
                  </Alert>
                )}
              </>
            )}

            {range && (
                <div class="n-f n-stack">
                  <span class="n-fl">{t.whiteRange}</span>
                  <div class="n-range">
                    <label>
                      {t.warmest}
                      <input
                        class={whiteBad ? 'n-fi n-num n-bad' : 'n-fi n-num'}
                        inputMode="numeric"
                        value={warmText}
                        aria-invalid={whiteBad}
                        onInput={(event) => setWhite(event.currentTarget.value.replace(/\D/g, ''), coolText)}
                      />
                      <span class="n-unit">K</span>
                    </label>
                    <label>
                      {t.coolest}
                      <input
                        class={whiteBad ? 'n-fi n-num n-bad' : 'n-fi n-num'}
                        inputMode="numeric"
                        value={coolText}
                        aria-invalid={whiteBad}
                        onInput={(event) => setWhite(warmText, event.currentTarget.value.replace(/\D/g, ''))}
                      />
                      <span class="n-unit">K</span>
                    </label>
                    {custom && (
                      <button
                        type="button"
                        class="n-pill"
                        onClick={() => {
                          setWarm(undefined);
                          setCool(undefined);
                          onEdit({ white: null });
                        }}
                      >
                        {t.reset}
                      </button>
                    )}
                  </div>
                  {whiteBad && (
                    <small class="n-fe" role="alert">
                      {t.whiteBad}
                    </small>
                  )}
                </div>
            )}

            {plain.colour && (
              <div class="n-f">
                <span class="n-fl">
                  {t.whiteOnly}
                  <small>{t.whiteOnlyHelp}</small>
                </span>
                <Switch on={!thing.colour} label={t.whiteOnly} onChange={(on) => onEdit({ colour: on ? false : null })} />
              </div>
            )}

            {splittable && (
              <>
                <div class="n-f">
                  <span class="n-fl">
                    {thing.type === 'buttons' ? t.splitKeys : t.splitReadings}
                    {thing.type !== 'buttons' && <small>{t.splitReadingsHelp}</small>}
                  </span>
                  <Switch on={split} label={thing.type === 'buttons' ? t.splitKeys : t.splitReadings} onChange={onSplit} />
                </div>
                {lost > 0 && (
                  <Alert kind="warn" live>
                    {t.warnOthers(lost)}
                  </Alert>
                )}
              </>
            )}

            {block.device.model && (
              <div class="n-kv">
                <span>{t.model}</span>
                <span class="n-v">{block.device.model}</span>
              </div>
            )}
            <div class="n-kv">
              <span>{t.identifier}</span>
              <span class="n-v n-mono" id={`${id}-id`}>
                {thing.id}
              </span>
              <button type="button" class="n-ib" aria-label={t.copy} title={t.copy} onClick={copy}>
                <Icon name={copied === t.copied ? 'check' : 'copy'} size={20} />
              </button>
            </div>
            {copied && (
              <p class="n-hint" role="status">
                {copied}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
