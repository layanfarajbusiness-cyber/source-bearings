import * as React from 'react';

import type { GapFindingView, GapImpactDto } from '@procli/contracts';

import { DuplicationComparison } from './DuplicationComparison';
import { ReconciliationTable } from './ReconciliationTable';
import { AnnotationForm } from './AnnotationForm';
import { ClassificationIcon } from './icons';
import {
  CATEGORY_LABEL,
  CLASSIFICATION_LABEL,
  CLASSIFICATION_MEANING,
  LIFECYCLE_LABEL,
  LIFECYCLE_MEANING,
  limitationInWords,
} from './language';

/**
 * One finding, in the order a reader asks the questions.
 *
 * What was found, why it matters, what it affects, what was expected, what
 * exists instead, the evidence, what the analysis could not do, what to look
 * at, and the reader's own note. The order is not decoration: a reader who
 * stops after the first row of the panel has the two things they need to
 * decide whether to keep reading, and a reader who reaches the end has been
 * told what Source Bearings could not establish *before* being asked to act.
 *
 * "Analysis limitations" sits before "suggested investigation" — to its left
 * on a wide screen, above it on a narrow one — for exactly that reason.
 * Putting the caveats after the advice is how a caveat gets skipped.
 *
 * The panel sits beside the list rather than replacing it, so moving from one
 * cause to the next is one click and the list never loses its place.
 */

/** The order a cause travels outwards, from the control to the data. */
const IMPACT_ORDER: readonly GapImpactDto['kind'][] = [
  'PAGE_ELEMENT',
  'ROUTE',
  'JOURNEY',
  'DATA_FLOW',
  'BACKEND_SUBJECT',
];

const IMPACT_WORDS: Readonly<Record<GapImpactDto['kind'], readonly [string, string]>> = {
  PAGE_ELEMENT: ['page element', 'page elements'],
  ROUTE: ['route', 'routes'],
  JOURNEY: ['journey', 'journeys'],
  DATA_FLOW: ['data flow', 'data flows'],
  BACKEND_SUBJECT: ['backend part', 'backend parts'],
};

export function FindingDetail({
  projectId,
  snapshot,
  view,
  links,
  canAnnotate,
  annotateAction,
  dataFlowHref,
  routesHref,
  closeHref,
}: {
  projectId: string;
  snapshot?: string;
  view: GapFindingView;
  links: {
    readonly routeHref: (routeSubjectId: string) => string;
    readonly journeyHref: (journeyId: string) => string;
    readonly flowHref: (flowId: string) => string;
    readonly pageHref: (routeSubjectId: string, nodeId?: string) => string;
  };
  canAnnotate: boolean;
  annotateAction?: (formData: FormData) => Promise<void>;
  dataFlowHref?: (flowId: string, stepId?: string) => string;
  routesHref?: (routeSubjectId: string) => string;
  /** Where the close control goes: this page with no finding open. */
  closeHref?: string;
}): React.JSX.Element {
  const group = view.group;
  const finding = group.primary;
  const members = [finding, ...group.supporting];

  // One entry per place reached, however many findings under the cause reach
  // it. The impact tree and the counts both read from this.
  const impacts = new Map<string, GapImpactDto>();
  for (const member of members) {
    for (const impact of member.impacts) {
      const key = `${impact.kind}:${impact.id}`;
      if (!impacts.has(key)) impacts.set(key, impact);
    }
  }
  const byKind = IMPACT_ORDER.map((kind) => ({
    kind,
    impacts: [...impacts.values()].filter((impact) => impact.kind === kind),
  })).filter((entry) => entry.impacts.length > 0);

  const impactLink = (impact: GapImpactDto): string | undefined =>
    impact.kind === 'ROUTE'
      ? links.routeHref(impact.id)
      : impact.kind === 'JOURNEY'
        ? links.journeyHref(impact.id)
        : impact.kind === 'DATA_FLOW'
          ? links.flowHref(impact.id)
          : impact.kind === 'PAGE_ELEMENT' && impact.routeSubjectId
            ? links.pageHref(impact.routeSubjectId, impact.id)
            : undefined;

  return (
    <aside
      className="pc-rw-panel pc-gaps-detail"
      aria-labelledby="pc-gaps-detail-title"
      data-classification={finding.classification}
    >
      <div className="pc-rw-panel__head">
        <div className="pc-rw-panel__titlerow">
          <ClassificationIcon classification={finding.classification} size={22} />
          <h2 className="pc-rw-panel__title" id="pc-gaps-detail-title">
            {finding.title}
          </h2>
          {closeHref ? (
            <a className="pc-rw-panel__close" href={closeHref} aria-label="Close this finding">
              <span aria-hidden="true">×</span>
            </a>
          ) : null}
        </div>
        <p className="pc-gaps-detail__pills">
          <span className="pc-gap-badge" data-classification={finding.classification}>
            {CLASSIFICATION_LABEL[finding.classification]}
          </span>
          <span className="pc-gap-badge">{CATEGORY_LABEL[finding.category]}</span>
          <span className="pc-gap-badge" data-lifecycle={finding.lifecycle}>
            {LIFECYCLE_LABEL[finding.lifecycle]}
          </span>
          <span className="pc-gap-badge" data-derivation={finding.derivation}>
            {finding.derivation}
          </span>
        </p>
        <p className="pc-gaps-detail__summary">{CLASSIFICATION_MEANING[finding.classification]}</p>
      </div>

      <div className="pc-gaps-detail__grid">
        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-what">
          <h3 id="pc-gap-detail-what">What Source Bearings found</h3>
          <p>{finding.explanation}</p>
          <p className="pc-gap-note">{LIFECYCLE_MEANING[finding.lifecycle]}</p>
        </section>

        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-why">
          <h3 id="pc-gap-detail-why">Why it matters</h3>
          <p>{finding.impactExplanation}</p>
        </section>

        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-affected">
          <h3 id="pc-gap-detail-affected">What is affected</h3>
          {byKind.length === 0 ? (
            <p className="pc-gap-empty">
              No route, journey or data flow was established as affected. That is not a statement
              that nothing is affected.
            </p>
          ) : (
            <>
              <dl className="pc-gaps-affected">
                {byKind.map((entry) => (
                  <div className="pc-gaps-affected__count" key={entry.kind}>
                    <dt>{IMPACT_WORDS[entry.kind][entry.impacts.length === 1 ? 0 : 1]}</dt>
                    <dd>{String(entry.impacts.length)}</dd>
                  </div>
                ))}
              </dl>
              {members.length > 1 ? (
                <p className="pc-gap-note">
                  One cause, {String(members.length)} findings. Everything they reach is counted
                  once.
                </p>
              ) : null}
            </>
          )}
        </section>

        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-tree">
          <h3 id="pc-gap-detail-tree">Impact tree</h3>
          {/*
            From the cause outwards: the thing this is about, then each kind of
            place it reaches, in the order a person would meet them. An arrow
            says "reaches", never "causes in turn" — the tree is what the
            finding lands on, not a trace of what happens at run time.
          */}
          <ol className="pc-gaps-tree">
            <li className="pc-gaps-tree__level">
              <span className="pc-gaps-tree__kind">Cause</span>
              <span className="pc-gaps-chip pc-gaps-chip--cause">
                {finding.primarySubject.humanName}
              </span>
            </li>
            {byKind.map((entry) => (
              <li className="pc-gaps-tree__level" key={entry.kind}>
                <span className="pc-gaps-tree__kind">
                  {IMPACT_WORDS[entry.kind][entry.impacts.length === 1 ? 0 : 1]}
                </span>
                <ul className="pc-gaps-tree__chips">
                  {entry.impacts.map((impact) => {
                    const href = impactLink(impact);
                    return (
                      <li key={impact.id}>
                        {href ? (
                          <a className="pc-gaps-chip" href={href}>
                            {impact.humanName}
                            {impact.routePattern ? (
                              <span className="pc-gaps-chip__meta"> {impact.routePattern}</span>
                            ) : null}
                          </a>
                        ) : (
                          <span className="pc-gaps-chip">{impact.humanName}</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ol>
        </section>

        <section
          className="pc-gaps-detail__section pc-gaps-detail__section--wide"
          aria-labelledby="pc-gap-detail-expected"
        >
          <h3 id="pc-gap-detail-expected">What was expected, and what exists instead</h3>
          <p>{finding.technicalExplanation}</p>
          <dl className="pc-gap-subjects pc-gaps-facts">
            <div>
              <dt>The thing this is about</dt>
              <dd>
                {finding.primarySubject.humanName}
                {finding.primarySubject.unresolvedTarget ? (
                  <> — the source names “{finding.primarySubject.unresolvedTarget}”</>
                ) : null}
              </dd>
            </div>
            {finding.relatedSubjects.length > 0 ? (
              <div>
                <dt>Related</dt>
                <dd>{finding.relatedSubjects.map((subject) => subject.humanName).join(', ')}</dd>
              </div>
            ) : null}
            <div>
              <dt>How strongly this is established</dt>
              <dd>
                {finding.derivation} · confidence {String(Math.round(finding.confidence * 100))} per
                cent
              </dd>
            </div>
          </dl>
        </section>

        <section
          className="pc-gaps-detail__section pc-gaps-detail__section--wide"
          aria-labelledby="pc-gap-detail-evidence"
        >
          <h3 id="pc-gap-detail-evidence">Evidence</h3>
          {finding.evidence.length === 0 ? (
            <p className="pc-gap-empty">No evidence reference is shown for this finding to you.</p>
          ) : (
            <ul className="pc-gap-evidence pc-gaps-evidence">
              {finding.evidence.map((item) => (
                <li className="pc-gaps-evidence__card" key={item.id}>
                  <span className="pc-gaps-evidence__file">
                    {item.path ? (item.path.split('/').pop() ?? item.path) : item.label}
                  </span>
                  {item.path ? (
                    <code className="pc-gap-evidence__path">
                      {item.path}
                      {item.startLine ? `:${String(item.startLine)}` : ''}
                      {item.endLine && item.endLine !== item.startLine
                        ? `–${String(item.endLine)}`
                        : ''}
                    </code>
                  ) : (
                    <span className="pc-gap-evidence__withheld">
                      Where in the source is not shown to this reader
                    </span>
                  )}
                  {item.path ? <span className="pc-gap-evidence__label">{item.label}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-limits">
          <h3 id="pc-gap-detail-limits">Analysis limitations</h3>
          {group.limitationCodes.length === 0 ? (
            <p>
              Nothing limits this finding. The analysis it rests on was complete for the domains it
              needed.
            </p>
          ) : (
            <ul className="pc-gap-limits">
              {group.limitationCodes.map((code) => (
                <li key={code}>{limitationInWords(code)}</li>
              ))}
            </ul>
          )}
          <p className="pc-gap-note">
            This finding rests on {finding.requiredCoverage.join(', ').toLowerCase()} analysis.
          </p>
        </section>

        <section className="pc-gaps-detail__section" aria-labelledby="pc-gap-detail-next">
          <h3 id="pc-gap-detail-next">Suggested investigation</h3>
          <ol className="pc-gaps-steps">
            <li>
              {finding.recommendation ??
                'Open the places listed above and check them against the evidence before changing anything.'}
            </li>
            {finding.recommendation ? (
              <li>
                Check the evidence above against the places it lists before changing anything.
              </li>
            ) : null}
          </ol>
          <p className="pc-gap-note">
            Source Bearings does not know whether the right answer here is to add the missing thing, remove
            what points at it, or change where it points. It has not changed anything.
          </p>
        </section>
      </div>

      {view.reconciliation ? (
        <ReconciliationTable
          records={[view.reconciliation]}
          total={1}
          dataFlowHref={dataFlowHref}
          embedded
        />
      ) : null}

      {view.duplication ? (
        <DuplicationComparison
          candidates={[view.duplication]}
          total={1}
          routesHref={routesHref}
          embedded
        />
      ) : null}

      <AnnotationForm
        projectId={projectId}
        snapshot={snapshot}
        fingerprint={finding.fingerprint}
        annotation={group.annotation}
        canAnnotate={canAnnotate}
        action={annotateAction}
      />
    </aside>
  );
}

/**
 * The detail panel before anything is chosen.
 *
 * It holds the column open so the list does not jump sideways when a finding
 * is selected, and says what will appear there.
 */
export function FindingDetailIdle({ total }: { total: number }): React.JSX.Element {
  return (
    <aside
      className="pc-rw-panel pc-rw-panel--idle pc-gaps-detail-idle"
      aria-label="Finding detail"
    >
      <div className="pc-rw-panel__idle">
        <span className="pc-rw-panel__idleglyph" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="22"
            height="22"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </span>
        <p className="pc-rw-panel__idletitle">Select a finding</p>
        <p className="pc-rw-panel__idlebody">
          {total > 0
            ? 'Choose a cause in the list to see what Source Bearings found, why it matters, what it reaches and the evidence behind it.'
            : 'When a cause is listed, choosing it shows what Source Bearings found and the evidence behind it here.'}
        </p>
      </div>
    </aside>
  );
}

/**
 * The detail panel for a link to a finding this commit does not hold.
 *
 * Its own message rather than the idle panel, because the reader asked for
 * something specific and deserves to be told it is not here.
 */
export function FindingMissing({ clearHref }: { clearHref: string }): React.JSX.Element {
  return (
    <aside className="pc-rw-panel pc-gaps-detail" aria-labelledby="pc-gaps-missing-title">
      <div className="pc-rw-panel__head">
        <h2 className="pc-rw-panel__title" id="pc-gaps-missing-title">
          That finding is not in this commit
        </h2>
      </div>
      <div className="pc-gaps-detail__body">
        <p className="pc-gap-empty">
          The link names a finding this analysis does not hold. It may belong to another commit, or
          it may have been resolved since the link was made.
        </p>
        <p>
          <a className="pc-rw-button" href={clearHref}>
            Show every finding in this application
          </a>
        </p>
      </div>
    </aside>
  );
}
