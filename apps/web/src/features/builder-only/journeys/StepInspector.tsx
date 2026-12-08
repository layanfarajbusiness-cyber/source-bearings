import * as React from 'react';
import type { JourneyRecord, JourneyStepRecord } from '@procli/analysis/builder-only/journeys';
import { REACHABILITY_SENTENCES, reachabilityOf } from '@procli/analysis/builder-only/journeys';
import type { ExperienceModelDto, PageModelView } from '@procli/contracts';

import { DerivationBadge } from '../components/DerivationBadge';
import { SourceExcerpt, derivationPhrase, readLimitations } from '../inspector';

/**
 * One step, answered in the order a person asks.
 *
 * What screen this is, how they arrived, what control caused it, what
 * conditions apply, what can happen next, what else could have happened, what
 * is unresolved, and what proves it. The last question is the one the rest of
 * the product rests on, so it is answered with a file and a line rather than
 * an assertion — through the existing source viewer, because a second code
 * viewer is a second place for the redaction rules to be applied slightly
 * differently.
 *
 * Every section is rendered on every step, including the ones with nothing to
 * say, and this is the rule the panel most easily loses. A section that
 * disappears when its answer is empty reads as a step with less behind it
 * rather than as a question Source Bearings could not answer, and the two are opposite
 * claims. So "no control brought you here, this is where the path begins" is
 * an answer and occupies the same place as a control would.
 *
 * "What can happen next" and "what else could have happened" are deliberately
 * two questions. The first is this path's own next move; the second is every
 * evidenced alternative it declined. Merging them — which the panel used to do
 * — hides which of the ways out a reader is actually looking at.
 *
 * A step whose evidence a reader may not see says so. It never silently shows
 * fewer sections.
 *
 * It is the storyboard's right-hand panel, in the same frame as the Routes
 * inspector: headed by the move that brought the person here — the thing a
 * reader clicked the connector to ask about — with the screen beneath it, and
 * every answer a disclosure that opens by default. The screen's own identity
 * starts folded, because the card the reader just chose already shows it.
 */
export interface StepInspectorProps {
  readonly journey: JourneyRecord;
  readonly step: JourneyStepRecord;
  readonly model: ExperienceModelDto;
  readonly page?: PageModelView;
  readonly repository?: string;
  readonly commitSha?: string;
  /** Where the close link goes: this page with no step chosen. */
  readonly closeHref: string;
}

export function StepInspector({
  journey,
  step,
  model,
  page,
  repository,
  commitSha,
  closeHref,
}: StepInspectorProps): React.JSX.Element {
  const state = step.stateId ? model.states.find((entry) => entry.id === step.stateId) : undefined;
  const screen = step.screenId
    ? model.screens.find((entry) => entry.id === step.screenId)
    : undefined;

  const interaction = step.arrivedBy?.interactionId
    ? model.interactions.find((entry) => entry.id === step.arrivedBy!.interactionId)
    : undefined;

  // This path's own next move, read from the step that follows rather than
  // from a second traversal. The connector into step n + 1 is by construction
  // the connector out of step n.
  const next = journey.steps.find((entry) => entry.order === step.order + 1);

  const evidence = [
    ...(screen?.evidence ?? []),
    ...(state?.evidence ?? []),
    ...(step.arrivedBy?.evidence ?? []),
  ];

  const excerpts = page?.excerpts ?? [];

  const limitations = readLimitations(
    [...new Set([...step.limitationCodes, ...(step.arrivedBy?.limitationCodes ?? [])])].sort(),
  );

  return (
    <aside className="pc-rw-panel pc-jn-inspector" aria-label="Selected step">
      <header className="pc-rw-panel__head">
        <div className="pc-rw-panel__titlerow">
          <h2 className="pc-rw-panel__title">{step.arrivedBy?.label ?? step.screenName}</h2>
          <a
            className="pc-rw-panel__close"
            href={closeHref}
            aria-label="Close the step explanation"
            title="Close"
          >
            <span aria-hidden="true">×</span>
          </a>
        </div>
        <p className="pc-jn-inspector__identity">
          <span className="pc-jn-inspector__order" aria-hidden="true">
            {step.order}
          </span>
          <span className="pc-jn-inspector__identitytext">
            <span className="pc-jn-inspector__step">
              Step {step.order}: {step.screenName}
            </span>
            {step.routePattern ? (
              <code className="pc-rw-panel__path">{step.routePattern}</code>
            ) : null}
          </span>
          <DerivationBadge derivation={step.derivation} />
        </p>
        <p className="pc-jn-inspector__part">Part of {journey.name}.</p>
      </header>

      <div className="pc-step-inspector">
          <Section title="What screen this is">
            <p>
              {step.screenName}
              {step.routePattern ? ` at ${step.routePattern}` : ''}
              {step.applicationName ? `, in ${step.applicationName}` : ''}.
            </p>
            {state ? <p>Shown in its {state.humanName} state.</p> : null}
            <p className="pc-step-inspector__derivation">
              How well established this step is: {derivationPhrase(step.derivation)}
            </p>
            <p className="pc-step-inspector__ids">
              Route subject {step.routeSubjectId ?? 'not established'}
              {state ? ` · state ${state.id}` : ''}
              {screen ? ` · screen ${screen.id}` : ''}
            </p>
          </Section>

          <Section title="How the person arrived">
            {step.arrivedBy ? (
              <>
                <p>{step.arrivedBy.label}.</p>
                {step.arrivedBy.runtimeRequired ? (
                  <p>
                    Both ends of this move are evidenced in source. The move itself needs a running
                    application to confirm.
                  </p>
                ) : null}
                {step.arrivedBy.asynchronous ? (
                  <p>
                    The request is handed to a background process here. Static analysis does not
                    prove when that work finishes, so being taken and being finished are not the
                    same step.
                  </p>
                ) : null}
              </>
            ) : step.order === 1 ? (
              <p>This is where the path begins. Nothing before it is part of this journey.</p>
            ) : (
              // A declared journey has no connectors: somebody wrote the order
              // down and nothing in the source establishes it. Reading that
              // absence as "step one" told a reader the path began at every
              // step of the declaration.
              <p>
                Nothing in the source establishes how a person gets from step {step.order - 1} to
                this one. The order comes from the declaration, not from the application.
              </p>
            )}
            {screen ? (
              // How this screen stands in the application as a whole, rather
              // than on this one path. Never "unreachable": the analysed entry
              // set is not sufficient to prove that claim, and a comprehensive
              // unreachable-route finding belongs to the Gaps destination.
              <p className="pc-step-inspector__reachability">
                Across the whole application: {REACHABILITY_SENTENCES[reachabilityOf(model, screen.id)]}
              </p>
            ) : null}
          </Section>

          <Section title="What control caused it">
            {interaction ? (
              <>
                <p>
                  {interaction.label} — {interaction.kind.toLowerCase().replace(/_/g, ' ')},
                  triggered on {interaction.eventType.toLowerCase()}.
                </p>
                <p>
                  Destination: {describeTarget(interaction.targetKind)}
                  {interaction.unresolvedTarget ? ` (${interaction.unresolvedTarget})` : ''}.
                </p>
                {interaction.targetScreenId ? (
                  <p className="pc-step-inspector__ids">
                    Destination screen {interaction.targetScreenId}
                  </p>
                ) : null}
                {interaction.targetStateId ? (
                  <p className="pc-step-inspector__ids">
                    Destination state {interaction.targetStateId}
                  </p>
                ) : null}
                {interaction.targetSubjectId ? (
                  <p className="pc-step-inspector__ids">
                    Handler, endpoint or job {interaction.targetSubjectId}
                  </p>
                ) : null}
                {interaction.candidateScreenIds.length > 0 ? (
                  <p className="pc-step-inspector__ids">
                    Screens this destination could match:{' '}
                    {interaction.candidateScreenIds.join(', ')}
                  </p>
                ) : null}
                {interaction.requiredStateId ? (
                  <p>This control is only on the screen in one of its states.</p>
                ) : null}
                <p className="pc-step-inspector__ids">
                  Control {interaction.subjectId ?? interaction.nodeId ?? interaction.id}
                  {interaction.relationshipId ? ` · binding ${interaction.relationshipId}` : ''}
                </p>
              </>
            ) : step.arrivedBy ? (
              <p>
                The move into this step is evidenced, and no control on the previous screen was
                matched to it. What a person does to make it happen is not established.
              </p>
            ) : step.order === 1 ? (
              <p>
                No control brought you here. The path begins at this screen, so there is nothing
                before it that could have been clicked.
              </p>
            ) : (
              <p>
                No control was matched to this step. The declaration says a person arrives here;
                the source does not say what they press to do it.
              </p>
            )}
          </Section>

          <Section title="What conditions apply">
            {state?.conditionSummary || state?.condition || step.arrivedBy?.conditionSummary ? (
              <>
                {state?.conditionSummary ? (
                  <p>This screen is drawn in this state {state.conditionSummary}.</p>
                ) : null}
                {step.arrivedBy?.conditionSummary ? (
                  <p>The move into this step applies {step.arrivedBy.conditionSummary}.</p>
                ) : null}
                {state?.condition ? (
                  <p className="pc-step-inspector__expression">
                    Branch condition as written: <code>{state.condition}</code>
                  </p>
                ) : null}
              </>
            ) : (
              <p>
                No condition was recorded for this step. Nothing in the source narrows when it is
                drawn, which is not the same as a screen that is always drawn.
              </p>
            )}
          </Section>

          <Section title="What can happen next">
            {next && next.arrivedBy ? (
              <p>
                {next.arrivedBy.label}, which leads to step {next.order}: {next.screenName}
                {next.stateName && next.stateKind !== 'DEFAULT'
                  ? ` in its ${next.stateName} state`
                  : ''}
                .
              </p>
            ) : next ? (
              // There is a next step and nothing evidences the move to it —
              // a declared order. Falling through to the journey's ending
              // summary here called every middle step the end of the path.
              <p>
                Step {next.order} is {next.screenName}
                {next.routePattern ? ` at ${next.routePattern}` : ''}. Nothing in the source
                establishes the move to it, so the order is the declaration&rsquo;s rather than
                the application&rsquo;s.
              </p>
            ) : (
              <p>{journey.endingSummary}</p>
            )}
          </Section>

          <Section title="What else could have happened">
            {step.branches.length === 0 ? (
              <p>
                No other evidenced way out of this step was found. That is what was found, not
                proof the screen offers nothing else.
              </p>
            ) : (
              <ul className="pc-step-inspector__list">
                {step.branches.map((branch) => (
                  <li key={branch.connector.transitionId}>
                    {branch.label}
                    {branch.outcome === 'UNRESOLVED' || branch.outcome === 'BROKEN' ? (
                      <span className="pc-step-inspector__branch-note">
                        {' '}
                        — where this alternative leads is not established.
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="What is unresolved or broken">
            {limitations.length === 0 ? (
              <p>Nothing was recorded as unresolved for this step.</p>
            ) : (
              <ul className="pc-step-inspector__list">
                {limitations.map((reading) => (
                  <li key={reading.code}>
                    {reading.sentence}{' '}
                    <code className="pc-step-inspector__code">{reading.code}</code>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="What proves this step">
            {evidence.length === 0 ? (
              <p>
                No evidence reference reached this step. A claim with no provenance is one Source Bearings
                does not stand behind, and it is shown so you can see that rather than being hidden.
              </p>
            ) : (
              <ul className="pc-step-inspector__evidence">
                {evidence.map((item) => (
                  <li key={item.id}>
                    <span className="pc-step-inspector__evidence-label">{item.label}</span>
                    {item.path ? (
                      <span className="pc-step-inspector__evidence-path">
                        {item.path}
                        {item.startLine ? `:${item.startLine}` : ''}
                        {item.endLine && item.endLine !== item.startLine ? `–${item.endLine}` : ''}
                      </span>
                    ) : (
                      <span className="pc-step-inspector__evidence-path">
                        Location withheld for this reader. The claim is still source-backed.
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>

        {excerpts.length > 0 ? (
          <Section title="Source behind this screen">
            <div className="pc-step-inspector__source">
              {excerpts.slice(0, 3).map((excerpt) => (
                <SourceExcerpt
                  key={excerpt.evidenceId}
                  excerpt={excerpt}
                  repository={repository}
                  commitSha={commitSha}
                />
              ))}
            </div>
          </Section>
        ) : null}
      </div>
    </aside>
  );
}

/**
 * One question and its answer in the step inspector.
 */
function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="pc-step-inspector__section">
      <header className="pc-step-inspector__summary">
        <h3 className="pc-step-inspector__term">{title}</h3>
      </header>
      <div className="pc-step-inspector__definition">{children}</div>
    </section>
  );
}

/**
 * What the step column shows before a step is chosen.
 *
 * The column keeps its place so the storyboard does not jump sideways on the
 * first click, and it says what it is for.
 */
export function StepInspectorIdle({ stepCount }: { stepCount: number }): React.JSX.Element {
  return (
    <aside className="pc-rw-panel pc-rw-panel--idle pc-jn-inspector" aria-label="Selected step">
      <div className="pc-rw-panel__idle">
        <span className="pc-rw-panel__idleglyph" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="7" height="14" rx="1.5" />
            <rect x="14" y="5" width="7" height="14" rx="1.5" />
            <path d="M10 12h4" />
          </svg>
        </span>
        <p className="pc-rw-panel__idletitle">No step selected</p>
        <p className="pc-rw-panel__idlebody">
          Choose one of the {stepCount} {stepCount === 1 ? 'step' : 'steps'}, or the action on an
          arrow, to see how a person arrives, what they press, what conditions apply and which
          file and line prove it.
        </p>
      </div>
    </aside>
  );
}

function describeTarget(kind: string): string {
  switch (kind) {
    case 'INTERNAL_SCREEN':
      return 'a screen in this application';
    case 'SAME_SCREEN_STATE':
      return 'another state of this same screen';
    case 'HANDLER':
      return 'a handler, endpoint or action rather than a screen';
    case 'EXTERNAL':
      return 'a destination outside this application';
    case 'CANDIDATES':
      return 'several screens — the source does not say which';
    case 'BROKEN':
      return 'something that does not exist';
    default:
      return 'a destination this analysis could not resolve';
  }
}
