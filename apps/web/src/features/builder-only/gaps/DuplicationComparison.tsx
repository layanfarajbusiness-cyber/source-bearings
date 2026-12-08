import * as React from 'react';

import type { DuplicationCandidateDto } from '@procli/contracts';

import { DUPLICATION_LABEL, DUPLICATION_MEANING, limitationInWords } from './language';

/**
 * Two things, side by side, with what is the same and what is not.
 *
 * The differences are as prominent as the similarities, and that is the point.
 * A comparison that showed only what matched would read as an argument for
 * merging, and Source Bearings has no way to know whether two identical validation
 * schemas are a copy-paste or two contracts that happen to agree today and
 * must be free to diverge tomorrow. So every candidate states both sides and
 * the note beneath it argues both ways.
 *
 * There is no merge button, and there will not be one in this phase. A page
 * that can rewrite the repository from a structural similarity is a page that
 * will eventually rewrite it wrongly, and the reader who pressed the button
 * will have had no way to check the claim first.
 *
 * `INTENTIONAL_REUSE` is shown here rather than filtered out. A reader looking
 * at two identical panels on two pages deserves to be told they are one panel;
 * hiding it would leave them wondering why the duplication list did not
 * mention the most duplicated-looking thing on their screen.
 */
function Member({
  member,
  label,
  showOutline,
  headingLevel,
}: {
  member: DuplicationCandidateDto['members'][number];
  label: string;
  showOutline: boolean;
  headingLevel: 'h4' | 'h5';
}): React.JSX.Element {
  const Heading = headingLevel;
  return (
    <section className="pc-dup__side" aria-label={label}>
      <Heading className="pc-dup__name">{member.humanName}</Heading>
      {member.routeSubjectIds.length > 0 ? (
        <p className="pc-dup__routes">
          On {String(member.routeSubjectIds.length)} route
          {member.routeSubjectIds.length === 1 ? '' : 's'}.
        </p>
      ) : null}
      {showOutline ? (
        <ol className="pc-dup__outline">
          {member.normalizedOutline.map((line, index) => (
            // The outline is a normalized structure with repeated entries by
            // nature, so position is the only identity a line has.
            // eslint-disable-next-line react/no-array-index-key
            <li key={`${line}-${String(index)}`}>
              <code>{line}</code>
            </li>
          ))}
        </ol>
      ) : (
        <p className="pc-dup__withheld">
          The structure that was compared is not shown to this reader.
        </p>
      )}
      {member.evidence.length > 0 ? (
        <p className="pc-dup__evidence">
          {String(member.evidence.length)} piece{member.evidence.length === 1 ? '' : 's'} of
          evidence.
        </p>
      ) : null}
    </section>
  );
}

function Candidate({
  candidate,
  routesHref,
  routeNameOf,
  headingLevel,
}: {
  candidate: DuplicationCandidateDto;
  routesHref?: (routeSubjectId: string) => string;
  /** What a route is called on screen. A subject id is not a name. */
  routeNameOf?: (routeSubjectId: string) => string;
  /** One below the heading of whatever holds the comparison, so no level is skipped. */
  headingLevel: 'h3' | 'h4';
}): React.JSX.Element {
  const Heading = headingLevel;
  const sideLevel = headingLevel === 'h3' ? 'h4' : 'h5';
  const [left, right] = candidate.members;
  const showOutline = candidate.members.some(
    (member) =>
      member.normalizedOutline.length > 0 &&
      !member.normalizedOutline[0]?.startsWith('The structure that was compared'),
  );

  const routes = [...new Set(candidate.members.flatMap((member) => member.routeSubjectIds))];

  return (
    <article
      className="pc-dup"
      data-classification={candidate.classification}
      aria-labelledby={`pc-dup-${candidate.id}`}
    >
      <Heading className="pc-dup__title" id={`pc-dup-${candidate.id}`}>
        <span className="pc-gap-badge" data-duplication={candidate.classification}>
          {DUPLICATION_LABEL[candidate.classification]}
        </span>{' '}
        {left?.humanName} and {right?.humanName}
      </Heading>

      <p className="pc-dup__meaning">{DUPLICATION_MEANING[candidate.classification]}</p>
      <p className="pc-dup__confidence">
        Similarity: {String(Math.round(candidate.confidence * 100))} per cent of the normalized
        structure.
      </p>

      <div className="pc-dup__sides">
        {left ? (
          <Member
            member={left}
            label="The first of the two"
            showOutline={showOutline}
            headingLevel={sideLevel}
          />
        ) : null}
        {right ? (
          <Member
            member={right}
            label="The second of the two"
            showOutline={showOutline}
            headingLevel={sideLevel}
          />
        ) : null}
      </div>

      <dl className="pc-dup__facts">
        <dt>What is the same</dt>
        <dd>
          {candidate.sharedDimensions.length > 0
            ? candidate.sharedDimensions.join('; ')
            : 'Nothing beyond the category was established as shared.'}
        </dd>
        <dt>What is different</dt>
        <dd>
          {candidate.differences.length > 0
            ? candidate.differences.join('; ')
            : 'Nothing. The normalized structures are identical.'}
        </dd>
        {candidate.sharedOperations.length > 0 ? (
          <>
            <dt>Operations both perform</dt>
            <dd>{candidate.sharedOperations.join(', ')}</dd>
          </>
        ) : null}
        {candidate.differentOperations.length > 0 ? (
          <>
            <dt>Operations only one performs</dt>
            <dd>{candidate.differentOperations.join(', ')}</dd>
          </>
        ) : null}
      </dl>

      <p className="pc-dup__note">{candidate.consolidationNote}</p>

      {candidate.limitationCodes.length > 0 ? (
        <ul className="pc-dup__limits">
          {candidate.limitationCodes.map((code) => (
            <li key={code}>{limitationInWords(code)}</li>
          ))}
        </ul>
      ) : null}

      {routes.length > 0 && routesHref ? (
        <p className="pc-dup__links">
          Show affected routes:{' '}
          {routes.map((routeSubjectId, index) => (
            <React.Fragment key={routeSubjectId}>
              {index > 0 ? ', ' : ''}
              <a href={routesHref(routeSubjectId)}>
                {routeNameOf?.(routeSubjectId) ?? routeSubjectId}
              </a>
            </React.Fragment>
          ))}
        </p>
      ) : null}
    </article>
  );
}

/**
 * More rows, where there are more.
 *
 * Shared by the two tables that page. A bounded list with no way to ask for
 * the next page is a list that ends silently at its bound, which is the same
 * failure as a truncated analysis reporting itself as complete.
 */
function Pager({
  total,
  offset,
  limit,
  pageHref,
}: {
  total: number;
  offset: number;
  limit: number;
  pageHref?: (offset: number) => string;
}): React.JSX.Element | null {
  if (!pageHref || total <= limit) return null;

  return (
    <nav className="pc-gap-pager" aria-label="More rows">
      {offset > 0 ? <a href={pageHref(Math.max(offset - limit, 0))}>Previous</a> : null}
      {offset + limit < total ? <a href={pageHref(offset + limit)}>Next</a> : null}
    </nav>
  );
}

export function DuplicationComparison({
  candidates,
  total,
  offset = 0,
  limit = candidates.length,
  pageHref,
  routesHref,
  routeNameOf,
  embedded = false,
}: {
  candidates: readonly DuplicationCandidateDto[];
  total: number;
  offset?: number;
  limit?: number;
  pageHref?: (offset: number) => string;
  routesHref?: (routeSubjectId: string) => string;
  routeNameOf?: (routeSubjectId: string) => string;
  /** Drawn inside a finding's detail panel: one heading level down, no panel chrome. */
  embedded?: boolean;
}): React.JSX.Element {
  const Title = embedded ? 'h3' : 'h2';

  return (
    <section
      className={embedded ? 'pc-gaps-embedded' : 'pc-rw-panel pc-gaps-section'}
      aria-labelledby={embedded ? 'pc-gaps-dup-embedded' : 'pc-gaps-dup-title'}
    >
      <div className={embedded ? 'pc-gaps-embedded__head' : 'pc-rw-panel__bar'}>
        <Title
          className={embedded ? undefined : 'pc-rw-panel__bartitle'}
          id={embedded ? 'pc-gaps-dup-embedded' : 'pc-gaps-dup-title'}
        >
          Duplication
        </Title>
        <p className="pc-gaps-section__description">
          Things this application defines more than once, and things that only look as though it
          does.
        </p>
      </div>
      <div className={embedded ? undefined : 'pc-gaps-section__body'}>
        <p className="pc-gap-note">
          Only an exact match between two separately written definitions is presented as confirmed.
          Everything else is advisory, and nothing here is compared by name or by how similar two
          files look. Generated files, migrations, lockfiles and build output are excluded before
          anything is compared.
        </p>

        {candidates.length === 0 ? (
          <p className="pc-gap-empty">
            No duplication candidate was produced for this commit. Read the coverage above before
            reading that as "nothing is duplicated".
          </p>
        ) : (
          <>
            {embedded ? null : (
              <p className="pc-gap-count-line" role="status" aria-live="polite">
                Showing {String(candidates.length)} of {String(total)} comparison
                {total === 1 ? '' : 's'}.
              </p>
            )}
            {candidates.map((candidate) => (
              <Candidate
                key={candidate.id}
                candidate={candidate}
                routesHref={routesHref}
                routeNameOf={routeNameOf}
                headingLevel={embedded ? 'h4' : 'h3'}
              />
            ))}
            <Pager total={total} offset={offset} limit={limit} pageHref={pageHref} />
          </>
        )}
      </div>
    </section>
  );
}
