'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

import { Glyph } from '../../features/builder-only/components/Glyph';
import {
  WORKSPACE_SETTINGS,
  builderOnlyProjectPath,
} from '../../features/builder-only/navigation';
import { repositoriesPath } from '../../features/repository-context/navigation';
import { ThemeToggle } from './ThemeToggle';

export interface ProjectChoice {
  readonly projectId: string;
  readonly name: string;
}

/** One route the chooser offers, already labelled by its application. */
export interface RouteChoice {
  readonly subjectId: string;
  readonly label: string;
  readonly application: string;
}

interface BuilderOnlyTopBarProps {
  projectId: string;
  projectName: string;
  /** Every workspace this reader can open. Empty when the list could not be read. */
  projects: readonly ProjectChoice[];
  /** Routes of the current workspace, for the optional route chooser. */
  routes: readonly RouteChoice[];
}

/**
 * The first navigation row, as drawn: one group of home, the two stacked
 * choosers, settings and the account.
 *
 * Home leads back to the overview. The two choosers sit together because they
 * answer one question at two scales — which repository, and optionally which
 * route in it — and choosing a route opens it on the application map, where
 * its neighbourhood is drawn. Settings manages the repository behind this
 * workspace; the account holds everything that is about the reader.
 */
export function BuilderOnlyTopBar({
  projectId,
  projectName,
  projects,
  routes,
}: BuilderOnlyTopBarProps): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname() ?? '';
  const searchParams = useSearchParams();
  const overviewHref = builderOnlyProjectPath(projectId);
  const routesHref = builderOnlyProjectPath(projectId, 'routes');
  const settingsHref = builderOnlyProjectPath(projectId, WORKSPACE_SETTINGS.segment);
  const selectedRoute = pathname === routesHref ? (searchParams?.get('route') ?? '') : '';

  // The current workspace is always an option, even when the list could not
  // be read: a chooser that forgot where you are would read as a different one.
  const projectOptions = projects.some((project) => project.projectId === projectId)
    ? projects
    : [{ projectId, name: projectName }, ...projects];

  const routeGroups = React.useMemo(() => {
    const groups = new Map<string, RouteChoice[]>();
    for (const route of routes) {
      const group = groups.get(route.application) ?? [];
      group.push(route);
      groups.set(route.application, group);
    }
    return [...groups.entries()];
  }, [routes]);

  return (
    <header className="pc-bo-topbar">
      <div className="pc-bo-topbar__group">
        <Link
          className="pc-bo-tool pc-bo-tool--home"
          href={overviewHref}
          aria-current={pathname === overviewHref ? 'page' : undefined}
          title="Overview"
        >
          <Glyph name="home" size={26} label="Overview" />
        </Link>

        <div className="pc-bo-choosers">
          <label className="pc-bo-chooser">
            <span className="pc-visually-hidden">Choose the project (repo)</span>
            <span className="pc-bo-chooser__prefix" aria-hidden="true">
              Project (repo)
            </span>
            <select
              className="pc-bo-chooser__select"
              value={projectId}
              onChange={(event) => router.push(builderOnlyProjectPath(event.target.value))}
            >
              {projectOptions.map((project) => (
                <option key={project.projectId} value={project.projectId}>
                  {project.name}
                </option>
              ))}
            </select>
          </label>

          <label className="pc-bo-chooser pc-bo-chooser--route">
            <span className="pc-visually-hidden">Choose the route (optional)</span>
            <select
              className="pc-bo-chooser__select"
              value={selectedRoute}
              disabled={routes.length === 0}
              onChange={(event) => {
                const route = event.target.value;
                router.push(
                  route
                    ? `${routesHref}?${new URLSearchParams({ route, view: 'map' }).toString()}`
                    : routesHref,
                );
              }}
            >
              <option value="">
                {routes.length === 0 ? 'No routes read' : 'Choose the route (optional)'}
              </option>
              {routeGroups.length === 1
                ? routeGroups[0]![1].map((route) => (
                    <option key={route.subjectId} value={route.subjectId}>
                      {route.label}
                    </option>
                  ))
                : routeGroups.map(([application, group]) => (
                    <optgroup key={application} label={application}>
                      {group.map((route) => (
                        <option key={route.subjectId} value={route.subjectId}>
                          {route.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
            </select>
          </label>
        </div>

        <Link
          className="pc-bo-tool pc-bo-tool--settings"
          href={settingsHref}
          aria-current={pathname === settingsHref ? 'page' : undefined}
          title={WORKSPACE_SETTINGS.label}
        >
          <Glyph name="gear" size={26} label={WORKSPACE_SETTINGS.label} />
        </Link>

        <AccountMenu />
      </div>
    </header>
  );
}

/**
 * The reader's own things: every repository, API keys, help and the theme.
 *
 * A disclosure rather than a script-driven popover, so it opens without
 * JavaScript; the script only adds closing on Escape and on a click outside.
 */
function AccountMenu(): React.JSX.Element {
  const menu = React.useRef<HTMLDetailsElement>(null);

  React.useEffect(() => {
    function close(event: MouseEvent | KeyboardEvent): void {
      const element = menu.current;
      if (!element?.open) return;
      if (
        event instanceof KeyboardEvent
          ? event.key === 'Escape'
          : !element.contains(event.target as Node)
      ) {
        element.open = false;
      }
    }
    document.addEventListener('click', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', close);
    };
  }, []);

  return (
    <details className="pc-bo-account" ref={menu}>
      <summary className="pc-bo-tool pc-bo-tool--account" title="Account">
        <Glyph name="person" size={26} label="Account" />
      </summary>
      <div className="pc-bo-account__panel">
        <p className="pc-bo-account__heading">Account</p>
        <Link className="pc-bo-account__item" href={repositoriesPath()}>
          All repositories
        </Link>
        <Link className="pc-bo-account__item" href="/settings/api-keys">
          API keys
        </Link>
        <div className="pc-bo-account__theme">
          <span>Theme</span>
          <ThemeToggle />
        </div>
      </div>
    </details>
  );
}
