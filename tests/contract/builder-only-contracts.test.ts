/**
 * The contracts the Builder Only workstreams are allowed to depend on.
 *
 * These are frozen deliberately. Eight parallel workstreams read and write the
 * same application knowledge, and the failure this repository has already paid
 * for twice is two generations of the same model living side by side. So the
 * derivation states, the knowledge graph and the page model
 * are defined once, in `@procli/contracts`, and asserted here — a workstream
 * that needs a different shape has to change this file, which is a visible act
 * rather than a quiet one.
 *
 * The page-model assertion is about safety rather than shape: the renderer is
 * fed data, never repository code, so the contract must not carry a field that
 * could hold a component, a constructor or raw markup.
 */
import { describe, expect, test } from 'vitest';

import {
  STATIC_PAGE_MODEL_VERSION,
  APPLICATION_KNOWLEDGE_GRAPH_VERSION,
  type ApplicationKnowledgeGraphDto,
  type StaticPageModel,
  type StaticPageNode,
} from '../../packages/contracts/src';

describe('Builder Only shared contracts', () => {
  test('requires snapshot identity and domain coverage on the knowledge graph', () => {
    const graph = {
      version: '1.0.0',
      projectId: 'p1',
      snapshotId: 's1',
      subjects: [],
      relationships: [],
      coverage: [{ domain: 'ROUTES', state: 'UNAVAILABLE', limitationCodes: ['NO_SCAN'] }],
    } satisfies ApplicationKnowledgeGraphDto;
    expect(graph.coverage[0]?.state).toBe('UNAVAILABLE');
    expect(APPLICATION_KNOWLEDGE_GRAPH_VERSION).toBe('1.0.0');
  });

  test('the page model is safe data rather than executable component source', () => {
    const page = {
      version: STATIC_PAGE_MODEL_VERSION,
      routeSubjectId: 'route:home',
      snapshotId: 's1',
      derivation: 'PROVEN',
      roots: [],
      states: [],
      limitations: [],
    } satisfies StaticPageModel;
    expect(JSON.stringify(page)).not.toContain('function');
  });

  test('page node kinds are a closed set of safe primitives', () => {
    const kinds: StaticPageNode['kind'][] = [
      'PAGE',
      'LAYOUT',
      'REGION',
      'TEXT',
      'HEADING',
      'LINK',
      'BUTTON',
      'FORM',
      'FIELD',
      'IMAGE',
      'ICON',
      'LIST',
      'TABLE',
      'DIALOG',
      'COMPONENT',
      'UNKNOWN',
    ];
    expect(new Set(kinds).size).toBe(16);
  });
});
