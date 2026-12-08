import * as React from 'react';

import { repositoriesPath } from '../../features/repository-context/navigation';
import { ProjectTopBar } from './ProjectTopBar';

/**
 * The shell for pages outside any one workspace — the repository list.
 *
 * The same top bar as a workspace, without a sidebar: there is no application
 * to navigate yet, only a choice of which one to open.
 */
export function RepositoriesShell({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="pc-shell pc-shell--single">
      <a className="pc-skip-link" href="#main-content">
        Skip to main content
      </a>

      <ProjectTopBar homeHref={repositoriesPath()} />

      <main className="pc-main" id="main-content">
        {children}
      </main>
    </div>
  );
}
