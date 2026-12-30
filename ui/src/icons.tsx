// The page's own icons: lines on a 24 px grid, two wide, with round ends.
// They show the thing, never a maker's mark. All of them are decoration
// beside a text, so they are hidden from screen readers.
import type { ComponentChildren } from 'preact';

import type { Thing } from '../../src/model/things.js';

function Svg({ children, size = 24, cls }: { children: ComponentChildren; size?: number; cls?: string }) {
  return (
    <svg
      class={cls}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const paths = {
  light: (
    <>
      <path d="M12 3a6 6 0 0 0-4 10.5c.7.7 1 1.6 1 2.5h6c0-.9.3-1.8 1-2.5A6 6 0 0 0 12 3z" />
      <path d="M9.5 19h5M10.5 21.5h3" />
    </>
  ),
  switch: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="3.5" />
      <rect x="9.5" y="7.5" width="5" height="9" rx="1.25" />
      <path d="M9.5 12V8.75c0-.7.55-1.25 1.25-1.25h2.5c.7 0 1.25.55 1.25 1.25V12z" fill="currentColor" />
    </>
  ),
  battery: (
    <>
      <rect x="2.5" y="7" width="16" height="10" rx="2.5" />
      <path d="M21.5 10.5v3M6.5 10.75v2.5" />
    </>
  ),
  outlet: (
    <>
      <rect x="3.5" y="3.5" width="17" height="17" rx="4.5" />
      <path d="M9.25 10v3M14.75 10v3" />
    </>
  ),
  fan: (
    <>
      <circle cx="12" cy="12" r="8.75" />
      <circle cx="12" cy="12" r="1.1" />
      <path d="M12 10.9c-.7-2.1.2-4 2.1-4.7M12.95 12.55c2.2-.45 3.9.75 4.2 2.75M11.05 12.55c-1.5 1.65-3.6 1.45-4.85-.15" />
    </>
  ),
  curtain: (
    <>
      <path d="M3 4h18" />
      <path d="M5 4v16h3.5c.3-3.2-.2-5.6-1-7.5 2.6-1.6 4.1-4.4 4.5-8.5M19 4v16h-3.5c-.3-3.2.2-5.6 1-7.5-2.6-1.6-4.1-4.4-4.5-8.5" />
    </>
  ),
  buttons: (
    <>
      <rect x="6.5" y="2.5" width="11" height="19" rx="3.5" />
      <circle cx="12" cy="8" r="1.75" />
      <path d="M12 13.5v.01M12 17.25v.01" />
    </>
  ),
  temperature: (
    <>
      <path d="M12 3.5a2.25 2.25 0 0 0-2.25 2.25v8.1a4.25 4.25 0 1 0 4.5 0v-8.1A2.25 2.25 0 0 0 12 3.5z" />
      <path d="M12 17.5v-6" />
    </>
  ),
  drop: <path d="M12 3.5c3.2 3.7 5.75 6.8 5.75 10.25a5.75 5.75 0 0 1-11.5 0C6.25 10.3 8.8 7.2 12 3.5z" />,
  contact: (
    <>
      <path d="M6.5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16M4 21h16" />
      <path d="M14 12.25v.01" />
    </>
  ),
  motion: (
    <>
      <circle cx="6.5" cy="12" r="2" />
      <path d="M12 8.25a5.5 5.5 0 0 1 0 7.5M15.75 5a10 10 0 0 1 0 14" />
    </>
  ),
  occupancy: (
    <>
      <circle cx="12" cy="7.75" r="3.75" />
      <path d="M4.75 20.5a7.25 7.25 0 0 1 14.5 0" />
    </>
  ),
  air: <path d="M7 18.5a4.25 4.25 0 0 1-.6-8.46A5.6 5.6 0 0 1 17.2 9.4a4.6 4.6 0 0 1 .3 9.1z" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="3.75" />
      <path d="M12 2.75v1.75M12 19.5v1.75M2.75 12H4.5M19.5 12h1.75M5.45 5.45L6.7 6.7M17.3 17.3l1.25 1.25M5.45 18.55L6.7 17.3M17.3 6.7l1.25-1.25" />
    </>
  ),
  device: (
    <>
      <rect x="4.5" y="9.5" width="15" height="9" rx="2.5" />
      <path d="M8.5 9.5V6M15.5 9.5V6M8.5 14v.01M12 14v.01" />
    </>
  ),
  cards: (
    <>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.75" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.75" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.75" />
      <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.75" />
    </>
  ),
  list: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5v.01M4.5 12v.01M4.5 17.5v.01" />,
  chevron: <path d="M6 9l6 6 6-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  x: <path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  eye: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="3" />
      <path d="M4 4l16 16" />
    </>
  ),
  warn: (
    <>
      <path d="M12 4l9 16H3z" />
      <path d="M12 10v4.5M12 17.25v.01" />
    </>
  ),
  lock: (
    <>
      <rect x="5" y="11" width="14" height="9.5" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </>
  ),
  refresh: <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4v3.75h-3.75" />,
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2.5" />
      <path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </>
  ),
  out: <path d="M14 5h5v5M19 5l-8 8M11 6H7a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-4" />,
  undo: <path d="M8.5 5L4.5 9l4 4M4.5 9h9.75a5.25 5.25 0 0 1 0 10.5H11" />,
  ok: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.5l2.75 2.75L16 9.5" />
    </>
  ),
};

export type IconName = keyof typeof paths;

export function Icon({ name, size, cls }: { name: IconName; size?: number; cls?: string }) {
  return (
    <Svg size={size} cls={cls}>
      {paths[name]}
    </Svg>
  );
}

/** The icon of what an accessory is in the Home app. */
export function iconOf(thing: Thing): IconName {
  if (thing.type !== 'sensor') {
    return thing.type;
  }
  switch (thing.readings?.[0]?.kind) {
    case 'temperature':
      return 'temperature';
    case 'humidity':
    case 'leak':
      return 'drop';
    case 'contact':
      return 'contact';
    case 'occupancy':
      return 'occupancy';
    case 'light':
      return 'sun';
    case 'smoke':
    case 'co':
    case 'co2':
      return 'air';
    default:
      return 'motion';
  }
}

/** A bridge's mark: a wave rising over water, as on the bridges themselves. */
export function Wave({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
      <path d="M2.5 14.5c3.2-.2 4.2-6.5 9-6.5 3.4 0 4.6 3 3.2 4.9" stroke="currentColor" stroke-width="2" />
      <path d="M2.5 19c2.4-1.6 4.8-1.6 7.2 0s4.8 1.6 7.2 0 3.1-1.4 4.6-.6" stroke="currentColor" stroke-opacity=".62" stroke-width="2" />
      <circle cx="19" cy="7.25" r="1.25" fill="currentColor" fill-opacity=".8" />
      <circle cx="16.25" cy="4.25" r=".9" fill="currentColor" fill-opacity=".55" />
    </svg>
  );
}
