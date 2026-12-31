// Small parts every section uses.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { Icon, type IconName } from '../icons.js';
import type { Strings } from '../strings.js';

/** On or off, at once. The row's text is its label. */
export function Switch({
  id,
  on,
  label,
  disabled,
  onChange,
}: {
  id?: string;
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button type="button" id={id} class="n-sw" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/** One of a few short choices. The arrow keys move the choice, as in any radio group. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
  cls,
}: {
  label: string;
  value: T;
  options: { value: T; text: string; icon?: IconName }[];
  onChange: (value: T) => void;
  cls?: string;
}) {
  const step = (event: KeyboardEvent, index: number) => {
    const by = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (by === 0) {
      return;
    }
    event.preventDefault();
    const next = options[(index + by + options.length) % options.length];
    onChange(next.value);
    const buttons = (event.currentTarget as HTMLElement).parentElement?.querySelectorAll('button');
    buttons?.[options.indexOf(next)]?.focus();
  };
  return (
    <div class={cls ? `n-seg ${cls}` : 'n-seg'} role="radiogroup" aria-label={label}>
      {options.map((option, index) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => step(event, index)}
        >
          {option.icon && <Icon name={option.icon} size={18} />}
          {option.text}
        </button>
      ))}
    </div>
  );
}

export function Alert({
  kind = 'bad',
  icon = 'warn',
  title,
  children,
  live,
}: {
  kind?: 'bad' | 'warn' | 'ok';
  icon?: IconName;
  title?: string;
  children?: ComponentChildren;
  /** Said aloud when it appears. */
  live?: boolean;
}) {
  const cls = kind === 'warn' ? 'n-alert n-aw' : kind === 'ok' ? 'n-alert n-ag' : 'n-alert';
  return (
    <div class={cls} role={live ? (kind === 'bad' ? 'alert' : 'status') : undefined}>
      <Icon name={icon} size={22} />
      <div class="n-tx">
        {title && <b>{title}</b>}
        {children}
      </div>
    </div>
  );
}

/** A password, hidden until somebody asks to see it, and hidden again the next time. */
export function PasswordField({
  id,
  t,
  value,
  bad,
  disabled,
  describedBy,
  onInput,
}: {
  id: string;
  t: Strings;
  value: string;
  bad?: boolean;
  disabled?: boolean;
  describedBy?: string;
  onInput: (value: string) => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div class="n-pw">
      <input
        id={id}
        class={bad ? 'n-in n-bad' : 'n-in'}
        type={shown ? 'text' : ('password' as 'text')}
        value={value}
        disabled={disabled}
        autocomplete="off"
        autocapitalize="off"
        autocorrect="off"
        spellcheck={false}
        aria-invalid={bad}
        aria-describedby={describedBy}
        onInput={(event) => onInput(event.currentTarget.value)}
      />
      <button type="button" class="n-ib" aria-label={shown ? t.hidePassword : t.showPassword} aria-pressed={shown} onClick={() => setShown(!shown)}>
        <Icon name={shown ? 'eyeOff' : 'eye'} size={22} />
      </button>
    </div>
  );
}

/** Something was done; here is what, and the way back if there is one. */
export function Said({ text, undo, t }: { text: string; undo?: () => void; t: Strings }) {
  return (
    <div class="n-said" role="status">
      <Icon name="ok" size={22} />
      <span>{text}</span>
      {undo && (
        <button type="button" class="n-pill" onClick={undo}>
          <Icon name="undo" size={18} />
          {t.undo}
        </button>
      )}
    </div>
  );
}

/** Rows of the shape of what is on its way. */
export function Skeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div class="n-card" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} class="n-row n-line n-tiled n-sk">
          <span class="n-tile" />
          <span class="n-tx">
            <i />
            <i />
          </span>
        </div>
      ))}
    </div>
  );
}
