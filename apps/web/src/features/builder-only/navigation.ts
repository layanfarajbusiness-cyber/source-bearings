/**
 * Where Source Bearings lives in the URL space.
 *
 * `/understand/repositories` lists the connected repositories. Each one opens
 * its own workspace at `/understand/workspace/:projectId`, where the
 * application inside it is read — Overview, Routes, Journeys, Data Flow and
 * Gaps — and where the repository itself is managed, under Settings.
 *
 * Every helper encodes the project id. It is an opaque identifier from the
 * API, and one containing a slash or a question mark that reaches a link
 * unencoded routes somewhere else entirely — the reader lands on a different
 * project rather than on an error, which is the worst way for this to fail.
 */

import type { IconName } from '@procli/ui';

export const UNDERSTAND_PATH = '/understand';

/** One repository's workspace, or a destination inside it. */
export function builderOnlyProjectPath(projectId: string, segment = ''): string {
  const base = `${UNDERSTAND_PATH}/workspace/${encodeURIComponent(projectId)}`;
  return segment ? `${base}/${segment}` : base;
}

export type BuilderOnlyDestinationKey =
  | 'overview'
  | 'routes'
  | 'journeys'
  | 'data-flow'
  | 'gaps';

export interface BuilderOnlyDestination {
  readonly key: BuilderOnlyDestinationKey;
  readonly label: string;
  readonly segment: string;
  readonly icon: IconName;
  /** What this destination answers, in one sentence, shown on the page. */
  readonly purpose: string;
}

/**
 * Five destinations, and no more.
 *
 * The existing workspace has thirteen system pages, each a lens on the
 * canonical model. They are useful and they are the wrong first thing to show
 * somebody who does not yet know what their application contains — reading
 * them requires understanding Source Bearings's model before understanding your own
 * system. Here they become lenses inside these five rather than peers of them.
 *
 * The icons are chosen from the set the design system already has. `route` and
 * `data` would both read better and neither exists, and growing the icon set
 * is not the foundation's job: an invented name renders as a blank rather than
 * failing to compile, which is the quietest possible regression.
 */
export const BUILDER_ONLY_DESTINATIONS = [
  {
    key: 'overview',
    label: 'Overview',
    segment: '',
    icon: 'scan',
    purpose:
      'What this application contains, how much of it Source Bearings could read, and where to start.',
  },
  {
    key: 'routes',
    label: 'Routes',
    segment: 'routes',
    icon: 'arrow',
    purpose:
      'Every page, API and entry point, in the structure the framework declares — with what contains each route, what reaches it, and the page it renders.',
  },
  {
    key: 'journeys',
    label: 'Journeys',
    segment: 'journeys',
    icon: 'activity',
    purpose:
      'Evidenced paths through the application: entry points, branches, outcomes, and the steps where the evidence stops.',
  },
  {
    key: 'data-flow',
    label: 'Data Flow',
    segment: 'data-flow',
    icon: 'snapshot',
    purpose:
      'One input or output at a time, followed through parsing, validation, transformation, storage and rendered output.',
  },
  {
    key: 'gaps',
    label: 'Gaps',
    segment: 'gaps',
    icon: 'blocker',
    purpose:
      'Where the implementation chain is incomplete: unresolved calls, capabilities nothing reaches, missing states, and probable duplication.',
  },
] as const satisfies readonly BuilderOnlyDestination[];

/**
 * Managing the repository behind a workspace: its connection, its scans, and
 * disconnecting it. Kept apart from the five destinations above because it
 * answers a question about the repository, not about the application in it.
 */
export const WORKSPACE_SETTINGS = {
  label: 'Settings',
  segment: 'settings',
  icon: 'settings',
  purpose:
    'The repository behind this workspace: what is connected, when it was last analysed, and what you can do about it.',
} as const satisfies Omit<BuilderOnlyDestination, 'key'>;

export function builderOnlyDestination(
  key: BuilderOnlyDestinationKey,
): BuilderOnlyDestination {
  const found = BUILDER_ONLY_DESTINATIONS.find((entry) => entry.key === key);
  // Unreachable through the typed key; thrown rather than defaulted so a bad
  // key is a visible failure instead of a page silently claiming to be Overview.
  if (!found) throw new Error(`Unknown Builder Only destination: ${key}`);
  return found;
}
