'use client';

import * as React from 'react';
import Link from 'next/link';
import { Chip, Icon } from '@procli/ui';

import { Brand } from '../../shared/ui/Brand';
import { ThemeToggle } from './ThemeToggle';

/** Another workspace the reader can switch to from the top bar. */
export interface WorkspaceSwitchEntry {
  readonly projectId: string;
  readonly name: string;
  readonly fullName: string;
  readonly href: string;
}

interface ProjectTopBarProps {
  /** Link back to the repository list. */
  homeHref: string;
  /** The open workspace. Absent on pages that are not inside one. */
  projectName?: string;
  /** Repository and branch, for the persistent project bar. */
  repository?: string;
  /** Every workspace, for the switcher. Omitted outside a workspace. */
  workspaces?: readonly WorkspaceSwitchEntry[];
  currentProjectId?: string;
  /** Present only when the page has a sidebar to toggle. */
  onToggleNavigation?: () => void;
  navigationOpen?: boolean;
}

/**
 * The persistent top bar.
 *
 * It carries identity and global tools only. Anything that changes with the
 * page's filters belongs on the page, not up here.
 */
export function ProjectTopBar({
  homeHref,
  projectName,
  repository,
  workspaces,
  currentProjectId,
  onToggleNavigation,
  navigationOpen,
}: ProjectTopBarProps): React.JSX.Element {
  return (
    <header className="pc-topbar">
      <div className="pc-brand">
        {onToggleNavigation ? (
          <button
            type="button"
            className="pc-iconbutton pc-sidebar__toggle"
            aria-expanded={navigationOpen ?? false}
            aria-controls="project-navigation"
            onClick={onToggleNavigation}
          >
            <Icon name="chevron" size={18} label="Toggle navigation" />
          </button>
        ) : null}
        <Brand href={homeHref} />
      </div>

      {projectName ? (
        <div className="pc-topbar__context">
          {workspaces && workspaces.length > 1 ? (
            <WorkspaceSwitcher
              projectName={projectName}
              workspaces={workspaces}
              currentProjectId={currentProjectId}
            />
          ) : (
            <Chip tone="inverse">{projectName}</Chip>
          )}
          {repository ? <Chip tone="inverse">{repository}</Chip> : null}
        </div>
      ) : null}

      <div className="pc-topbar__tools">
        <ThemeToggle />
      </div>
    </header>
  );
}

/**
 * Moves between workspaces without going back to the list.
 *
 * A native disclosure rather than a custom menu: it opens and closes with the
 * keyboard, announces its state, and needs no script beyond the links in it.
 */
function WorkspaceSwitcher({
  projectName,
  workspaces,
  currentProjectId,
}: {
  projectName: string;
  workspaces: readonly WorkspaceSwitchEntry[];
  currentProjectId?: string;
}): React.JSX.Element {
  return (
    <details className="pc-switcher">
      <summary className="pc-switcher__summary">
        <span className="pc-switcher__label">{projectName}</span>
        <Icon name="chevron" size={14} />
      </summary>
      <ul className="pc-switcher__menu" aria-label="Switch workspace">
        {workspaces.map((workspace) => {
          const current = workspace.projectId === currentProjectId;
          return (
            <li key={workspace.projectId}>
              <Link
                className="pc-switcher__item"
                href={workspace.href}
                aria-current={current ? 'page' : undefined}
              >
                <span className="pc-switcher__name">{workspace.name}</span>
                <span className="pc-switcher__repo">{workspace.fullName}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </details>
  );
}
