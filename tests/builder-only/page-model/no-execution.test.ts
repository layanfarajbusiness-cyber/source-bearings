/**
 * The central safety promise, asserted from both ends.
 *
 * "We do not execute repository code" is easy to believe about a codebase and
 * hard to keep true about one, because the convenient way to answer almost any
 * question about a component is to run it. So this test does not read the
 * pipeline's intentions. It checks that the output *cannot* carry executable
 * content, and that the pipeline's own source contains no construct capable of
 * running the text it was handed.
 *
 * The third case is the interesting one: a fixture whose module scope would
 * throw on evaluation. Any implementation that quietly evaluated the source to
 * learn about it would fail there, and only there.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';

const PIPELINE_DIR = join(
  __dirname,
  '..',
  '..',
  '..',
  'packages',
  'analysis',
  'src',
  'builder-only',
  'page-model',
);

function pipelineSources(): { file: string; text: string }[] {
  return readdirSync(PIPELINE_DIR)
    .filter((entry) => entry.endsWith('.ts'))
    .sort()
    .map((entry) => ({ file: entry, text: readFileSync(join(PIPELINE_DIR, entry), 'utf8') }));
}

/** Built from fragments so the patterns do not match this file's own prose. */
const FORBIDDEN: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'direct evaluation', pattern: new RegExp(String.raw`\b` + 'ev' + String.raw`al\s*\(`) },
  { label: 'function construction', pattern: new RegExp('new\\s+' + 'Func' + 'tion') },
  { label: 'dynamic import of analysed content', pattern: new RegExp(String.raw`(^|[^.\w])` + 'impor' + String.raw`t\s*\(`, 'm') },
  { label: 'runtime require', pattern: new RegExp(String.raw`\b` + 'requir' + String.raw`e\s*\(`) },
  { label: 'node vm', pattern: /node:vm|from ['"]vm['"]/ },
  { label: 'child process', pattern: /child_process|execSync|spawnSync/ },
  { label: 'worker thread', pattern: /worker_threads/ },
];

function everyValue(value: unknown, visit: (value: unknown, path: string) => void, path = '$'): void {
  visit(value, path);
  if (Array.isArray(value)) {
    value.forEach((item, index) => everyValue(item, visit, `${path}[${index}]`));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) everyValue(child, visit, `${path}.${key}`);
  }
}

describe('the pipeline never executes repository code', () => {
  const built = extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files: dashboardRepository(),
  });

  it('contains no function-valued field anywhere in the model', () => {
    const offences: string[] = [];
    everyValue(built, (value, path) => {
      if (typeof value === 'function') offences.push(path);
    });

    expect(offences).toEqual([]);
  });

  it('survives a round trip through JSON unchanged, so nothing live is hiding in it', () => {
    expect(JSON.parse(JSON.stringify(built))).toEqual(built);
  });

  it('uses no construct in its own source that could run the analysed text', () => {
    const offences: string[] = [];

    for (const { file, text } of pipelineSources()) {
      const body = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      for (const { label, pattern } of FORBIDDEN) {
        if (pattern.test(body)) offences.push(`${file}: ${label}`);
      }
    }

    expect(offences).toEqual([]);
  });

  it('analyses a module whose top level would throw if it were ever run', () => {
    const files = dashboardRepository();
    files.push({
      path: 'components/Explosive.tsx',
      content: [
        "throw new Error('this module must never be evaluated');",
        'export function Explosive() { return <b>boom</b>; }',
      ].join('\n'),
    });
    const page = files.find((file) => file.path === PAGE_FILE);
    if (!page) throw new Error('fixture lost its page');
    page.content = page.content
      .replace(
        "import { Header }",
        "import { Explosive } from '../../../components/Explosive';\nimport { Header }",
      )
      .replace('<Header />', '<Header />\n      <Explosive />');

    const model = extractStaticPageModel({
      routeSubjectId: 'sub_dashboard',
      snapshotId: 'snp_1',
      pageFile: PAGE_FILE,
      files,
    });

    expect(JSON.stringify(model)).toContain('boom');
  });
});
