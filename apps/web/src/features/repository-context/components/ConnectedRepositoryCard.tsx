import * as React from 'react';
import { Button, Card, CardBody, CardHeader, LinkButton } from '@procli/ui';

import type { ConnectedRepositorySummary } from '@procli/contracts';

import { runWorkspaceAction } from '../actions';
import { runPresentation } from '../copy/connection-copy';
import { RunStatus } from './RunStatus';

/**
 * One connected repository: its last scan, and the way into its workspace.
 *
 * Opening the workspace is the primary action once there is something to read
 * in it. Before the first completed scan, scanning is — a workspace with no
 * analysis has nothing to show yet, so the card puts the step that fixes that
 * first. Managing the repository (the branch it reads, its history,
 * disconnecting it) lives in the workspace's settings.
 */
export function ConnectedRepositoryCard({
  repository,
}: {
  repository: ConnectedRepositorySummary;
}): React.JSX.Element {
  const run = repository.latestRun;
  const inProgress = runPresentation(run?.state ?? 'NEVER_RUN').inProgress;
  const branch = run?.branch ?? repository.defaultBranch ?? 'main';
  const analysed = run?.state === 'COMPLETED';

  return (
    <Card density="compact" tone="outlined">
      <CardHeader
        as="h3"
        title={repository.fullName}
        description={
          repository.projectName === repository.name
            ? `Reads ${branch}.`
            : `Reads ${branch} as “${repository.projectName}”.`
        }
        actions={
          repository.workspaceHref ? (
            <LinkButton
              variant={analysed ? 'primary' : 'quiet'}
              size="sm"
              href={repository.workspaceHref}
            >
              Open workspace
            </LinkButton>
          ) : null
        }
      />

      <CardBody>
        <RunStatus run={run} />

        <div className="pc-repo__actions">
          <form action={runWorkspaceAction}>
            <input type="hidden" name="repositoryId" value={repository.repositoryId} />
            <input type="hidden" name="branch" value={branch} />
            <Button
              type="submit"
              variant={analysed ? 'quiet' : 'primary'}
              size="sm"
              // A second run while one is in flight would produce two snapshots
              // of the same commit and no extra information.
              disabledReason={inProgress ? 'A run is already in progress.' : undefined}
            >
              {analysed ? 'Re-scan' : 'Scan now'}
            </Button>
          </form>
        </div>
      </CardBody>
    </Card>
  );
}
