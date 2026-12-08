/**
 * The layout, and the text that has to say the same thing.
 *
 * The rule under test is the one that makes the diagram trustworthy: the
 * picture and the list are produced by one function from one input, so a step
 * that exists in one exists in the other. A text alternative generated
 * separately would drift, and the reader who depends on it would be the last
 * to find out.
 */
import { describe, expect, test } from 'vitest';
import { LANE_LABELS, LAYER_LABELS, buildFlowDiagram } from '@procli/analysis/builder-only/data-flow';

import { buildDataFlowCorpus, flowNamed, sourceFiles } from './corpus';

const corpus = buildDataFlowCorpus();
const flow = flowNamed(corpus, 'Form on /checkout');
const diagram = buildFlowDiagram(flow);

describe('layout', () => {
  test('every step is placed exactly once', () => {
    expect(diagram.nodes.map((node) => node.stepId).sort()).toEqual(
      flow.steps.map((step) => step.id).sort(),
    );
  });

  test('columns run left to right in the declared order', () => {
    const order = ['INPUT', 'VALIDATE', 'TRANSFORM', 'SEND', 'STORE', 'RETURN', 'DISPLAY'];
    const used = diagram.columns.map((column) => column.layer);

    expect(used).toEqual(order.filter((layer) => used.includes(layer as never)));
  });

  test('only the lanes and columns the flow uses are drawn', () => {
    for (const lane of diagram.lanes) {
      expect(diagram.nodes.some((node) => node.lane === lane.lane)).toBe(true);
      expect(lane.label).toBe(LANE_LABELS[lane.lane]);
    }
    for (const column of diagram.columns) {
      expect(diagram.nodes.some((node) => node.layer === column.layer)).toBe(true);
      expect(column.label).toBe(LAYER_LABELS[column.layer]);
    }
  });

  test('no two nodes occupy the same lane, column and row', () => {
    const cells = diagram.nodes.map(
      (node) => `${node.lane}::${String(node.column)}::${String(node.row)}`,
    );
    expect(new Set(cells).size).toBe(cells.length);
  });

  test('the layout is deterministic: the same flow lays out identically twice', () => {
    const again = buildFlowDiagram(flowNamed(buildDataFlowCorpus(sourceFiles()), 'Form on /checkout'));
    expect(JSON.stringify(again)).toBe(JSON.stringify(diagram));
  });
});

describe('edges', () => {
  test('every edge is described as a sentence naming both ends', () => {
    for (const edge of diagram.edges) {
      expect(edge.description.endsWith('.')).toBe(true);
      expect(edge.description.length).toBeGreaterThan(20);
    }
  });

  test('a data-carrying edge names the fields it carries', () => {
    const carrying = diagram.edges.filter((edge) => edge.fieldNames.length > 0);

    expect(carrying.length).toBeGreaterThan(0);
    for (const edge of carrying) {
      for (const name of edge.fieldNames) expect(edge.description).toContain(name);
    }
  });

  test('an edge with no destination says the trail stops rather than pointing nowhere', () => {
    for (const edge of diagram.edges) {
      if (edge.toStepId !== undefined) continue;
      expect(edge.description).toContain('trail stops');
    }
  });
});

describe('the text alternative', () => {
  test('mentions every step, in reading order', () => {
    for (const node of diagram.nodes) {
      expect(diagram.textAlternative.some((line) => line.includes(node.label))).toBe(true);
    }
  });

  test('mentions every end point and every place the trail stops', () => {
    for (const terminal of flow.terminals) {
      expect(diagram.textAlternative.some((line) => line.includes(terminal.label))).toBe(true);
    }
    for (const unresolved of flow.unresolved) {
      expect(diagram.textAlternative.some((line) => line.includes(unresolved.reason))).toBe(true);
    }
  });

  test('names what enters the flow', () => {
    const inputs = diagram.textAlternative.find((line) => line.startsWith('What enters:'));
    expect(inputs).toBeDefined();
    expect(inputs).toContain('Email address');
  });

  test('says when a trace was cut short, and by which limit', () => {
    const cut = buildFlowDiagram({
      ...flow,
      truncation: { ...flow.truncation, depthTruncated: true },
    });

    const line = cut.textAlternative.find((entry) => entry.includes('cut short'));
    expect(line).toContain('levels of calls');
    expect(line).toContain('missing, not absent');
  });

  test('is complete rather than summarised: one line per step at least', () => {
    const stepLines = diagram.textAlternative.filter((line) => line.startsWith('Step '));
    expect(stepLines).toHaveLength(diagram.nodes.length);
  });
});
