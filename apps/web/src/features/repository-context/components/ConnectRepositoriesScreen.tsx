import * as React from 'react';
import {
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  ErrorState,
  HeroHeader,
  Icon,
  LinkButton,
  MetaList,
  PartialState,
} from '@procli/ui';

import { readConnectionOverview } from '../api/repository-api';
import { adviceFor, runPresentation } from '../copy/connection-copy';
import { REPOSITORIES_PAGE, installStartPath } from '../navigation';
import { AvailableRepositoryList } from './AvailableRepositoryList';
import { ConnectedRepositoryCard } from './ConnectedRepositoryCard';
import { RunProgressRefresher } from './RunProgressRefresher';

/**
 * The repositories page — the product's entrance.
 *
 * Reading order follows the decision the reader is making: whether the
 * integration works at all, then which workspaces already exist and what each
 * has read, then what else could be connected. Anything that failed is stated
 * where it happened rather than as one banner at the top standing in for
 * several different problems.
 *
 * A provider read that fails never empties the page. Connected repositories are
 * this workspace's own record, and GitHub being unreachable does not
 * disconnect them — so they stay, above a notice saying the *available* list is
 * the part that could not be read.
 */
export async function ConnectRepositoriesScreen({
  outcome,
}: {
  /** The result of the last action, carried in the URL by the server actions. */
  outcome?: {
    connected?: string;
    disconnected?: string;
    runStarted?: string;
    connection?: string;
    errorCode?: string;
  };
}): Promise<React.JSX.Element> {
  const result = await readConnectionOverview();

  if (result.status === 'UNAVAILABLE') {
    const advice = adviceFor(result.code);

    return (
      <div className="pc-page">
        <Header />
        <ErrorState
          code={result.code}
          message={advice.message}
          // The server's own words, when it had specifics this page cannot
          // know — the list of missing variables behind SERVICE_NOT_CONFIGURED,
          // for instance. Suppressed when it merely repeats the curated copy.
          detail={result.message}
          correlationId={result.correlationId}
        />
        <Card>
          <CardBody>
            <p className="pc-card__description">
              {advice.nextStep ??
                'Nothing on this page could be read, so it says nothing about what is connected.'}{' '}
              Repositories already connected are unaffected.
            </p>
          </CardBody>
        </Card>
      </div>
    );
  }

  const overview = result.data;
  const anyRunInProgress = overview.connected.some(
    (repository) => runPresentation(repository.latestRun?.state ?? 'NEVER_RUN').inProgress,
  );

  return (
    <div className="pc-page">
      <RunProgressRefresher active={anyRunInProgress} />

      <Header
        actions={
          overview.status === 'CONNECTED' ? (
            <LinkButton variant="onDark" href={installStartPath()}>
              Add another account
            </LinkButton>
          ) : overview.status === 'NOT_CONNECTED' ? (
            <LinkButton variant="primary" href={installStartPath()}>
              Connect GitHub
            </LinkButton>
          ) : null
        }
        meta={
          overview.installations.length > 0 ? (
            <MetaList
              items={overview.installations.map((installation) => ({
                label: installation.accountType === 'Organization' ? 'Organization' : 'Account',
                value:
                  installation.repositorySelection === 'all'
                    ? `${installation.accountLogin} · all repositories`
                    : `${installation.accountLogin} · selected repositories`,
              }))}
            />
          ) : undefined
        }
      />

      <ActionOutcome outcome={outcome} />

      {overview.connected.length > 0 ? (
        <section className="pc-page__section">
          <h2 className="pc-section__heading">
            Workspaces
            <span className="pc-section__count">{overview.connected.length}</span>
          </h2>

          <div className="pc-grid pc-grid--cards">
            {overview.connected.map((repository) => (
              <ConnectedRepositoryCard key={repository.repositoryId} repository={repository} />
            ))}
          </div>
        </section>
      ) : null}

      {overview.status === 'PROVIDER_NOT_CONFIGURED' && overview.unavailability ? (
        <ErrorState
          code={overview.unavailability.code}
          message={overview.unavailability.message}
          correlationId={overview.unavailability.correlationId}
        />
      ) : null}

      {overview.status === 'NOT_CONNECTED' ? <NotConnected /> : null}

      {overview.status === 'CONNECTED' ? (
        <section className="pc-page__section">
          {overview.unavailability ? (
            <PartialState
              unavailableDomain="The list of repositories on GitHub"
              explanation={`${adviceFor(overview.unavailability.code).message} ${
                adviceFor(overview.unavailability.code).nextStep ?? ''
              } Repositories already connected are unaffected and are shown above.`}
            />
          ) : (
            <AvailableRepositoryList
              available={overview.available}
              installations={overview.installations}
            />
          )}
        </section>
      ) : null}
    </div>
  );
}

function Header({
  actions,
  meta,
}: {
  actions?: React.ReactNode;
  meta?: React.ReactNode;
}): React.JSX.Element {
  return (
    <HeroHeader
      title={REPOSITORIES_PAGE.title}
      description={REPOSITORIES_PAGE.purpose}
      help={REPOSITORIES_PAGE.help}
      actions={actions}
      meta={meta}
    />
  );
}

/** The one state where "Connect GitHub" is genuinely the answer. */
function NotConnected(): React.JSX.Element {
  return (
    <Card>
      <CardHeader
        title="Connect your first repository"
        description="Install the GitHub App on your account or organization and choose which repositories to share."
      />
      <CardBody>
        <EmptyState
          icon={<Icon name="scan" size={26} />}
          title="Start with a repository you know."
          description="Each repository gets a workspace for routes, journeys, data flows, and source evidence."
          actions={
            <LinkButton variant="primary" href={installStartPath()}>
              Connect GitHub
            </LinkButton>
          }
        />
      </CardBody>
    </Card>
  );
}

/**
 * What the last action did.
 *
 * Rendered from the URL because the actions redirect: the page the reader lands
 * on is a fresh read of the server's state, and this says which action produced
 * it. A failed action names its cause here rather than leaving the reader to
 * infer it from a list that did not change.
 */
function ActionOutcome({
  outcome,
}: {
  outcome?: {
    connected?: string;
    disconnected?: string;
    runStarted?: string;
    connection?: string;
    errorCode?: string;
  };
}): React.JSX.Element | null {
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

  const message =
    outcome.connection === 'CONNECTED'
      ? 'GitHub is connected. Choose a repository below to start analysing it.'
      : outcome.connection === 'REQUESTED'
        ? 'Your install request was sent to an owner of that GitHub organization. Nothing is connected until they approve it.'
        : outcome.connected
          ? `${outcome.connected} is connected. Scan it to build its workspace.`
          : outcome.runStarted
            ? `A scan started for ${outcome.runStarted}. This page updates itself while it runs.`
            : outcome.disconnected
              ? `${outcome.disconnected} is disconnected. Its earlier scans are kept.`
              : null;

  if (!message) return null;

  return (
    <div className="pc-notice" role="status">
      <div>
        <p className="pc-notice__title">{message}</p>
      </div>
    </div>
  );
}
