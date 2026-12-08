import * as React from 'react';
import { StatusBadge } from '@procli/ui';

import type { WorkspaceRunSummary } from '@procli/contracts';

import {
  STALLED_RUN_NOTE,
  adviceFor,
  coverageLabel,
  measuredDetail,
  runPresentation,
} from '../copy/connection-copy';

/**
 * What the last run established about a repository.
 *
 * Deliberately more than a badge. "Workspace built" on its own invites the
 * reader to treat the result as complete, and a run over a truncated archive or
 * a repository the extractor half-understood is not complete. Coverage and
 * limitations sit next to the state, in the same block, so the qualification
 * cannot be read separately from the claim.
 */
export function RunStatus({ run }: { run: WorkspaceRunSummary | null }): React.JSX.Element {
  const presentation = runPresentation(run?.state ?? 'NEVER_RUN');

  return (
    <div className="pc-repo__status">
      <StatusBadge tone={presentation.tone} description={presentation.description} size="sm">
        {presentation.label}
      </StatusBadge>

      {run?.commitSha ? (
        <span className="pc-repo__commit" title={run.commitMessage ?? undefined}>
          <code>{run.commitSha.slice(0, 7)}</code> on {run.branch}
        </span>
      ) : null}

      {run?.state === 'COMPLETED' && run.coverage ? (
        <span className="pc-repo__coverage">
          {/*
            The file count is only stated when there is one. A run read back
            from a stored snapshot does not record how many files it read, and
            "of 0 files understood" reads as a run that saw nothing — which is
            the opposite of what a completed run with coverage means.
          */}
          {run.coverage.filesRead > 0
            ? `${coverageLabel(run.coverage.extractionCoverage)} of ${run.coverage.filesRead} files understood`
            : `${coverageLabel(run.coverage.extractionCoverage)} of this repository understood`}
        </span>
      ) : null}

      {run?.state === 'QUEUED' && run.stalled ? (
        <p className="pc-repo__failure" role="status">
          {STALLED_RUN_NOTE}
        </p>
      ) : null}

      {run?.state === 'FAILED' && run.failure ? (
        <p className="pc-repo__failure" role="alert">
          {adviceFor(run.failure.code).message}{' '}
          {measuredDetail(run.failure) ? `${measuredDetail(run.failure)} ` : ''}
          {adviceFor(run.failure.code).nextStep ?? ''}
          {run.failure.correlationId ? (
            <span className="pc-repo__reference"> Reference {run.failure.correlationId}</span>
          ) : null}
        </p>
      ) : null}

      {run?.coverage?.limitations.length ? (
        <ul className="pc-repo__limitations">
          {run.coverage.limitations.map((limitation) => (
            <li key={limitation}>{limitation}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
