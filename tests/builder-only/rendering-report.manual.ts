/**
 * The rendering quality dashboard over a real repository on disk.
 *
 * Reads the directory as text — exactly what a scan receives — builds the
 * system model, runs page extraction, and prints the Phase 17 metrics. Nothing
 * in the repository is executed or installed.
 *
 *   PROCLI_RENDER_REPO=/path/to/repo npx vitest run tests/builder-only/rendering-report.manual.ts
 *
 * Excluded from the normal suite (`*.manual.ts`), because it reads whatever
 * directory it is pointed at.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'vitest';

import { buildSystemModel } from '../../packages/analysis/src/system-model';
import { extractPageModelsForSnapshot } from '../../packages/analysis/src/builder-only/page-model/extract-page-models';
import { measureRendering } from '../../packages/analysis/src/builder-only/accuracy/rendering-metrics';

const ROOT = process.env.PROCLI_RENDER_REPO ?? join(__dirname, '../../apps/web');
const READABLE = /\.(tsx?|jsx?|mjs|cjs|css|scss|json)$/;
const SKIPPED = new Set(['node_modules', '.git', '.next', 'dist', 'build', 'out', 'coverage', '.turbo']);
const MAX_FILE_BYTES = 512 * 1024;

function readRepository(root: string): { path: string; content: string }[] {
  const files: { path: string; content: string }[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory)) {
      if (SKIPPED.has(entry)) continue;
      const full = join(directory, entry);
      const stats = statSync(full);
      if (stats.isDirectory()) visit(full);
      else if (READABLE.test(entry) && stats.size <= MAX_FILE_BYTES) {
        files.push({ path: relative(root, full), content: readFileSync(full, 'utf8') });
      }
    }
  };
  visit(root);
  return files;
}

test('rendering report', () => {
  const files = readRepository(ROOT);
  const model = buildSystemModel({
    tenantId: 'report',
    projectId: 'report',
    snapshotId: 'report',
    files,
    repositoryId: 'report',
    repositoryName: ROOT,
    branch: 'local',
    commitSha: 'local',
  });

  const started = performance.now();
  const result = extractPageModelsForSnapshot({
    tenantId: 'report',
    projectId: 'report',
    snapshotId: 'report',
    subjects: model.subjects,
    files,
  });
  const metrics = measureRendering(result, { totalMs: performance.now() - started });

  process.stdout.write(`\n${JSON.stringify({ repository: ROOT, files: files.length, ...metrics }, null, 2)}\n`);
}, 600_000);
