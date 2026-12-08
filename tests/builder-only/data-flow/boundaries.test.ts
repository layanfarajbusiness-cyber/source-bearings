/**
 * Where the walk stops, and whether it says so.
 *
 * Every test here is about the same failure: a bounded answer that looks like
 * a complete one. A cycle that spins, a depth limit that silently shortens a
 * chain, a loop body that vanishes, a call whose target could not be found and
 * is simply skipped — each produces a flow that reads as the whole story and
 * is not. The bound is not the problem; the silence is.
 */
import { describe, expect, test } from 'vitest';
import { MAX_CALL_DEPTH } from '@procli/analysis/builder-only/data-flow';

import { buildDataFlowCorpus, file, flowNamed } from './corpus';
import { stepsOf } from './helpers';

function scaffold(name: string) {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name, dependencies: { next: '15.0.0', react: '19.0.0' } }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    },
    file('src/app/layout.tsx', [
      'export default function RootLayout({ children }) {',
      '  return (<html><body>{children}</body></html>);',
      '}',
    ]),
  ];
}

function handlerFlow(lines: readonly string[], extra: readonly { path: string; content: string }[] = []) {
  const corpus = buildDataFlowCorpus([
    ...scaffold('boundary-fixture'),
    ...extra,
    file('src/app/api/things/route.ts', lines),
  ]);
  return flowNamed(corpus, 'POST /api/things');
}

describe('cycles', () => {
  test('a function that calls itself stops, and says it stopped', () => {
    const flow = handlerFlow([
      'function walk(node) {',
      '  if (!node.child) return node.id;',
      '  return walk(node.child);',
      '}',
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  return Response.json({ id: walk(body.root) });',
      '}',
    ]);

    expect(flow.limitationCodes).toContain('DATA_FLOW_RECURSION_STOPPED');
    expect(flow.unresolved.map((entry) => entry.reason)).toContain(
      'This function calls itself, directly or through another function, so the walk stopped here.',
    );
  });

  test('a cycle between two functions stops the same way', () => {
    const flow = handlerFlow([
      'function ping(value) {',
      '  return pong(value);',
      '}',
      '',
      'function pong(value) {',
      '  return ping(value);',
      '}',
      '',
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  return Response.json(ping(body));',
      '}',
    ]);

    expect(flow.limitationCodes).toContain('DATA_FLOW_RECURSION_STOPPED');
  });
});

describe('depth', () => {
  test('a chain deeper than the limit is cut, and the cut is reported', () => {
    const helpers = Array.from({ length: MAX_CALL_DEPTH + 3 }, (_, index) =>
      file(`src/lib/step${String(index)}.ts`, [
        ...(index + 1 <= MAX_CALL_DEPTH + 2
          ? [`import { step${String(index + 1)} } from './step${String(index + 1)}';`]
          : []),
        '',
        `export function step${String(index)}(value) {`,
        ...(index + 1 <= MAX_CALL_DEPTH + 2
          ? [`  return step${String(index + 1)}(value);`]
          : ['  return value;']),
        '}',
      ]),
    );

    const flow = handlerFlow(
      [
        "import { step0 } from '@/lib/step0';",
        '',
        'export async function POST(request) {',
        '  const body = await request.json();',
        '  return Response.json(step0(body));',
        '}',
      ],
      helpers,
    );

    expect(flow.truncation.depthTruncated).toBe(true);
    expect(flow.truncation.depthLimit).toBe(MAX_CALL_DEPTH);
    expect(flow.limitationCodes).toContain('DATA_FLOW_CALL_DEPTH_LIMIT_REACHED');
    // Cut is never complete, however much it found.
    expect(flow.completeness).not.toBe('COMPLETE');
  });
});

describe('loops', () => {
  test('a loop body is walked once and the flow says so', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  for (const row of body.rows) {',
      '    console.log(row.id);',
      '  }',
      '  return Response.json({ ok: true });',
      '}',
    ]);

    expect(flow.limitationCodes).toContain('DATA_FLOW_LOOP_BODY_WALKED_ONCE');
  });
});

describe('branches', () => {
  test('both arms of a real choice reach whatever follows them', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  let total;',
      '  if (body.discounted) {',
      '    total = body.amount * 0.9;',
      '  } else {',
      '    total = body.amount;',
      '  }',
      '  return Response.json({ total });',
      '}',
    ]);

    const kinds = flow.edges.map((edge) => edge.kind);
    expect(kinds).toContain('BRANCH_TRUE');
    expect(kinds).toContain('BRANCH_FALSE');
    // The two arms merge: whatever follows has more than one predecessor.
    expect(kinds).toContain('MERGE');
  });

  test('a catch block that does nothing does not become a recovery path', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  try {',
      '    return Response.json(body);',
      '  } catch {}',
      '}',
    ]);

    // The presence of a `try` proves the source *can* catch, not that anything
    // happens when it does. Drawing a fallback from an empty catch would put a
    // path on the diagram the application does not have.
    expect(flow.limitationCodes).toContain('DATA_FLOW_ERROR_HANDLING_NOT_ESTABLISHED');
  });

  test('a catch block that answers is a real error path', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  try {',
      '    return Response.json(body);',
      '  } catch (error) {',
      "    return Response.json({ error: 'failed' }, { status: 500 });",
      '  }',
      '}',
    ]);

    expect(stepsOf(flow, 'RETURNED_RESPONSE').length).toBeGreaterThan(1);
    expect(flow.limitationCodes).not.toContain('DATA_FLOW_ERROR_HANDLING_NOT_ESTABLISHED');
  });
});

describe('unresolved destinations', () => {
  test('a request to an address the source computes is unresolved, with the reason', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const response = await fetch(body.callbackUrl, { method: "POST" });',
      '  return Response.json(await response.json());',
      '}',
    ]);

    const call = flow.steps.find((step) => step.operation === 'EXTERNAL_API_CALL');
    expect(call?.derivation).toBe('UNKNOWN');
    expect(flow.unresolved.map((entry) => entry.reason)).toContain(
      'The address of this request is not written in the source as a literal.',
    );
  });

  test('a computed property key is recorded rather than guessed', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const picked = body[body.field];',
      '  return Response.json({ picked });',
      '}',
    ]);

    expect(flow.limitationCodes).toContain('DATA_FLOW_DYNAMIC_PROPERTY_KEY_NOT_RESOLVED');
  });

  test('a spread falls back to object level and names the fallback', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  const merged = { ...body.defaults, total: body.total };',
      '  return Response.json(merged);',
      '}',
    ]);

    const merge = flow.steps.find((step) => step.operation === 'OBJECT_MERGE');
    expect(merge?.limitationCodes).toContain('DATA_FLOW_SPREAD_PROPERTIES_NOT_RESOLVED');

    const objectLevel = merge?.mappings.find((mapping) => mapping.kind === 'OBJECT_LEVEL');
    expect(objectLevel?.fallbackReason).toContain('object level');
  });
});

describe('the honest ends', () => {
  test('a handler whose whole body is one unopenable call reaches no end point', () => {
    const flow = handlerFlow([
      "import { handle } from 'some-framework';",
      '',
      'export async function POST(request) {',
      '  return handle(request);',
      '}',
    ]);

    // Unresolved rather than complete. The alternative — reporting the call as
    // the flow's end point — would claim the trail finished where it stopped.
    expect(flow.completeness).not.toBe('COMPLETE');
    expect(flow.unresolved.length).toBeGreaterThan(0);
  });

  test('a flow that reaches an end point with nothing unresolved is complete', () => {
    const flow = handlerFlow([
      'export async function POST(request) {',
      '  const body = await request.json();',
      '  return Response.json({ total: body.total });',
      '}',
    ]);

    expect(flow.completeness).toBe('COMPLETE');
    expect(flow.unresolved).toEqual([]);
  });
});

describe('the fixture application’s own boundaries', () => {
  const corpus = buildDataFlowCorpus();

  test('a truncation flag is never set without a limitation code beside it', () => {
    for (const record of corpus.extraction.flows) {
      const flow = record.flow;
      if (flow.truncation.depthTruncated) {
        expect(flow.limitationCodes).toContain('DATA_FLOW_CALL_DEPTH_LIMIT_REACHED');
      }
      if (flow.truncation.stepsTruncated) {
        expect(flow.limitationCodes).toContain('DATA_FLOW_STEP_LIMIT_REACHED');
      }
    }
  });

  test('every unresolved entry names a step that exists', () => {
    for (const record of corpus.extraction.flows) {
      const ids = new Set(record.flow.steps.map((step) => step.id));
      for (const entry of record.flow.unresolved) expect(ids.has(entry.stepId)).toBe(true);
    }
  });
});
