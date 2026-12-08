import * as React from 'react';
import Link from 'next/link';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  Icon,
  LinkButton,
  MetaList,
} from '@procli/ui';
import type { BuilderOnlySnapshotSummary, ConnectedRepositorySummary } from '@procli/contracts';

import {
  disconnectRepositoryAction,
  runWorkspaceAction,
} from '../../repository-context/actions';
import { adviceFor, runPresentation } from '../../repository-context/copy/connection-copy';
import { RunProgressRefresher } from '../../repository-context/components/RunProgressRefresher';
import { RunStatus } from '../../repository-context/components/RunStatus';
import { repositoriesPath } from '../../repository-context/navigation';
import { readBuilderOnlyProject, readBuilderOnlySnapshots } from '../api/project-api';
import { ScreenHeader } from '../components/ScreenHeader';
import { WORKSPACE_SETTINGS, builderOnlyProjectPath } from '../navigation';

/** How many snapshots the history shows before it says there are more. */
const HISTORY_LIMIT = 12;

export interface SettingsOutcome {
  readonly runStarted?: string;
  readonly errorCode?: string;
}

/**
 * Managing the repository behind a workspace.
 *
 * Everything here acts on the repository rather than on the application read
 * from it: what is connected, analysing it again, the snapshots it has been
 * analysed at, and disconnecting it. Each action is a plain form posting to the
 * same server actions the repositories page uses, and returns here with its
 * outcome — except a successful disconnect, after which there is no workspace
 * left to manage.
 */
export async function SettingsScreen({
  projectId,
  outcome,
}: {
  projectId: string;
  outcome?: SettingsOutcome;
}): Promise<React.JSX.Element> {
  const [project, snapshots] = await Promise.all([
    readBuilderOnlyProject(projectId),
    readBuilderOnlySnapshots(projectId),
  ]);
  const settingsPath = builderOnlyProjectPath(projectId, WORKSPACE_SETTINGS.segment);

  return (
    <div className="pc-page pc-settings">
      <ScreenHeader title={WORKSPACE_SETTINGS.label} description={WORKSPACE_SETTINGS.purpose} />

      <ActionOutcome outcome={outcome} />

      {project.status === 'UNAVAILABLE' ? (
        <ErrorState
          code={project.code}
          message="The repository behind this workspace could not be read, so nothing here can be changed right now."
          detail={project.message}
          correlationId={project.correlationId}
        />
      ) : project.data.repository ? (
        <>
          <RepositoryCard repository={project.data.repository} />
          <AnalysisCard repository={project.data.repository} returnTo={settingsPath} />
        </>
      ) : (
        <NotConnectedCard />
      )}

      <HistoryCard projectId={projectId} snapshots={snapshots} />

      {project.status === 'OK' && project.data.repository ? (
        <DisconnectCard repository={project.data.repository} returnTo={settingsPath} />
      ) : null}
    </div>
  );
}

function RepositoryCard({
  repository,
}: {
  repository: ConnectedRepositorySummary;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader
        title="Repository"
        description="What this workspace reads. Source Bearings reads it through your GitHub App installation and never stores a token."
      />
      <CardBody>
        <MetaList
          layout="stacked"
          items={[
            { label: 'Repository', value: repository.fullName },
            { label: 'Workspace name', value: repository.projectName },
            { label: 'Provider', value: repository.provider === 'github' ? 'GitHub' : repository.provider },
            { label: 'Default branch', value: repository.defaultBranch ?? 'Not recorded' },
            { label: 'Visibility', value: repository.visibility ?? 'Not recorded' },
            { label: 'Connected', value: repository.connectedAt.slice(0, 10) },
          ]}
        />
      </CardBody>
    </Card>
  );
}

/**
 * The last run, and running it again.
 *
 * The branch is editable because a workspace is not tied to one branch: reading
 * a feature branch before it merges is ordinary work. It defaults to the branch
 * the last run read, then to the repository's default.
 */
function AnalysisCard({
  repository,
  returnTo,
}: {
  repository: ConnectedRepositorySummary;
  returnTo: string;
}): React.JSX.Element {
  const run = repository.latestRun;
  const inProgress = runPresentation(run?.state ?? 'NEVER_RUN').inProgress;
  const branch = run?.branch ?? repository.defaultBranch ?? 'main';

  return (
    <Card>
      <RunProgressRefresher active={inProgress} />
      <CardHeader
        title="Analysis"
        description="Every destination in this workspace reads the most recent completed analysis. Run it again after the repository changes."
      />
      <CardBody>
        <RunStatus run={run} />

        <form action={runWorkspaceAction} className="pc-form pc-form--inline">
          <input type="hidden" name="repositoryId" value={repository.repositoryId} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <label className="pc-field pc-field--grow">
            <span className="pc-field__label">Branch</span>
            <input
              className="pc-input pc-input--mono"
              name="branch"
              defaultValue={branch}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <div className="pc-form__actions">
            <Button
              type="submit"
              variant="primary"
              size="sm"
              // A second run while one is in flight would produce two snapshots
              // of the same commit and no extra information.
              disabledReason={inProgress ? 'A run is already in progress.' : undefined}
            >
              {run?.state === 'COMPLETED' ? 'Re-scan' : 'Scan now'}
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

/**
 * The snapshots this workspace has been analysed at, newest first.
 *
 * Each analysed one opens Overview pinned to it, which is how a reader looks
 * at the application as it was rather than as it is.
 */
function HistoryCard({
  projectId,
  snapshots,
}: {
  projectId: string;
  snapshots: Awaited<ReturnType<typeof readBuilderOnlySnapshots>>;
}): React.JSX.Element {
  return (
    <Card>
      <CardHeader
        title="Scan history"
        description="The commits this workspace has read. Open an analysed one to see the application as it was then."
      />
      <CardBody>
        {snapshots.status === 'UNAVAILABLE' ? (
          <ErrorState
            code={snapshots.code}
            message="The scan history could not be read. That says nothing about whether scans ran."
            correlationId={snapshots.correlationId}
          />
        ) : snapshots.data.snapshots.length === 0 ? (
          <EmptyState
            icon={<Icon name="snapshot" size={26} />}
            title="Not scanned yet."
            description="Run the first scan above and it will be listed here."
          />
        ) : (
          <>
            <ul className="pc-list" aria-label="Scan history">
              {snapshots.data.snapshots.slice(0, HISTORY_LIMIT).map((snapshot) => (
                <SnapshotRow key={snapshot.snapshotId} projectId={projectId} snapshot={snapshot} />
              ))}
            </ul>
            {snapshots.data.snapshots.length > HISTORY_LIMIT ? (
              <p className="pc-muted">
                Showing the {HISTORY_LIMIT} most recent of {snapshots.data.snapshots.length} scans.
              </p>
            ) : null}
          </>
        )}
      </CardBody>
    </Card>
  );
}

function SnapshotRow({
  projectId,
  snapshot,
}: {
  projectId: string;
  snapshot: BuilderOnlySnapshotSummary;
}): React.JSX.Element {
  const captured = snapshot.capturedAt.slice(0, 16).replace('T', ' ');

  return (
    <li className="pc-list__item">
      <div className="pc-list__main">
        <p className="pc-list__title">
          <code>{snapshot.commitSha.slice(0, 7)}</code> on {snapshot.branchName}
        </p>
        <p className="pc-list__description">
          Captured {captured} UTC · {snapshot.analysed ? 'Analysed' : 'Not analysed'}
        </p>
      </div>
      <div className="pc-list__aside">
        {snapshot.analysed ? (
          <Link
            className="pc-button pc-button--quiet pc-button--sm"
            href={`${builderOnlyProjectPath(projectId)}?snapshot=${encodeURIComponent(snapshot.snapshotId)}`}
          >
            Open this scan
          </Link>
        ) : null}
      </div>
    </li>
  );
}

/**
 * Disconnecting, behind an explicit confirmation.
 *
 * A required checkbox rather than a script-driven dialog: the browser refuses
 * to submit until it is ticked, so the confirmation holds with scripts off and
 * is announced like any other form field.
 */
function DisconnectCard({
  repository,
  returnTo,
}: {
  repository: ConnectedRepositorySummary;
  returnTo: string;
}): React.JSX.Element {
  return (
    <Card tone="outlined" className="pc-settings__danger">
      <CardHeader
        title="Disconnect this repository"
        description="Source Bearings stops reading it. The scans already taken are kept, and connecting the same repository again reopens this workspace."
      />
      <CardBody>
        <form action={disconnectRepositoryAction} className="pc-form">
          <input type="hidden" name="repositoryId" value={repository.repositoryId} />
          <input type="hidden" name="fullName" value={repository.fullName} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <label className="pc-settings__confirm">
            <input type="checkbox" name="confirm" required />
            <span>
              I understand that <strong>{repository.fullName}</strong> will no longer be analysed.
            </span>
          </label>
          <div className="pc-form__actions">
            <Button type="submit" variant="quiet" size="sm">
              Disconnect repository
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function NotConnectedCard(): React.JSX.Element {
  return (
    <Card>
      <CardBody>
        <EmptyState
          icon={<Icon name="scan" size={26} />}
          title="This repository is not connected."
          description="It was disconnected, so it is no longer analysed. Its earlier scans are kept below. Connect it again from your repositories to resume."
          actions={
            <LinkButton variant="primary" href={repositoriesPath()}>
              Go to repositories
            </LinkButton>
          }
        />
      </CardBody>
    </Card>
  );
}

function ActionOutcome({ outcome }: { outcome?: SettingsOutcome }): React.JSX.Element | null {
  if (!outcome) return null;

  if (outcome.errorCode) {
    const advice = adviceFor(outcome.errorCode);
    return (
      <ErrorState
        code={outcome.errorCode}
        message={advice.message}
        previousDataValid
        actions={
          advice.nextStep ? <span className="pc-notice__body">{advice.nextStep}</span> : undefined
        }
      />
    );
  }

  if (!outcome.runStarted) return null;

  return (
    <div className="pc-notice" role="status">
      <div>
        <p className="pc-notice__title">
          A scan started for {outcome.runStarted}. This page updates itself while it runs.
        </p>
      </div>
    </div>
  );
}
