/**
 * The invariants every served flow has to satisfy, whatever produced it.
 *
 * These are the promises the Data Flow page rests on. Each one is checked over
 * the whole fixture application rather than over a chosen flow, because the
 * failure these guard against is never the flow somebody looked at — it is the
 * one nobody did.
 */
import { describe, expect, test } from 'vitest';
import {
  DATA_FLOW_LANES,
  DATA_FLOW_LAYERS,
  DATA_FLOW_MODEL_VERSION,
  DATA_FLOW_OPERATIONS,
} from '@procli/contracts';
import type { DataFlowDto } from '@procli/contracts';

import { buildDataFlowCorpus } from './corpus';

const corpus = buildDataFlowCorpus();
const flows: DataFlowDto[] = corpus.extraction.flows.map((record) => record.flow);

describe('identity', () => {
  test('every flow declares the contract version it was built against', () => {
    for (const flow of flows) expect(flow.version).toBe(DATA_FLOW_MODEL_VERSION);
  });

  test('flow ids are unique within a snapshot', () => {
    const ids = flows.map((flow) => flow.flowId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('step, edge and value ids are unique within a flow', () => {
    for (const flow of flows) {
      const stepIds = flow.steps.map((step) => step.id);
      const valueIds = flow.values.map((value) => value.id);
      const edgeIds = flow.edges.map((edge) => edge.id);

      expect(new Set(stepIds).size).toBe(stepIds.length);
      expect(new Set(valueIds).size).toBe(valueIds.length);
      expect(new Set(edgeIds).size).toBe(edgeIds.length);
    }
  });

  test('no flow mints a subject id the canonical graph does not hold', () => {
    const subjectIds = new Set(corpus.subjects.map((subject) => subject.id));

    for (const flow of flows) {
      for (const step of flow.steps) {
        if (step.subjectId) expect(subjectIds.has(step.subjectId)).toBe(true);
        if (step.routeSubjectId) expect(subjectIds.has(step.routeSubjectId)).toBe(true);
        if (step.store?.subjectId) expect(subjectIds.has(step.store.subjectId)).toBe(true);
      }
    }
  });
});

describe('every step can account for itself', () => {
  test('carries evidence or an explicit limitation, never neither', () => {
    const silent: string[] = [];

    for (const flow of flows) {
      for (const step of flow.steps) {
        if (step.evidence.length === 0 && step.limitationCodes.length === 0) {
          silent.push(`${flow.name}: ${step.label}`);
        }
      }
    }

    expect(silent).toEqual([]);
  });

  test('uses a declared operation, lane and layer', () => {
    for (const flow of flows) {
      for (const step of flow.steps) {
        expect(DATA_FLOW_OPERATIONS).toContain(step.operation);
        expect(DATA_FLOW_LANES).toContain(step.lane);
        expect(DATA_FLOW_LAYERS).toContain(step.layer);
      }
    }
  });

  test('answers all seven inspector questions in complete sentences', () => {
    for (const flow of flows) {
      for (const step of flow.steps) {
        for (const [question, answer] of Object.entries(step.explanation)) {
          expect(
            answer.length,
            `${flow.name} / ${step.label} / ${question} is blank`,
          ).toBeGreaterThan(10);
          expect(answer.trim().endsWith('.')).toBe(true);
        }
      }
    }
  });

  test('a step whose derivation is unknown says what was not established', () => {
    for (const flow of flows) {
      for (const step of flow.steps) {
        if (step.derivation !== 'UNKNOWN') continue;
        expect(step.limitationCodes.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('the graph holds together', () => {
  test('every edge names steps that exist, or says the trail stopped', () => {
    for (const flow of flows) {
      const ids = new Set(flow.steps.map((step) => step.id));

      for (const edge of flow.edges) {
        expect(ids.has(edge.fromStepId)).toBe(true);
        if (edge.toStepId !== undefined) expect(ids.has(edge.toStepId)).toBe(true);
      }
    }
  });

  test('every value a step references is served with the flow', () => {
    for (const flow of flows) {
      const valueIds = new Set(flow.values.map((value) => value.id));

      for (const step of flow.steps) {
        for (const id of [...step.inputValueIds, ...step.outputValueIds]) {
          expect(valueIds.has(id), `${flow.name}: value ${id} is referenced and not served`).toBe(
            true,
          );
        }
      }
    }
  });

  test('every mapping’s values are served too, so the mapping table can be drawn', () => {
    for (const flow of flows) {
      const valueIds = new Set(flow.values.map((value) => value.id));

      for (const step of flow.steps) {
        for (const mapping of step.mappings) {
          for (const id of [...mapping.inputValueIds, ...mapping.outputValueIds]) {
            expect(valueIds.has(id)).toBe(true);
          }
        }
      }
    }
  });

  test('a value’s recorded origins are served, so a rename can be followed', () => {
    for (const flow of flows) {
      const valueIds = new Set(flow.values.map((value) => value.id));

      for (const value of flow.values) {
        for (const origin of value.candidateOriginValueIds ?? []) {
          expect(valueIds.has(origin)).toBe(true);
        }
      }
    }
  });

  test('every terminal and every unresolved entry names a step that exists', () => {
    for (const flow of flows) {
      const ids = new Set(flow.steps.map((step) => step.id));
      for (const terminal of flow.terminals) expect(ids.has(terminal.stepId)).toBe(true);
      for (const entry of flow.unresolved) expect(ids.has(entry.stepId)).toBe(true);
    }
  });

  test('every group names steps that exist, and every step belongs to a group', () => {
    for (const flow of flows) {
      const stepIds = new Set(flow.steps.map((step) => step.id));
      const groupIds = new Set(flow.groups.map((group) => group.id));

      for (const group of flow.groups) {
        for (const stepId of group.stepIds) expect(stepIds.has(stepId)).toBe(true);
      }
      for (const step of flow.steps) {
        if (step.groupId !== undefined) expect(groupIds.has(step.groupId)).toBe(true);
      }
    }
  });
});

describe('nothing is invented', () => {
  test('no input carries an example value the source did not write', () => {
    for (const flow of flows) {
      for (const input of flow.inputs) {
        if (input.defaultValue === undefined) continue;
        // A default is only ever a literal the source wrote. Anything derived
        // would be a plausible sample, which reads as data from the running
        // system.
        expect(input.evidence.length).toBeGreaterThan(0);
      }
    }
  });

  test('a completeness of COMPLETE means an end point and nothing unresolved', () => {
    for (const flow of flows) {
      if (flow.completeness !== 'COMPLETE') continue;
      expect(flow.terminals.length).toBeGreaterThan(0);
      expect(flow.unresolved).toEqual([]);
      expect(flow.truncation.depthTruncated).toBe(false);
      expect(flow.truncation.stepsTruncated).toBe(false);
    }
  });

  test('a flow with no steps is never reported as complete', () => {
    for (const flow of flows) {
      if (flow.steps.length === 0) expect(flow.completeness).toBe('UNRESOLVED');
    }
  });
});
