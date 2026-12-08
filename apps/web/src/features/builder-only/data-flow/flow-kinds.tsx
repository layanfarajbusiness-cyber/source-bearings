import * as React from 'react';
import type { DataFlowEdgeKind, DataFlowLane, DataFlowOperation } from '@procli/contracts';

/**
 * The few visual families a step and a connection fall into.
 *
 * The analysis names forty-odd operations and seven lanes. A picture needs
 * far fewer: a reader scanning a swim-lane wants to tell an input from a
 * change, a hand-off, a write, an error and something that continues out of
 * sight — and the legend has to be short enough to hold in mind. Every family
 * is also said in words on the node itself, so the tint is never the only
 * signal.
 */
export type FlowNodeKind = 'io' | 'transform' | 'service' | 'persistence' | 'error' | 'async';

export function nodeKind(operation: DataFlowOperation): FlowNodeKind {
  switch (operation) {
    case 'USER_INPUT':
    case 'ROUTE_PARAMETER':
    case 'SEARCH_PARAMETER':
    case 'REQUEST_BODY':
    case 'REQUEST_HEADER':
    case 'REQUEST_COOKIE':
    case 'CONFIGURATION_INPUT':
    case 'LITERAL_DEFAULT':
    case 'RETURNED_RESPONSE':
    case 'REDIRECT_RESULT':
    case 'RENDERED_OUTPUT':
      return 'io';
    case 'FUNCTION_CALL':
    case 'SERVER_ACTION':
    case 'ROUTE_HANDLER':
    case 'SERVICE_CALL':
    case 'INTERNAL_API_CALL':
      return 'service';
    case 'DATABASE_READ':
    case 'DATABASE_CREATE':
    case 'DATABASE_UPDATE':
    case 'DATABASE_UPSERT':
    case 'DATABASE_DELETE':
    case 'CACHE_READ':
    case 'CACHE_WRITE':
    case 'CACHE_DELETE':
      return 'persistence';
    case 'ERROR_OUTPUT':
      return 'error';
    case 'QUEUE_PUBLISH':
    case 'EVENT_EMIT':
    case 'BACKGROUND_PROCESSING':
    case 'EXTERNAL_API_CALL':
    case 'EXTERNAL_BOUNDARY':
    case 'UNRESOLVED_TRANSFORMATION':
      return 'async';
    default:
      return 'transform';
  }
}

export const NODE_KIND_LABELS: Readonly<Record<FlowNodeKind, string>> = {
  io: 'Input or output',
  transform: 'Check or change',
  service: 'Hand-off to code',
  persistence: 'Stored data',
  error: 'Error',
  async: 'Background or external',
};

export const NODE_KIND_ORDER: readonly FlowNodeKind[] = [
  'io',
  'transform',
  'service',
  'persistence',
  'error',
  'async',
];

/** How a connection is drawn: its family decides the stroke, never the meaning. */
export type FlowEdgeVariant = 'flow' | 'conditional' | 'error' | 'deferred';

export function edgeVariant(kind: DataFlowEdgeKind, targetKind?: FlowNodeKind): FlowEdgeVariant {
  if (targetKind === 'error') return 'error';
  if (kind === 'BRANCH_TRUE' || kind === 'BRANCH_FALSE') return 'conditional';
  if (kind === 'ASYNC_HANDOFF' || kind === 'UNRESOLVED' || targetKind === 'async') return 'deferred';
  return 'flow';
}

export const EDGE_VARIANT_LABELS: Readonly<Record<FlowEdgeVariant, string>> = {
  flow: 'Data flow',
  conditional: 'Conditional flow',
  error: 'Into an error',
  deferred: 'Background or unresolved',
};

/**
 * The one short word an arrow carries for its kind.
 *
 * The analysis's own label ("If the check passes carrying “Email”") is the
 * sentence, and it is on the arrow's tooltip and in the text flow. An arrow
 * has room for a word and the fields it carries, not for the sentence.
 */
export const EDGE_KIND_WORDS: Readonly<Record<DataFlowEdgeKind, string | undefined>> = {
  SEQUENCE: undefined,
  BRANCH_TRUE: 'Passes',
  BRANCH_FALSE: 'Otherwise',
  MERGE: 'Merge',
  ASYNC_HANDOFF: 'Later',
  RETURN: 'Back',
  UNRESOLVED: 'Stops',
};

/** What each lane is, in the layer vocabulary a builder already uses. */
export const LANE_CAPTIONS: Readonly<Record<DataFlowLane, string>> = {
  BROWSER_UI: 'User interface',
  NEXT_SERVER: 'App logic',
  SERVICE_DOMAIN: 'Business logic',
  PERSISTENCE: 'Data layer',
  EXTERNAL: 'Other systems',
  ASYNC: 'Background work',
  RETURNED_UI: 'User interface',
};

const PATHS: Readonly<Record<FlowNodeKind | 'group', React.ReactNode>> = {
  io: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 10h6M7 14h10" />
    </>
  ),
  transform: <path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M6 14v6" />,
  service: (
    <>
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <path d="M7 7h.01M7 17h.01" />
    </>
  ),
  persistence: (
    <>
      <ellipse cx="12" cy="5.5" rx="8" ry="2.5" />
      <path d="M4 5.5v13c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-13M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5" />
    </>
  ),
  error: (
    <>
      <path d="M12 3 22 20H2z" />
      <path d="M12 10v4M12 17h.01" />
    </>
  ),
  async: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  group: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
};

/** A decorative glyph: every node also says what it is in words. */
export function FlowIcon({ kind }: { kind: FlowNodeKind | 'group' }): React.JSX.Element {
  return (
    <svg
      className="pc-rw-icon"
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
      {PATHS[kind]}
    </svg>
  );
}

/**
 * The analysis's sentences, with its `quoted` identifiers set as code.
 *
 * The analysis marks names with backticks. Rendered raw they read as stray
 * punctuation; rendered as code they read as what they are.
 */
export function withCode(text: string): React.ReactNode {
  const parts = text.split('`');
  // An unmatched backtick is punctuation, not the start of a name.
  if (parts.length < 3 || parts.length % 2 === 0) return text;
  return parts.map((part, index) =>
    index % 2 === 1 ? (
      // Positions in one fixed sentence; the index is the identity.
      // eslint-disable-next-line react/no-array-index-key
      <code key={index}>{part}</code>
    ) : (
      part
    ),
  );
}
