import * as React from 'react';
import { buildRouteIndex } from '@procli/analysis/builder-only/routes';

import { readConnectedRepositories } from '../../../../../features/builder-only/api/project-api';
import { builderOnlyProjectPath } from '../../../../../features/builder-only/navigation';
import { readBuilderOnlyRouteGraph } from '../../../../../features/builder-only/routes/api';
import { BuilderOnlyWorkspaceShell } from '../../../../../widgets/project-header/BuilderOnlyWorkspaceShell';

/** More than this and the route chooser stops being a chooser; Routes has search. */
const ROUTE_CHOICE_LIMIT = 1500;

/**
 * The workspace shell.
 *
 * The workspace's name is read rather than taken from the route: a route id
 * in the header is an opaque string where a name belongs. When the read fails
 * the id is still shown, because a shell that refused to render would take the
 * whole workspace down over a header — the pages inside report the failure
 * properly.
 *
 * The route list feeds the optional route chooser. A graph that could not be
 * read leaves that chooser empty rather than the shell broken; it is the same
 * request the pages make, so it is shared, not repeated.
 */
export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}): Promise<React.JSX.Element> {
  const { projectId } = await params;
  const [connected, graph] = await Promise.all([
    readConnectedRepositories(),
    readBuilderOnlyRouteGraph(projectId),
  ]);
  const repositories = connected.status === 'OK' ? connected.data : [];
  const current = repositories.find((repository) => repository.projectId === projectId);

  const routes =
    graph.status === 'OK'
      ? buildRouteIndex(graph.data)
          .routes.map((route) => ({
            subjectId: route.subjectId,
            label: route.urlPath ?? route.path,
            application: route.applicationName,
          }))
          .sort(
            (left, right) =>
              left.application.localeCompare(right.application) ||
              left.label.localeCompare(right.label),
          )
          .slice(0, ROUTE_CHOICE_LIMIT)
      : [];

  return (
    <BuilderOnlyWorkspaceShell
      projectId={projectId}
      projectName={current?.projectName ?? projectId}
      repository={current?.fullName}
      workspaces={repositories.map((repository) => ({
        projectId: repository.projectId,
        name: repository.projectName,
        fullName: repository.fullName,
        href: builderOnlyProjectPath(repository.projectId),
      }))}
      routes={routes}
    >
      {children}
    </BuilderOnlyWorkspaceShell>
  );
}
