import * as React from 'react';
import type { DataFlowDto, DataFlowEdgeKind, DataFlowLane } from '@procli/contracts';
import { DATA_FLOW_LANES } from '@procli/contracts';
import { LANE_LABELS, buildFlowDiagram } from '@procli/analysis/builder-only/data-flow';

import { DerivationBadge } from '../components/DerivationBadge';
import {
  EDGE_KIND_WORDS,
  EDGE_VARIANT_LABELS,
  FlowIcon,
  LANE_CAPTIONS,
  NODE_KIND_LABELS,
  NODE_KIND_ORDER,
  edgeVariant,
  nodeKind,
  withCode,
  type FlowEdgeVariant,
  type FlowNodeKind,
} from './flow-kinds';
import { FlowViewport } from './FlowViewport';
import { dataFlowHref, type DataFlowQuery, type DataFlowQueryParameters } from './query';

/** The zoom steps the explorer offers. Discrete, so the URL stays legible. */
export const FLOW_ZOOM_STEPS = [75, 100, 125, 150] as const;

/**
 * The geometry of the swim-lane, in one place.
 *
 * The lanes, the cards and the arrows are three layers drawn from these same
 * numbers: the stylesheet reads them as custom properties, and the arrows are
 * computed from them here. Fixed tracks are what let a server-rendered SVG
 * land exactly between two cards without measuring anything in a browser.
 */
const GEOMETRY = {
  /** Width of one step card. */
  node: 144,
  /** Space between two columns. */
  gap: 44,
  /** Padding before the first and after the last column. */
  pad: 14,
  /** Height of one lane. */
  lane: 120,
  /** Height of one step card. */
  card: 96,
} as const;

function zoomOf(parameters: DataFlowQueryParameters): number {
  const zoomParameter = Number.parseInt(
    Array.isArray(parameters.zoom) ? (parameters.zoom[0] ?? '') : (parameters.zoom ?? ''),
    10,
  );
  return (FLOW_ZOOM_STEPS as readonly number[]).includes(zoomParameter) ? zoomParameter : 100;
}

/**
 * The groups a reader has not opened.
 *
 * A group is collapsed unless the reader opened it, and only one opens at a
 * time. Expanding everything by default is how a diagram of a real repository
 * becomes the hairball §13 forbids. The outermost group — the entry point's
 * own body — is never collapsed: collapsing it would hide the whole flow
 * behind one box.
 */
function collapsedGroupsOf(flow: DataFlowDto, query: DataFlowQuery) {
  return flow.groups.filter(
    (group) => group.id !== flow.groups[0]?.id && query.groupId !== group.id,
  );
}

/**
 * The flow's controls, in one toolbar above the work.
 *
 * Every control is a link to a URL this page already understands — the view,
 * the size, the one open section — so nothing here is a button that does
 * nothing, and the back button undoes exactly one change.
 */
export function FlowToolbar({
  flow,
  query,
  parameters,
  basePath,
}: {
  flow: DataFlowDto;
  query: DataFlowQuery;
  parameters: DataFlowQueryParameters;
  basePath: string;
}): React.JSX.Element {
  const zoom = zoomOf(parameters);
  const collapsedGroups = collapsedGroupsOf(flow, query);
  const openGroup = flow.groups.find(
    (group) => group.id === query.groupId && group.id !== flow.groups[0]?.id,
  );

  return (
    <div className="pc-rw-toolbar pc-df-flowbar pc-flow-controls">
      <div className="pc-rw-segment" role="group" aria-label="View">
        <span className="pc-rw-segment__label">View</span>
        <a
          className="pc-rw-segment__option pc-flow-controls__option"
          aria-current={query.view === 'DIAGRAM' ? 'true' : undefined}
          href={dataFlowHref(basePath, parameters, { view: undefined })}
        >
          Diagram
        </a>
        <a
          className="pc-rw-segment__option pc-flow-controls__option"
          aria-current={query.view === 'LIST' ? 'true' : undefined}
          href={dataFlowHref(basePath, parameters, { view: 'list' })}
        >
          Step by step
        </a>
      </div>

      {collapsedGroups.length > 0 || openGroup ? (
        <details className="pc-rw-menu pc-flow-groups">
          <summary className="pc-rw-menu__trigger">
            <span className="pc-rw-menu__label">Sections:</span>{' '}
            {openGroup ? openGroup.label : `${String(collapsedGroups.length)} collapsed`}
          </summary>
          <div className="pc-rw-menu__panel">
            <p className="pc-flow-groups__title">Collapsed sections — open one at a time</p>
            <ul className="pc-flow-groups__list">
              {collapsedGroups.map((group) => (
                <li key={group.id}>
                  <a
                    className="pc-flow-groups__item"
                    href={dataFlowHref(basePath, parameters, { group: group.id, step: undefined })}
                  >
                    {group.label}
                    <span className="pc-flow-groups__count">
                      {' '}
                      ({group.stepIds.length} {group.stepIds.length === 1 ? 'step' : 'steps'})
                    </span>
                  </a>
                </li>
              ))}
            </ul>
            {openGroup ? (
              <a
                className="pc-rw-link"
                href={dataFlowHref(basePath, parameters, { group: undefined, step: undefined })}
              >
                Collapse {openGroup.label} again
              </a>
            ) : null}
          </div>
        </details>
      ) : null}

      {query.view === 'DIAGRAM' ? (
        <div className="pc-rw-toolbar__actions">
          <div className="pc-rw-segment" role="group" aria-label="Size">
            <span className="pc-rw-segment__label">Size</span>
            {FLOW_ZOOM_STEPS.map((step) => (
              <a
                className="pc-rw-segment__option pc-flow-controls__option"
                aria-current={zoom === step ? 'true' : undefined}
                href={dataFlowHref(basePath, parameters, {
                  zoom: step === 100 ? undefined : String(step),
                })}
                key={step}
              >
                {step}%<span className="pc-visually-hidden"> diagram size</span>
              </a>
            ))}
          </div>
          <a className="pc-rw-button" href={dataFlowHref(basePath, parameters, { zoom: '75' })}>
            Fit to view
          </a>
          <a
            className="pc-rw-button"
            href={dataFlowHref(basePath, parameters, {
              zoom: undefined,
              group: undefined,
              step: undefined,
            })}
          >
            Reset
          </a>
        </div>
      ) : null}
    </div>
  );
}

/** One thing drawn in a lane: a step, or a collapsed section standing in for several. */
type Placed =
  | {
      readonly type: 'step';
      readonly key: string;
      readonly lane: DataFlowLane;
      readonly column: number;
      readonly stepId: string;
    }
  | {
      readonly type: 'group';
      readonly key: string;
      readonly lane: DataFlowLane;
      readonly column: number;
      readonly groupId: string;
      readonly label: string;
      readonly count: number;
    };

interface DrawnEdge {
  readonly id: string;
  readonly from: string;
  readonly to?: string;
  readonly kind: DataFlowEdgeKind;
  readonly variant: FlowEdgeVariant;
  readonly label?: string;
  readonly description: string;
}

/**
 * One flow as a swim-lane, and the same flow as a list.
 *
 * Both are always rendered. The list is not a fallback behind a media query or
 * a screen-reader-only afterthought bolted on at the end — it is the same
 * data, produced by the same function in the analysis, so a step that exists
 * in one exists in the other by construction. A reader on a phone, a reader at
 * 200% zoom and a reader with a screen reader all get the whole flow.
 *
 * Lanes are where the work happens — the browser, the server, the
 * application's own services, where data is kept — and steps sit in their
 * lane in the order the source runs them, left to right. The placement is a
 * fixed rule, not a simulation: a force-directed layout would redraw the same
 * flow differently on every render and take the one property a reader came
 * for.
 *
 * Arrows are drawn between the cards and carry the fields that moved. They
 * are a picture only, hidden from assistive technology: every connection is
 * also a sentence in the text flow beneath, naming both ends and what it
 * carried, which is what makes an edge readable without a mouse at all.
 */
export function FlowExplorer({
  flow,
  query,
  parameters,
  basePath,
}: {
  flow: DataFlowDto;
  query: DataFlowQuery;
  parameters: DataFlowQueryParameters;
  basePath: string;
}): React.JSX.Element {
  const diagram = buildFlowDiagram(flow);
  const stepsById = new Map(flow.steps.map((step) => [step.id, step]));
  const groupsById = new Map(flow.groups.map((group) => [group.id, group]));
  const valuesById = new Map(flow.values.map((value) => [value.id, value]));
  const zoom = zoomOf(parameters);
  const collapsed = new Set(collapsedGroupsOf(flow, query).map((group) => group.id));

  // Steps in source order, packed into as few columns as the lanes allow. A
  // step sits in the column of the step that hands it its value — beside it
  // when they share a lane, beneath or above it when they do not — and moves
  // right only as far as it must to find its lane free. So the order still
  // reads left to right, a branch or an error sits under the check it leaves,
  // and a ten-step flow is four columns wide rather than ten.
  //
  // A step inside a collapsed section is drawn as that section, once, where
  // the section begins.
  const placed: Placed[] = [];
  const keyOfStep = new Map<string, string>();
  const occupied = new Map<DataFlowLane, Set<number>>();

  const columnFor = (stepId: string, lane: DataFlowLane): number => {
    const predecessors = flow.edges
      .filter((edge) => edge.toStepId === stepId)
      .map((edge) => keyOfStep.get(edge.fromStepId))
      .map((key) => placed.find((item) => item.key === key)?.column)
      .filter((column): column is number => column !== undefined);
    const anchor =
      predecessors.length > 0 ? Math.max(...predecessors) : (placed[placed.length - 1]?.column ?? 0);
    const taken = occupied.get(lane) ?? new Set<number>();
    let column = anchor;
    while (taken.has(column)) column += 1;
    taken.add(column);
    occupied.set(lane, taken);
    return column;
  };

  for (const step of flow.steps) {
    const group = step.groupId ? groupsById.get(step.groupId) : undefined;
    if (group && collapsed.has(group.id)) {
      const key = `group:${group.id}`;
      if (!placed.some((item) => item.key === key)) {
        const column = columnFor(step.id, step.lane);
        keyOfStep.set(step.id, key);
        placed.push({
          type: 'group',
          key,
          lane: step.lane,
          column,
          groupId: group.id,
          label: group.label,
          count: group.stepIds.length,
        });
      }
      keyOfStep.set(step.id, key);
      continue;
    }
    const column = columnFor(step.id, step.lane);
    keyOfStep.set(step.id, step.id);
    placed.push({ type: 'step', key: step.id, lane: step.lane, column, stepId: step.id });
  }

  // Only the lanes that have something in them *after* collapsing. A labelled
  // lane with no cards reads as a stage the flow skips, which is a claim about
  // the application rather than about which sections the reader has opened.
  const lanes = DATA_FLOW_LANES.filter((lane) => placed.some((item) => item.lane === lane));
  const laneIndex = new Map(lanes.map((lane, index) => [lane, index]));
  const placedByKey = new Map(placed.map((item) => [item.key, item]));

  const kindOf = (key: string | undefined): FlowNodeKind | undefined => {
    const item = key ? placedByKey.get(key) : undefined;
    if (!item || item.type !== 'step') return undefined;
    const step = stepsById.get(item.stepId);
    return step ? nodeKind(step.operation) : undefined;
  };

  const edges: DrawnEdge[] = [];
  const seen = new Set<string>();
  const diagramEdges = new Map(diagram.edges.map((edge) => [edge.id, edge]));

  for (const edge of flow.edges) {
    const from = keyOfStep.get(edge.fromStepId);
    const to = edge.toStepId ? keyOfStep.get(edge.toStepId) : undefined;
    if (!from || from === to || (edge.toStepId && !to)) continue;
    const identity = `${from}>${to ?? ''}>${edge.kind}`;
    if (seen.has(identity)) continue;
    seen.add(identity);

    const names = [
      ...new Set(
        edge.carriedValueIds
          .map((id) => valuesById.get(id))
          .filter((value) => value !== undefined && !value.sensitive)
          .map((value) => value!.name),
      ),
    ];
    const label = [EDGE_KIND_WORDS[edge.kind], names.length > 0 ? names.join(', ') : undefined]
      .filter(Boolean)
      .join(' · ');

    edges.push({
      id: edge.id,
      from,
      to,
      kind: edge.kind,
      variant: edgeVariant(edge.kind, kindOf(to)),
      label: label.length > 0 ? label : undefined,
      description: diagramEdges.get(edge.id)?.description ?? edge.label,
    });
  }

  const columns = Math.max(...placed.map((item) => item.column + 1), 1);
  const trackWidth =
    GEOMETRY.pad * 2 + columns * GEOMETRY.node + (columns - 1) * GEOMETRY.gap;
  const height = lanes.length * GEOMETRY.lane;

  const selectedKey = query.stepId ? keyOfStep.get(query.stepId) : undefined;

  const stepHref = (stepId: string): string => dataFlowHref(basePath, parameters, { step: stepId });

  return (
    <section className="pc-rw-panel pc-df-explorer" aria-labelledby="pc-df-explorer-title">
      <header className="pc-rw-panel__bar">
        <h2 className="pc-rw-panel__bartitle" id="pc-df-explorer-title">
          {query.view === 'DIAGRAM' ? 'Swim-lane' : 'Step by step'}
        </h2>
        <p className="pc-df-explorer__hint">
          Steps in the order the source runs them, in the lane where the work happens.
        </p>
      </header>

      {query.view === 'DIAGRAM' ? (
        <div
          className="pc-flow-diagram"
          data-zoom={zoom}
          role="group"
          aria-label={`Diagram of ${flow.name}. A complete text alternative follows.`}
        >
          <FlowViewport>
            <div
              className="pc-df-canvas"
              style={
                {
                  '--df-node': `${String(GEOMETRY.node)}px`,
                  '--df-gap': `${String(GEOMETRY.gap)}px`,
                  '--df-pad': `${String(GEOMETRY.pad)}px`,
                  '--df-lane': `${String(GEOMETRY.lane)}px`,
                  '--df-card': `${String(GEOMETRY.card)}px`,
                  '--df-track': `${String(trackWidth)}px`,
                  '--pc-flow-columns': String(columns),
                } as React.CSSProperties
              }
            >
              {lanes.map((lane) => (
                <section className="pc-flow-lane" key={lane} aria-label={LANE_LABELS[lane]}>
                  <div className="pc-flow-lane__head">
                    <h3 className="pc-flow-lane__label">{LANE_LABELS[lane]}</h3>
                    <p className="pc-flow-lane__caption">{LANE_CAPTIONS[lane]}</p>
                  </div>
                  <ol className="pc-flow-lane__track">
                    {placed
                      .filter((item) => item.lane === lane)
                      .map((item) =>
                        item.type === 'group' ? (
                          <li
                            className="pc-df-group"
                            key={item.key}
                            style={{ ['--pc-flow-column' as string]: String(item.column + 1) }}
                          >
                            <a
                              className="pc-df-group__link"
                              href={dataFlowHref(basePath, parameters, {
                                group: item.groupId,
                                step: undefined,
                              })}
                            >
                              <span className="pc-df-node__icon" data-kind="group">
                                <FlowIcon kind="group" />
                              </span>
                              <span className="pc-df-node__text">
                                <span className="pc-df-node__title">{withCode(item.label)}</span>
                                <span className="pc-df-node__detail">
                                  {item.count} {item.count === 1 ? 'step' : 'steps'} collapsed — open
                                  this section
                                </span>
                              </span>
                            </a>
                          </li>
                        ) : (
                          <StepCard
                            key={item.key}
                            flow={flow}
                            stepId={item.stepId}
                            column={item.column}
                            selected={query.stepId === item.stepId}
                            href={stepHref(item.stepId)}
                          />
                        ),
                      )}
                  </ol>
                </section>
              ))}

              <EdgeLayer
                edges={edges}
                placedByKey={placedByKey}
                laneIndex={laneIndex}
                width={trackWidth}
                height={height}
                selectedKey={selectedKey}
              />
            </div>
          </FlowViewport>
        </div>
      ) : null}

      <footer className="pc-rw-map__legend pc-df-legend">
        <ul className="pc-rw-legend" aria-label="What the shapes mean">
          {NODE_KIND_ORDER.map((kind) => (
            <li className="pc-rw-legend__item" key={kind}>
              <span className="pc-df-legend__glyph" data-kind={kind} aria-hidden="true">
                <FlowIcon kind={kind} />
              </span>
              {NODE_KIND_LABELS[kind]}
            </li>
          ))}
          {(['flow', 'conditional', 'error', 'deferred'] as const).map((variant) => (
            <li className="pc-rw-legend__item" key={variant}>
              <span className="pc-df-legend__line" data-variant={variant} aria-hidden="true" />
              {EDGE_VARIANT_LABELS[variant]}
            </li>
          ))}
        </ul>
        {query.view === 'DIAGRAM' ? (
          <a
            className="pc-rw-button"
            href={`${dataFlowHref(basePath, parameters, { view: 'list' })}#flow-text`}
          >
            View text flow
          </a>
        ) : (
          <a className="pc-rw-button" href={dataFlowHref(basePath, parameters, { view: undefined })}>
            View diagram
          </a>
        )}
      </footer>

      <details className="pc-flow-alternative" open={query.view === 'LIST'} id="flow-text">
        <summary>The same flow, step by step</summary>
        <ol className="pc-flow-alternative__list">
          {diagram.textAlternative.map((line, index) => (
            // The analysis produced these lines in reading order and they are
            // not stable identifiers, so the index is the only honest key.
            // eslint-disable-next-line react/no-array-index-key
            <li key={`${String(index)}:${line.slice(0, 24)}`}>{line}</li>
          ))}
        </ol>
      </details>
    </section>
  );
}

/**
 * One step, as a card in its lane.
 *
 * The card is a link to its own explanation, so the diagram is walkable by
 * keyboard. It says what the step is in words — its label, the code it names,
 * how firmly it is established — and marks a background hand-off or a trail
 * that stops as words too, never only as a dashed border.
 */
function StepCard({
  flow,
  stepId,
  column,
  selected,
  href,
}: {
  flow: DataFlowDto;
  stepId: string;
  column: number;
  selected: boolean;
  href: string;
}): React.JSX.Element | null {
  const step = flow.steps.find((entry) => entry.id === stepId);
  if (!step) return null;

  const kind = nodeKind(step.operation);
  const unresolved = step.unresolvedTarget !== undefined || step.derivation === 'UNKNOWN';
  const detail =
    step.technicalSymbol ?? step.mappings[0]?.summary ?? step.conditionSummary ?? step.plainLabel;

  return (
    <li
      className="pc-flow-node"
      id={`flow-step-${stepId}`}
      style={{ ['--pc-flow-column' as string]: String(column + 1) }}
      data-derivation={step.derivation}
      data-kind={kind}
      data-selected={selected ? 'true' : undefined}
      data-unresolved={unresolved ? 'true' : undefined}
    >
      <a
        className="pc-flow-node__link"
        href={href}
        aria-current={selected ? 'step' : undefined}
        title={step.label}
      >
        <span className="pc-df-node__icon" data-kind={kind}>
          <FlowIcon kind={kind} />
        </span>
        <span className="pc-df-node__text">
          <span className="pc-df-node__title">{withCode(step.label)}</span>
          <span className="pc-df-node__detail">{withCode(detail)}</span>
        </span>
        <span className="pc-df-node__foot">
          <DerivationBadge derivation={step.derivation} />
          {step.asynchronous ? <span className="pc-df-node__tag">In the background</span> : null}
          {unresolved ? (
            <span className="pc-df-node__tag" data-tone="warning">
              Trail stops
            </span>
          ) : null}
        </span>
        <span className="pc-visually-hidden">
          {' '}
          {step.plainLabel}. {DERIVATION_SENTENCES[step.derivation]}
          {step.asynchronous ? ' · continues in the background' : ''}
          {unresolved ? ' · the trail stops here' : ''}
        </span>
      </a>
    </li>
  );
}

/** A point on an arrow's path. */
type Point = readonly [number, number];

/**
 * One arrow's path, routed so it never crosses a card it is not connected to.
 *
 * Two kinds of space on the canvas never hold a card: the gaps between
 * columns and the seams between lanes. An arrow takes the straight line when
 * the cells it would cross are empty — down a column to the card beneath, or
 * along a lane to the next card in it — and otherwise travels through a gap
 * and along a seam, which is always free.
 */
function routeEdge(
  from: { column: number; lane: number },
  to: { column: number; lane: number },
  offset: number,
  isFree: (lane: number, column: number) => boolean,
  lanes: number,
): Point[] {
  const { node, gap, pad, lane, card } = GEOMETRY;
  const left = (column: number): number => pad + column * (node + gap);
  const centreX = (column: number): number => left(column) + node / 2;
  const middleY = (index: number): number => index * lane + lane / 2 + offset;
  const top = (index: number): number => index * lane + (lane - card) / 2;
  const range = (a: number, b: number): number[] =>
    Array.from({ length: Math.max(0, Math.abs(b - a) - 1) }, (_, i) => Math.min(a, b) + i + 1);

  // The same column: straight down (or up) when nothing sits between.
  if (from.column === to.column) {
    const down = to.lane > from.lane;
    if (range(from.lane, to.lane).every((index) => isFree(index, from.column))) {
      const x = centreX(from.column) + offset;
      return [
        [x, down ? top(from.lane) + card : top(from.lane)],
        [x, down ? top(to.lane) : top(to.lane) + card],
      ];
    }
    const gx = left(from.column) + node + gap / 2;
    return [
      [left(from.column) + node, middleY(from.lane)],
      [gx, middleY(from.lane)],
      [gx, middleY(to.lane)],
      [left(to.column) + node, middleY(to.lane)],
    ];
  }

  const forward = to.column > from.column;
  const exitX = forward ? left(from.column) + node : left(from.column);
  const entryX = forward ? left(to.column) : left(to.column) + node;
  const nearSource = forward ? exitX + gap / 2 : exitX - gap / 2;
  const nearTarget = forward ? entryX - gap / 2 : entryX + gap / 2;
  const between = range(from.column, to.column);

  // The same lane: straight along it when the cells between are empty.
  if (from.lane === to.lane && between.every((column) => isFree(from.lane, column))) {
    return [
      [exitX, middleY(from.lane)],
      [entryX, middleY(to.lane)],
    ];
  }

  // Down the gap beside the source, then along the target's lane.
  if (from.lane !== to.lane && between.every((column) => isFree(to.lane, column))) {
    return [
      [exitX, middleY(from.lane)],
      [nearSource, middleY(from.lane)],
      [nearSource, middleY(to.lane)],
      [entryX, middleY(to.lane)],
    ];
  }

  // Along the source's lane, then down the gap beside the target.
  if (from.lane !== to.lane && between.every((column) => isFree(from.lane, column))) {
    return [
      [exitX, middleY(from.lane)],
      [nearTarget, middleY(from.lane)],
      [nearTarget, middleY(to.lane)],
      [entryX, middleY(to.lane)],
    ];
  }

  // Otherwise along a seam between two lanes, which never holds a card.
  const seamIndex =
    to.lane > from.lane ? from.lane + 1 : from.lane === 0 ? Math.min(1, lanes) : from.lane;
  const seam = seamIndex * lane + offset / 2;
  return [
    [exitX, middleY(from.lane)],
    [nearSource, middleY(from.lane)],
    [nearSource, seam],
    [nearTarget, seam],
    [nearTarget, middleY(to.lane)],
    [entryX, middleY(to.lane)],
  ];
}

/**
 * The arrows, drawn over the lanes.
 *
 * Each is routed by `routeEdge` and carries its label on its longest run,
 * where there is room for it. Several arrows leaving one card leave it a
 * little apart, so their lines and labels do not sit on top of each other.
 */
function EdgeLayer({
  edges,
  placedByKey,
  laneIndex,
  width,
  height,
  selectedKey,
}: {
  edges: readonly DrawnEdge[];
  placedByKey: ReadonlyMap<string, Placed>;
  laneIndex: ReadonlyMap<DataFlowLane, number>;
  width: number;
  height: number;
  selectedKey?: string;
}): React.JSX.Element {
  const { node, gap, pad, lane } = GEOMETRY;
  const cells = new Set(
    [...placedByKey.values()].map(
      (item) => `${String(laneIndex.get(item.lane) ?? 0)}:${String(item.column)}`,
    ),
  );
  const isFree = (index: number, column: number): boolean =>
    !cells.has(`${String(index)}:${String(column)}`);

  return (
    <svg
      className="pc-df-edges"
      width={width}
      height={height}
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        {(['flow', 'conditional', 'error', 'deferred'] as const).map((variant) => (
          <marker
            key={variant}
            id={`pc-df-arrow-${variant}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path className="pc-df-edges__head" data-variant={variant} d="M0 0 10 5 0 10z" />
          </marker>
        ))}
      </defs>

      {edges.map((edge) => {
        const from = placedByKey.get(edge.from);
        if (!from) return null;
        const to = edge.to ? placedByKey.get(edge.to) : undefined;

        const siblings = edges.filter((other) => other.from === edge.from);
        const offset = (siblings.indexOf(edge) - (siblings.length - 1) / 2) * 14;
        const fromLane = laneIndex.get(from.lane) ?? 0;

        let points: Point[];
        let stop: Point | undefined;
        if (!to) {
          // The trail stops: a short stub into nothing, ended with a ring.
          const x1 = pad + from.column * (node + gap) + node;
          const y = fromLane * lane + lane / 2 + offset;
          stop = [x1 + gap * 0.7, y];
          points = [
            [x1, y],
            [stop[0] - 4, y],
          ];
        } else {
          points = routeEdge(
            { column: from.column, lane: fromLane },
            { column: to.column, lane: laneIndex.get(to.lane) ?? 0 },
            offset,
            isFree,
            laneIndex.size,
          );
        }

        const d = points
          .map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${String(x)} ${String(y)}`)
          .join('');

        // The label goes on the longest run. A run down a gap has only the
        // gap's width to spare; a run down a column or along a lane has more.
        let labelX = 0;
        let labelY = 0;
        let room = 0;
        let best = -1;
        for (let index = 1; index < points.length; index += 1) {
          const [ax, ay] = points[index - 1]!;
          const [bx, by] = points[index]!;
          const length = Math.abs(bx - ax) + Math.abs(by - ay);
          if (length <= best) continue;
          best = length;
          labelX = (ax + bx) / 2;
          labelY = (ay + by) / 2;
          const inGap = ax === bx && (ax - pad) % (node + gap) > node;
          room = ay === by ? length : inGap ? gap + 40 : node;
        }

        const active =
          selectedKey !== undefined && (edge.from === selectedKey || edge.to === selectedKey);
        if (stop) room = 150;
        const chars = Math.max(6, Math.min(24, Math.floor((room - 16) / 6.1)));
        // Too little room for the fields: the arrow's kind word alone, whole,
        // rather than the start of a cut-off phrase.
        const word = EDGE_KIND_WORDS[edge.kind];
        const label = edge.label
          ? edge.label.length > chars && word
            ? word
            : shorten(edge.label, chars)
          : undefined;
        const labelWidth = label ? label.length * 6.1 + 12 : 0;
        if (stop) {
          labelX = stop[0] + 8 + labelWidth / 2;
          labelY = stop[1];
        }

        return (
          <g
            className="pc-df-edge"
            data-variant={edge.variant}
            data-active={active ? 'true' : undefined}
            key={edge.id}
          >
            <title>{edge.description}</title>
            <path
              className="pc-df-edge__line"
              d={d}
              markerEnd={to ? `url(#pc-df-arrow-${edge.variant})` : undefined}
            />
            {stop ? <circle className="pc-df-edge__stop" cx={stop[0]} cy={stop[1]} r="4" /> : null}
            {label ? (
              <g className="pc-df-edge__label">
                <rect
                  x={labelX - labelWidth / 2}
                  y={labelY - 9}
                  width={labelWidth}
                  height="18"
                  rx="9"
                />
                <text x={labelX} y={labelY + 3.5} textAnchor="middle">
                  {label}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}

function shorten(text: string, length: number): string {
  return text.length <= length ? text : `${text.slice(0, length - 1)}…`;
}

const DERIVATION_SENTENCES: Readonly<Record<string, string>> = {
  PROVEN: 'Proven from the source',
  RESOLVED: 'Resolved by following references',
  INFERRED: 'Inferred from a framework convention',
  UNKNOWN: 'Not established',
  BROKEN: 'The source refers to something missing',
};
