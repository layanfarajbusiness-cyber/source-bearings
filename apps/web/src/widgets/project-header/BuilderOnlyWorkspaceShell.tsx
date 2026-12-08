'use client';

import * as React from 'react';

import { BuilderOnlyTabs } from '../builder-only-navigation/BuilderOnlyTabs';
import { BuilderOnlyTopBar, type RouteChoice } from './BuilderOnlyTopBar';
import type { WorkspaceSwitchEntry } from './ProjectTopBar';

interface BuilderOnlyWorkspaceShellProps {
  projectId: string;
  projectName: string;
  repository?: string;
  /** Every connected workspace, for the project chooser. */
  workspaces?: readonly WorkspaceSwitchEntry[];
  /** Routes for the optional route chooser. Empty when none were read. */
  routes?: readonly RouteChoice[];
  children: React.ReactNode;
}

/**
 * Two navigation rows and the page area for one repository's workspace.
 *
 * The first row is home, the workspace and route choosers, settings and the
 * account; the second is the four sections that read the application. There
 * is no sidebar: Overview is behind the home button, the repository's settings
 * behind the gear, and every other repository behind the account menu.
 */
export function BuilderOnlyWorkspaceShell({
  projectId,
  projectName,
  workspaces = [],
  routes = [],
  children,
}: BuilderOnlyWorkspaceShellProps): React.JSX.Element {
  return (
    <div className="pc-bo-shell">
      <a className="pc-skip-link" href="#main-content">
        Skip to main content
      </a>

      <div className="pc-bo-chrome">
        <React.Suspense fallback={<div className="pc-bo-topbar" />}>
          <BuilderOnlyTopBar
            projectId={projectId}
            projectName={projectName}
            projects={workspaces.map((workspace) => ({
              projectId: workspace.projectId,
              name: workspace.name,
            }))}
            routes={routes}
          />
        </React.Suspense>

        <BuilderOnlyTabs projectId={projectId} />
      </div>

      <main className="pc-bo-main" id="main-content">
        {children}
      </main>
    </div>
  );
}
