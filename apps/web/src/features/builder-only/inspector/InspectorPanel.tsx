import * as React from 'react';
import type { PageSourceExcerpt, StaticPageModel } from '@procli/contracts';

import { AVAILABILITY_READINGS } from './availability';
import { defineTerm } from './glossary';
import { derivationPhrase } from './explanation';
import {
  buildInspectorView,
  type ComponentUsageIndex,
  type InspectorFact,
  type InspectorSection,
} from './inspector-model';
import { SourceEvidenceViewer } from './SourceEvidenceViewer';

/**
 * The inspector, in its fixed nine-section order.
 *
 * Every section renders, including the ones with nothing to say, and each one
 * says *why* it has nothing to say. A panel that hid its empty sections would
 * make a reader re-learn the layout on every click; a panel that showed them
 * empty would make "this element triggers nothing" and "this build does not
 * analyse actions" look identical, which is the more expensive mistake.
 *
 * Disclosure runs plain answer → supporting facts → source, in that order and
 * never the other way round. The claim is the product; the facts are what stop
 * the claim being taken further than it should be; the code is the proof. A
 * reader who wants only the first sentence should never have to scroll past a
 * property table to find it.

 */
export function InspectorPanel({
  model,
  selectedNodeId,
  routeNames,
  excerpts,
  repository,
  commitSha,
  componentUsage,
  sourceVisible,
  selectedStateId,
  selectedEvidenceId,
  onSelectEvidence,
  onSelectNode,
  routeHref,
}: {
  model: StaticPageModel;
  selectedNodeId?: string;
  routeNames?: Readonly<Record<string, string>>;
  /** Bounded redacted windows of source, by evidence id. Empty for a reader
   *  who may not see source — which the viewer reports as "not shown". */
  excerpts?: readonly PageSourceExcerpt[];
  repository?: string;
  commitSha?: string;
  componentUsage?: ComponentUsageIndex;
  sourceVisible?: boolean;
  selectedStateId?: string;
  selectedEvidenceId?: string;
  onSelectEvidence?: (evidenceId: string) => void;
  onSelectNode?: (nodeId: string) => void;
  /** A link to another route's workspace. Never a link into the analysed app. */
  routeHref?: (routeSubjectId: string) => string | undefined;
}): React.JSX.Element {
  const view = selectedNodeId
    ? buildInspectorView(model, selectedNodeId, {
        routeNames: routeNames ?? {},
        componentUsage,
        sourceVisible,
        selectedStateId,
      })
    : null;

  if (!view) {
    return (
      <div className="pc-inspector">
        <p className="pc-inspector__idle">
          Select anything on the page to see what it is, where it appears, when it appears, what it
          does, where it leads, and which code produced it.
        </p>
      </div>
    );
  }

  return (
    <div className="pc-inspector">
      <header className="pc-inspector__head">
        <nav className="pc-inspector__crumbs" aria-label="Where this element sits">
          <ol className="pc-inspector__crumblist">
            {view.breadcrumb.map((step, index) => (
              <li className="pc-inspector__crumb" key={step.nodeId}>
                {index === view.breadcrumb.length - 1 ? (
                  <span aria-current="true">{step.label}</span>
                ) : (
                  <button
                    type="button"
                    className="pc-inspector__crumbbutton"
                    onClick={() => onSelectNode?.(step.nodeId)}
                  >
                    {step.label}
                  </button>
                )}
              </li>
            ))}
          </ol>
        </nav>

        <h3 className="pc-inspector__title">{view.heading}</h3>
        <p className="pc-inspector__derivation">
          <span className="pc-inspector__derivationword">{view.derivation}</span>
          <span className="pc-inspector__derivationphrase">{derivationPhrase(view.derivation)}</span>
        </p>
      </header>

      {view.sections.map((section) => (
        <Section key={section.key} section={section} onSelectNode={onSelectNode} routeHref={routeHref}>
          {section.key === 'EVIDENCE' ? (
            <>
              <Chain view={view} />
              <SourceEvidenceViewer
                entries={view.evidenceEntries}
                excerpts={excerpts}
                repository={repository}
                commitSha={commitSha}
                selectedEvidenceId={selectedEvidenceId}
                onSelectEvidence={onSelectEvidence}
              />
            </>
          ) : null}
        </Section>
      ))}
    </div>
  );
}

/**
 * How Source Bearings got from the element to the code, as a list of hops.
 *
 * A list rather than a diagram. The chain is short, it is read once, and a
 * diagram of five nodes costs more to render and to read than the five
 * sentences it would be drawing.
 */
function Chain({
  view,
}: {
  view: NonNullable<ReturnType<typeof buildInspectorView>>;
}): React.JSX.Element | null {
  if (view.chain.length <= 1) return null;

  return (
    <ol className="pc-chain" aria-label="How Source Bearings reached this code">
      {view.chain.map((step, index) => (
        <li className="pc-chain__step" data-kind={step.kind} key={`${step.kind}-${String(index)}`}>
          <span className="pc-chain__text">{step.text}</span>
          <span className="pc-chain__derivation">{step.derivation}</span>
        </li>
      ))}
    </ol>
  );
}

function Section({
  section,
  onSelectNode,
  routeHref,
  children,
}: {
  section: InspectorSection;
  onSelectNode?: (nodeId: string) => void;
  routeHref?: (routeSubjectId: string) => string | undefined;
  children?: React.ReactNode;
}): React.JSX.Element {
  const reading = AVAILABILITY_READINGS[section.availability];

  return (
    <section
      className={[
        'pc-inspector__section',
        section.availability === 'ANSWERED' ? '' : 'pc-inspector__section--unanswered',
      ]
        .filter(Boolean)
        .join(' ')}
      data-section={section.key}
      data-availability={section.availability}
    >
      <header className="pc-inspector__summary">
        <h4 className="pc-inspector__label">{section.title}</h4>
        {section.availability === 'ANSWERED' ? null : (
          // The word as well as the treatment, and the meaning beside the
          // word. A reader checking whether a section is empty or unanalysed is
          // exactly the reader least served by a tint.
          <span className="pc-inspector__flag" title={reading.meaning}>
            {reading.word}
          </span>
        )}
      </header>

      <p className="pc-inspector__answer">{section.answer.claim}</p>

      {section.availability === 'ANSWERED' ? null : (
        <p className="pc-inspector__meaning">{section.availabilityMeaning}</p>
      )}

      <p className="pc-inspector__derivationline">
        <span className="pc-inspector__derivationword">{section.answer.derivation}</span>
        <span className="pc-inspector__derivationphrase">
          {derivationPhrase(section.answer.derivation)}
        </span>
      </p>

      {section.answer.terms.length > 0 ? (
        <dl className="pc-glossary">
          {section.answer.terms.map((term) => (
            <div className="pc-glossary__entry" key={term}>
              <dt className="pc-glossary__term">{term}</dt>
              <dd className="pc-glossary__definition">{defineTerm(term)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      {section.facts.length > 0 ? (
        <ul className="pc-inspector__details">
          {section.facts.map((fact, index) => (
            <Fact
              fact={fact}
              key={`${section.key}-${String(index)}`}
              onSelectNode={onSelectNode}
              routeHref={routeHref}
            />
          ))}
        </ul>
      ) : null}

      {section.answer.limitations.length > 0 ? (
        <ul className="pc-inspector__limitations">
          {section.answer.limitations.map((limitation) => (
            <li className="pc-inspector__limitation" key={limitation.code}>
              {limitation.sentence}{' '}
              <code className="pc-inspector__code">{limitation.code}</code>
            </li>
          ))}
        </ul>
      ) : null}

      {children}
    </section>
  );
}

function Fact({
  fact,
  onSelectNode,
  routeHref,
}: {
  fact: InspectorFact;
  onSelectNode?: (nodeId: string) => void;
  routeHref?: (routeSubjectId: string) => string | undefined;
}): React.JSX.Element {
  const href = fact.routeSubjectId ? routeHref?.(fact.routeSubjectId) : undefined;

  return (
    <li className="pc-inspector__detail">
      <span className="pc-inspector__detaillabel">{fact.label}</span>
      <span className="pc-inspector__detailvalue">{fact.value}</span>
      {fact.derivation ? (
        <span className="pc-inspector__detailderivation">{fact.derivation}</span>
      ) : null}
      {href ? (
        // Opens the route's workspace inside Source Bearings. Never the customer's own
        // application: the replica is a drawing of a page, and a link that
        // navigated the analysed system would make it something else.
        <a className="pc-inspector__detaillink" href={href}>
          Open this route in Source Bearings
        </a>
      ) : null}
      {fact.nodeId && onSelectNode ? (
        <button
          type="button"
          className="pc-inspector__detailbutton"
          onClick={() => onSelectNode(fact.nodeId ?? '')}
        >
          Select it
        </button>
      ) : null}
    </li>
  );
}
