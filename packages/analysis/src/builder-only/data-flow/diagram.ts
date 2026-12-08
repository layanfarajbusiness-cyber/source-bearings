/**
 * The flow as a picture, and the same flow as a list.
 *
 * Both are produced here, by one function, from one input. That is the whole
 * design: the text alternative is not a fallback bolted on for screen readers,
 * it is the same data in another shape, so a step that exists in the diagram
 * exists in the list by construction and neither can drift from the other.
 *
 * The layout is computed, not simulated. Columns come from the operation's own
 * layer — Input, Validate, Transform, Send, Store, Return, Display — and rows
 * from source order within a lane. A force-directed layout would redraw the
 * same flow differently on every render and take the one property a reader
 * came for; it would also turn a large repository into the hairball §13
 * forbids.
 */
import type {
  DataFlowDto,
  DataFlowEdgeDto,
  DataFlowLane,
  DataFlowLayer,
  DataFlowStepDto,
  DataFlowValueDto,
} from '@procli/contracts';
import { DATA_FLOW_LANES, DATA_FLOW_LAYERS } from '@procli/contracts';

import { OPERATION_LABELS } from './narrative';

export interface DiagramNode {
  readonly stepId: string;
  readonly lane: DataFlowLane;
  readonly layer: DataFlowLayer;
  /** Zero-based column, left to right. */
  readonly column: number;
  /** Zero-based position within this lane and column. */
  readonly row: number;
  readonly label: string;
  readonly operationLabel: string;
  readonly derivation: DataFlowStepDto['derivation'];
  readonly asynchronous: boolean;
  readonly unresolved: boolean;
  readonly inputFieldNames: readonly string[];
  readonly outputFieldNames: readonly string[];
}

export interface DiagramEdge {
  readonly id: string;
  readonly fromStepId: string;
  readonly toStepId?: string;
  readonly kind: DataFlowEdgeDto['kind'];
  readonly label: string;
  readonly fieldNames: readonly string[];
  /** A complete sentence for a screen reader, naming both ends. */
  readonly description: string;
}

export interface DiagramLane {
  readonly lane: DataFlowLane;
  readonly label: string;
  readonly stepIds: readonly string[];
}

export interface FlowDiagram {
  readonly columns: readonly { readonly layer: DataFlowLayer; readonly label: string }[];
  readonly lanes: readonly DiagramLane[];
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
  /** The whole diagram as sentences, in reading order. */
  readonly textAlternative: readonly string[];
}

export const LANE_LABELS: Readonly<Record<DataFlowLane, string>> = {
  BROWSER_UI: 'In the browser',
  NEXT_SERVER: 'On the server',
  SERVICE_DOMAIN: 'In the application’s own code',
  PERSISTENCE: 'Where data is kept',
  EXTERNAL: 'Outside this application',
  ASYNC: 'After the answer is sent',
  RETURNED_UI: 'Back to the person',
};

export const LAYER_LABELS: Readonly<Record<DataFlowLayer, string>> = {
  INPUT: 'Input',
  VALIDATE: 'Validate',
  TRANSFORM: 'Transform',
  SEND: 'Send',
  STORE: 'Store or send on',
  RETURN: 'Return',
  DISPLAY: 'Display',
};

function fieldNames(
  ids: readonly string[],
  values: ReadonlyMap<string, DataFlowValueDto>,
): string[] {
  return [
    ...new Set(
      ids
        .map((id) => values.get(id))
        .filter((value): value is DataFlowValueDto => value !== undefined)
        .filter((value) => value.kind === 'FIELD' || value.kind === 'SCALAR')
        .map((value) => value.label),
    ),
  ];
}

/**
 * One flow laid out.
 *
 * Only the lanes and columns a flow actually uses are returned. Drawing seven
 * empty lanes around three steps makes a small flow look like a large one with
 * most of it missing, which is a claim about the application rather than about
 * the layout.
 */
export function buildFlowDiagram(flow: DataFlowDto): FlowDiagram {
  const values = new Map(flow.values.map((value) => [value.id, value]));
  const stepsById = new Map(flow.steps.map((step) => [step.id, step]));

  const usedLayers = DATA_FLOW_LAYERS.filter((layer) =>
    flow.steps.some((step) => step.layer === layer),
  );
  const columnByLayer = new Map(usedLayers.map((layer, index) => [layer, index]));

  const rowCursor = new Map<string, number>();
  const nodes: DiagramNode[] = [];

  for (const step of flow.steps) {
    const column = columnByLayer.get(step.layer) ?? 0;
    const key = `${step.lane}::${String(column)}`;
    const row = rowCursor.get(key) ?? 0;
    rowCursor.set(key, row + 1);

    nodes.push({
      stepId: step.id,
      lane: step.lane,
      layer: step.layer,
      column,
      row,
      label: step.label,
      operationLabel: OPERATION_LABELS[step.operation],
      derivation: step.derivation,
      asynchronous: step.asynchronous,
      unresolved: step.unresolvedTarget !== undefined || step.derivation === 'UNKNOWN',
      inputFieldNames: fieldNames(step.inputValueIds, values),
      outputFieldNames: fieldNames(step.outputValueIds, values),
    });
  }

  const edges: DiagramEdge[] = flow.edges.map((edge) => {
    const from = stepsById.get(edge.fromStepId);
    const to = edge.toStepId ? stepsById.get(edge.toStepId) : undefined;
    const names = fieldNames(edge.carriedValueIds, values);

    return {
      id: edge.id,
      fromStepId: edge.fromStepId,
      toStepId: edge.toStepId,
      kind: edge.kind,
      label: edge.label,
      fieldNames: names,
      // The label leads, because on a branch it is the whole point: a reader
      // using the words instead of the picture has to be told which arm this
      // is before being told where it goes.
      description: to
        ? `${edge.label}: from “${from?.label ?? 'an earlier step'}” to “${to.label}”${
            names.length > 0 ? `, carrying ${names.join(', ')}` : ''
          }.`
        : `${edge.label}: from “${from?.label ?? 'an earlier step'}” the trail stops; nothing established where it continues.`,
    };
  });

  const lanes: DiagramLane[] = DATA_FLOW_LANES.filter((lane) =>
    nodes.some((node) => node.lane === lane),
  ).map((lane) => ({
    lane,
    label: LANE_LABELS[lane],
    stepIds: nodes.filter((node) => node.lane === lane).map((node) => node.stepId),
  }));

  return {
    columns: usedLayers.map((layer) => ({ layer, label: LAYER_LABELS[layer] })),
    lanes,
    nodes,
    edges,
    textAlternative: describeFlow(flow, nodes, edges),
  };
}

/**
 * The diagram as sentences.
 *
 * Complete rather than summarised: every node and every edge appears, because
 * a reader using the text alternative is reading *instead of* the picture, and
 * a shortened list would give them a different flow from the one on screen.
 */
function describeFlow(
  flow: DataFlowDto,
  nodes: readonly DiagramNode[],
  edges: readonly DiagramEdge[],
): string[] {
  const lines: string[] = [];

  lines.push(
    `${flow.name}: ${String(nodes.length)} steps, ${String(flow.values.length)} tracked values, ${String(flow.terminals.length)} end points, ${String(flow.unresolved.length)} places the trail stops.`,
  );

  if (flow.inputs.length > 0) {
    lines.push(
      `What enters: ${flow.inputs
        .map((input) => input.visibleLabel ?? input.technicalName)
        .join(', ')}.`,
    );
  }

  nodes.forEach((node, index) => {
    const outgoing = edges.filter((edge) => edge.fromStepId === node.stepId);
    const carried =
      node.outputFieldNames.length > 0 ? ` It produces ${node.outputFieldNames.join(', ')}.` : '';
    const stops = node.unresolved ? ' The trail stops here.' : '';
    const async = node.asynchronous ? ' This continues after the answer is sent.' : '';

    lines.push(
      `Step ${String(index + 1)} of ${String(nodes.length)}, ${LANE_LABELS[node.lane]}, column ${LAYER_LABELS[node.layer]}: ${node.label}.${carried}${async}${stops}`,
    );

    for (const edge of outgoing) lines.push(`  ${edge.description}`);
  });

  for (const terminal of flow.terminals) {
    lines.push(`End point: ${terminal.label}.`);
  }

  for (const unresolved of flow.unresolved) {
    lines.push(`Unresolved: ${unresolved.reason}`);
  }

  if (flow.truncation.depthTruncated || flow.truncation.stepsTruncated) {
    lines.push(
      `This trace was cut short: it reached ${
        flow.truncation.depthTruncated
          ? `the limit of ${String(flow.truncation.depthLimit)} levels of calls`
          : `the limit of ${String(flow.truncation.stepLimit)} steps`
      }. What is missing is missing, not absent.`,
    );
  }

  return lines;
}
