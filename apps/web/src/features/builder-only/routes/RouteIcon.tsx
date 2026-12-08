import * as React from 'react';
import type { SystemSubjectType } from '@procli/contracts';

/**
 * The small glyphs beside a subject's name.
 *
 * Decorative by construction: every place an icon is drawn also says what the
 * thing is in words, so each glyph is hidden from assistive technology and a
 * missing or unfamiliar one costs nothing but a shape.
 */
export type RouteGlyph =
  | 'app'
  | 'folder'
  | 'group'
  | 'file'
  | 'layout'
  | 'api'
  | 'component'
  | 'action'
  | 'service'
  | 'database'
  | 'unknown';

const PATHS: Readonly<Record<RouteGlyph, React.ReactNode>> = {
  app: (
    <>
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5 12 12l8-4.5M12 12v9" />
    </>
  ),
  folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  group: (
    <>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9 11v4M15 11v4" />
    </>
  ),
  file: (
    <>
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </>
  ),
  layout: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 9h18M9 9v11" />
    </>
  ),
  api: <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />,
  component: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </>
  ),
  action: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
    </>
  ),
  service: (
    <>
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <path d="M7 7h.01M7 17h.01" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="5.5" rx="8" ry="2.5" />
      <path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5" />
    </>
  ),
  unknown: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17h.01" />
    </>
  ),
};

export function RouteIcon({
  glyph,
  className,
}: {
  glyph: RouteGlyph;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      className={['pc-rw-icon', className].filter(Boolean).join(' ')}
      data-glyph={glyph}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[glyph]}
    </svg>
  );
}

/** The glyph for a canonical subject type. */
export function glyphForSubject(type: SystemSubjectType | undefined, isRoute = false): RouteGlyph {
  if (isRoute) return 'file';
  switch (type) {
    case 'APPLICATION':
    case 'SYSTEM':
    case 'PACKAGE':
      return 'app';
    case 'ROUTE_GROUP':
      return 'group';
    case 'LAYOUT':
      return 'layout';
    case 'ROUTE':
    case 'SCREEN':
      return 'file';
    case 'API_ENDPOINT':
    case 'ROUTE_HANDLER':
    case 'RPC_PROCEDURE':
    case 'GRAPHQL_OPERATION':
      return 'api';
    case 'COMPONENT':
    case 'SHARED_COMPONENT':
      return 'component';
    case 'ACTION':
    case 'SERVER_ACTION':
    case 'BACKGROUND_JOB':
    case 'TRANSFORMATION':
    case 'VALIDATION':
      return 'action';
    case 'SERVICE':
    case 'EXTERNAL_INTEGRATION':
    case 'MODULE':
      return 'service';
    case 'DATA_STORE':
    case 'DATA_ENTITY':
    case 'DATA_OPERATION':
    case 'CACHE':
    case 'QUEUE':
      return 'database';
    default:
      return 'unknown';
  }
}
