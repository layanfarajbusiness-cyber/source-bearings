import * as React from 'react';
import { Button, Card, CardBody, CardHeader, EmptyState, Icon, LinkButton } from '@procli/ui';

import type { AvailableRepository, ProviderInstallationSummary } from '@procli/contracts';

import { connectRepositoryAction } from '../actions';

/**
 * Repositories the installation grants but which are not connected yet.
 *
 * Read live from GitHub on every page load rather than stored, so the list is
 * always the tenant's real access. A cached copy would keep offering a
 * repository after someone removed it from the installation, and the failure
 * would only surface at the moment of connecting.
 *
 * The branch defaults to the repository's default and is editable before
 * connecting, because the branch worth reading is frequently not
 * `main` — and correcting it afterwards means re-running the analysis.
 */
export function AvailableRepositoryList({
  available,
  installations,
}: {
  available: AvailableRepository[];
  installations: ProviderInstallationSummary[];
}): React.JSX.Element {
  const connectable = available.filter((repository) => !repository.connectedRepositoryId);
  const manageUrl = installations.find((installation) => installation.manageUrl)?.manageUrl;

  return (
    <Card>
      <CardHeader
        title="Available on GitHub"
        description="Repositories this installation can read. Connecting one creates the project it will be analysed under."
        adornment={connectable.length > 0 ? String(connectable.length) : undefined}
        actions={
          manageUrl ? (
            <LinkButton
              variant="quiet"
              size="sm"
              href={manageUrl}
              target="_blank"
              rel="noreferrer noopener"
            >
              Manage repositories
            </LinkButton>
          ) : null
        }
      />

      <CardBody>
        {connectable.length === 0 ? (
          <EmptyState
            icon={<Icon name="scan" size={24} />}
            title={
              available.length === 0
                ? 'This installation shares no repositories.'
                : 'Every shared repository is already connected.'
            }
            description={
              available.length === 0
                ? 'The GitHub App is installed but no repository has been selected for it. Choose repositories on GitHub, then refresh this page.'
                : 'Nothing further to connect here. Add more repositories to the installation on GitHub to see them.'
            }
            actions={
              manageUrl ? (
                <LinkButton
                  variant="primary"
                  href={manageUrl}
                  target="_blank"
                  rel="noreferrer noopener"
                >
                  Choose repositories on GitHub
                </LinkButton>
              ) : undefined
            }
          />
        ) : (
          <ul className="pc-repo__list">
            {connectable.map((repository) => (
              <li key={`${repository.installationId}:${repository.externalId}`} className="pc-repo__row">
                <div className="pc-repo__identity">
                  <span className="pc-repo__name">{repository.fullName}</span>
                  <span className="pc-repo__meta">
                    {repository.visibility} · default branch {repository.defaultBranch}
                  </span>
                </div>

                <form action={connectRepositoryAction} className="pc-repo__connect">
                  <input type="hidden" name="installationId" value={repository.installationId} />
                  <input type="hidden" name="fullName" value={repository.fullName} />

                  <label className="pc-visually-hidden" htmlFor={`branch-${repository.externalId}`}>
                    Branch to analyse for {repository.fullName}
                  </label>
                  <input
                    id={`branch-${repository.externalId}`}
                    className="pc-input pc-input--branch"
                    name="branch"
                    defaultValue={repository.defaultBranch}
                    spellCheck={false}
                    autoComplete="off"
                  />

                  <Button type="submit" variant="secondary" size="sm">
                    Connect
                  </Button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
