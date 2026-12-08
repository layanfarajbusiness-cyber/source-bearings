import * as React from 'react';
import type { DataFlowDto, DataFlowView, DataFlowValueDto } from '@procli/contracts';
import { OPERATION_LABELS, LANE_LABELS } from '@procli/analysis/builder-only/data-flow';

import { DerivationBadge } from '../components/DerivationBadge';
import { SourceExcerpt } from '../inspector';
import { FlowIcon, nodeKind, withCode } from './flow-kinds';
import { dataFlowHref, type DataFlowQueryParameters } from './query';

/**
 * One step, explained.
 *
 * Seven questions in a fixed order — what enters, what this does, what leaves,
 * why Source Bearings believes it, what conditions apply, what can fail, what is
 * unresolved — followed by the field mapping and the lines that prove it. The
 * order is fixed so a reader who has read one step knows where to look in the
 * next.
 *
 * None of these sentences is written here. They are composed in the analysis
 * from what the walk recorded, so the prose on screen cannot say more than the
 * model established; this component only decides where each sentence goes.
 *
 * It is the panel beside the swim-lane, in the same shape as the route
 * inspector: sections are disclosures, the ones a reader reaches for first
 * open by default, and the way to the neighbouring steps sits at the foot so
 * a reader can walk the flow one step at a time without going back to the
 * picture.
 *
 * The source window is the Phase 4 viewer, reused rather than rebuilt. A
 * second code viewer would be a second place for the escaping rules to be got
 * slightly wrong, and repository source rendered as markup is how an analysed
 * repository attacks the person analysing it.
 */
export function StepInspector({
  view,
  stepId,
  parameters,
  basePath,
  repository,
  routeHref,
}: {
  view: DataFlowView;
  stepId: string;
  parameters: DataFlowQueryParameters;
  basePath: string;
  repository?: string;
  /** Where a step's route link goes, when the step names a route. */
  routeHref?: (routeSubjectId: string) => string;
}): React.JSX.Element {
  const flow: DataFlowDto = view.flow;
  const position = flow.steps.findIndex((entry) => entry.id === stepId);
  const step = flow.steps[position];

  const closeHref = dataFlowHref(basePath, parameters, { step: undefined });

  if (!step) {
    return (
      <aside className="pc-rw-panel pc-rw-panel--idle pc-df-inspector" aria-label="Selected step">
        <div className="pc-rw-panel__idle">
          <span className="pc-rw-panel__idleglyph">
            <FlowIcon kind="async" />
          </span>
          <h2 className="pc-rw-panel__idletitle">Step inspector</h2>
          <p className="pc-rw-panel__idlebody pc-flow-empty">
            That step is not part of this flow. It may belong to another trace, or to another
            commit.
          </p>
          <a className="pc-rw-link" href={closeHref}>
            Clear the selection
          </a>
        </div>
      </aside>
    );
  }

  const values = new Map(flow.values.map((value) => [value.id, value]));
  const excerpts = new Map(view.excerpts.map((excerpt) => [excerpt.evidenceId, excerpt]));

  const incoming = flow.edges.filter((edge) => edge.toStepId === step.id);
  const outgoing = flow.edges.filter((edge) => edge.fromStepId === step.id);
  const stepsById = new Map(flow.steps.map((entry) => [entry.id, entry]));
  const previous = position > 0 ? flow.steps[position - 1] : undefined;
  const next = position < flow.steps.length - 1 ? flow.steps[position + 1] : undefined;

  // A step inside a collapsed section is not drawn. Walking to one opens its
  // section, so the card the inspector describes is also on the picture.
  const outermost = flow.groups[0]?.id;
  const selectHref = (targetId: string): string => {
    const target = stepsById.get(targetId);
    const group = target?.groupId && target.groupId !== outermost ? target.groupId : undefined;
    return dataFlowHref(basePath, parameters, {
      step: targetId,
      ...(group ? { group } : {}),
    });
  };

  const kind = nodeKind(step.operation);

  return (
    <aside className="pc-rw-panel pc-df-inspector" aria-label="Selected step">
      <div className="pc-rw-panel__bar">
        <p className="pc-rw-panel__bartitle">Step inspector</p>
        <a
          className="pc-rw-panel__close"
          href={closeHref}
          aria-label="Close the step explanation"
          title="Close"
        >
          <span aria-hidden="true">×</span>
        </a>
      </div>
      <header className="pc-rw-panel__head">
        <div className="pc-rw-panel__titlerow pc-df-inspector__titlerow">
          <span className="pc-df-node__icon" data-kind={kind}>
            <FlowIcon kind={kind} />
          </span>
          <h2 className="pc-rw-panel__title pc-df-inspector__title">{withCode(step.label)}</h2>
          <DerivationBadge derivation={step.derivation} />
        </div>
        <p className="pc-df-inspector__meta">
          Step {position + 1} of {flow.steps.length} · {OPERATION_LABELS[step.operation]} ·{' '}
          {LANE_LABELS[step.lane]}
        </p>
      </header>

      <div className="pc-flow-step">
        <Section title="What enters">
          <p className="pc-flow-step__answer">{step.explanation.entering}</p>
          <ValueList ids={step.inputValueIds} values={values} />
        </Section>

        <Section title="What this step does">
          <p className="pc-flow-step__answer">{step.explanation.action}</p>
          {step.technicalSymbol ? (
            <p className="pc-flow-step__symbol">
              <code>{step.technicalSymbol}</code>
            </p>
          ) : null}
        </Section>

        <Section title="What leaves">
          <p className="pc-flow-step__answer">{step.explanation.leaving}</p>
          <ValueList ids={step.outputValueIds} values={values} />
        </Section>

        <Section title="What conditions apply">
          {step.conditionSummary ? (
            <p className="pc-flow-step__symbol">{step.conditionSummary}</p>
          ) : null}
          <p className="pc-flow-step__answer">{step.explanation.conditions}</p>
        </Section>

        <Section title="Field mapping" count={step.mappings.length}>
          {step.mappings.length === 0 ? (
            <p className="pc-flow-empty">
              No field-level mapping was established for this step.
            </p>
          ) : (
            <table className="pc-df-stepmap">
              <caption className="pc-visually-hidden">
                What this step does to each value: the value going in, the operation, and the value
                coming out.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Input</th>
                  <th scope="col">Operation</th>
                  <th scope="col">Output</th>
                </tr>
              </thead>
              <tbody>
                {step.mappings.map((mapping) => (
                  <tr key={mapping.id}>
                    <td>{names(mapping.inputValueIds, values)}</td>
                    <td>{withCode(mapping.summary)}</td>
                    <td>{names(mapping.outputValueIds, values)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>

        <Section title="Why Source Bearings believes it">
          <p className="pc-flow-step__answer">{step.explanation.belief}</p>
        </Section>

        <Section title="What can fail">
          <p className="pc-flow-step__answer">{step.explanation.failures}</p>
        </Section>

        <Section title="What is unresolved" count={step.limitationCodes.length || undefined}>
          <p className="pc-flow-step__answer">{step.explanation.unresolved}</p>
          {step.limitationCodes.length > 0 ? (
            <>
              <h4 className="pc-flow-step__subhead">What was not established</h4>
              <ul className="pc-flow-step__limitations">
                {step.limitationCodes.map((code) => (
                  <li key={code}>
                    <code>{code}</code>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Section>

        {step.store ? (
          <Section title="Stored data">
            <dl className="pc-flow-step__facts">
              <div>
                <dt>Operation</dt>
                <dd>{step.store.operation.replace(/_/g, ' ').toLowerCase()}</dd>
              </div>
              <div>
                <dt>Entity</dt>
                <dd>{step.store.entityName ?? 'Not established'}</dd>
              </div>
              <div>
                <dt>Adapter</dt>
                <dd>{step.store.adapter}</dd>
              </div>
              <div>
                <dt>Fields written</dt>
                <dd>
                  {step.store.writtenFields.length > 0
                    ? step.store.writtenFields.join(', ')
                    : 'Not established from the source'}
                </dd>
              </div>
              <div>
                <dt>Fields read</dt>
                <dd>
                  {step.store.readFields.length > 0
                    ? step.store.readFields.join(', ')
                    : 'Not established from the source'}
                </dd>
              </div>
              <div>
                <dt>Filtered on</dt>
                <dd>
                  {step.store.filterKeys.length > 0
                    ? step.store.filterKeys.join(', ')
                    : 'Not established from the source'}
                </dd>
              </div>
              {step.store.inTransaction ? (
                <div>
                  <dt>Transaction</dt>
                  <dd>This change is inside a transaction the source opens.</dd>
                </div>
              ) : null}
            </dl>
          </Section>
        ) : null}

        <Section title="Evidence" count={step.evidence.length || undefined}>
          {step.evidence.length === 0 ? (
            <p className="pc-flow-empty">
              No source location was recorded for this step. That is a statement about the
              analysis, not about whether code exists.
            </p>
          ) : (
            step.evidence.map((evidence) => (
              <SourceExcerpt
                key={evidence.id}
                excerpt={excerpts.get(evidence.id)}
                reference={evidence}
                relevance={evidence.label}
                repository={repository}
                commitSha={flow.commitSha}
              />
            ))
          )}
        </Section>

        <Section title="Before and after">
          <h4 className="pc-flow-step__subhead">Before</h4>
          {incoming.length === 0 ? (
            <p className="pc-flow-empty">Nothing precedes this step; it is where the flow starts.</p>
          ) : (
            <ul className="pc-flow-step__neighbours">
              {incoming.map((edge) => (
                <li key={edge.id}>
                  <a href={selectHref(edge.fromStepId)}>
                    {withCode(stepsById.get(edge.fromStepId)?.label ?? 'An earlier step')}
                  </a>
                  <span className="pc-flow-step__edge"> — {edge.label}</span>
                </li>
              ))}
            </ul>
          )}
          <h4 className="pc-flow-step__subhead">After</h4>
          {outgoing.length === 0 ? (
            <p className="pc-flow-empty">
              Nothing follows this step in this trace. Where a flow ends is listed under the
              flow’s end points.
            </p>
          ) : (
            <ul className="pc-flow-step__neighbours">
              {outgoing.map((edge) => (
                <li key={edge.id}>
                  {edge.toStepId ? (
                    <a href={selectHref(edge.toStepId)}>
                      {withCode(stepsById.get(edge.toStepId)?.label ?? 'The next step')}
                    </a>
                  ) : (
                    <span>The trail stops here.</span>
                  )}
                  <span className="pc-flow-step__edge"> — {edge.label}</span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      <footer className="pc-df-inspector__foot">
        {step.routeSubjectId && routeHref ? (
          <a className="pc-rw-link pc-flow-step__link" href={routeHref(step.routeSubjectId)}>
            Open the page this step reaches
          </a>
        ) : null}
        <nav className="pc-df-inspector__walk" aria-label="Walk the flow">
          {previous ? (
            <a className="pc-rw-button" href={selectHref(previous.id)} rel="prev">
              <span aria-hidden="true">←</span> Previous step
            </a>
          ) : (
            <span className="pc-df-inspector__edge">First step</span>
          )}
          {next ? (
            <a className="pc-rw-button" href={selectHref(next.id)} rel="next">
              Next step <span aria-hidden="true">→</span>
            </a>
          ) : (
            <span className="pc-df-inspector__edge">Last step</span>
          )}
        </nav>
      </footer>
    </aside>
  );
}

/**
 * What the inspector column shows before a step is chosen.
 *
 * A column that vanished until something was selected would move the whole
 * layout on the first click; a column that says what it is for keeps the
 * layout still and tells the reader what to do.
 */
export function StepInspectorIdle({ stepCount }: { stepCount: number }): React.JSX.Element {
  return (
    <aside className="pc-rw-panel pc-rw-panel--idle pc-df-inspector" aria-label="Selected step">
      <div className="pc-rw-panel__idle">
        <span className="pc-rw-panel__idleglyph">
          <FlowIcon kind="transform" />
        </span>
        <h2 className="pc-rw-panel__idletitle">No step selected</h2>
        <p className="pc-rw-panel__idlebody pc-flow-empty">
          Select a step in the diagram or the step-by-step list to see what enters it, what leaves
          it, and the lines of source that prove it. This flow has {stepCount}{' '}
          {stepCount === 1 ? 'step' : 'steps'}.
        </p>
      </div>
    </aside>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <section className="pc-route-inspector__section pc-flow-step__row">
      <header className="pc-route-inspector__summary">
        <h3 className="pc-route-inspector__title">{title}</h3>
        {count !== undefined ? <span className="pc-route-inspector__count">{count}</span> : null}
      </header>
      <div className="pc-route-inspector__body">{children}</div>
    </section>
  );
}

/** Values by their code name, for the compact mapping table. */
function names(
  ids: readonly string[],
  values: ReadonlyMap<string, DataFlowValueDto>,
): React.ReactNode {
  const named = ids
    .map((id) => values.get(id))
    .filter((value): value is DataFlowValueDto => value !== undefined);

  if (named.length === 0) {
    return <span className="pc-flow-empty">Nothing established</span>;
  }

  return named.map((value, index) => (
    <React.Fragment key={value.id}>
      {index > 0 ? ', ' : null}
      <code title={value.label}>{value.name}</code>
    </React.Fragment>
  ));
}

/**
 * The values on one side of a step, with their types.
 *
 * Both the label and the technical name, always. The label is what makes the
 * list legible to somebody who does not code; the name is what stops the
 * label being trusted further than it should be.
 */
function ValueList({
  ids,
  values,
}: {
  ids: readonly string[];
  values: ReadonlyMap<string, DataFlowValueDto>;
}): React.JSX.Element {
  const named = ids
    .map((id) => values.get(id))
    .filter((value): value is DataFlowValueDto => value !== undefined);

  if (named.length === 0) {
    return <p className="pc-flow-empty">No value was established.</p>;
  }

  return (
    <ul className="pc-flow-step__values">
      {named.map((value) => (
        <li key={value.id}>
          <code className="pc-flow-step__value-name">{value.name}</code>
          {value.typeName ? <span className="pc-flow-step__type">{value.typeName}</span> : null}
          <span className="pc-flow-step__value-label">{value.label}</span>
          {value.sensitive ? (
            <span className="pc-flow-step__sensitive">
              A configuration value. Source Bearings records that it is used and never what it contains.
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
