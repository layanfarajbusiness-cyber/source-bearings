/**
 * The Builder + Buyer delivery engine was deleted, and stays deleted.
 *
 * Procli is one product: a builder connects a repository and reads how the
 * application inside it is built. The buyer side — sharing, invitations,
 * requests, acceptance, change orders, notifications, the delivery workflow,
 * the attention and risk workspaces — was removed from every layer rather than
 * hidden. This test fails the build if any of it reappears, so it cannot drift
 * back in one copied module at a time.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

/** Modules that existed only for the buyer engine. */
const REMOVED_PATHS = [
  'apps/api/src/http/controllers/buyer-api.ts',
  'apps/api/src/http/controllers/delivery-api.ts',
  'apps/api/src/http/controllers/collaboration-api.ts',
  'apps/api/src/http/controllers/attention-api.ts',
  'apps/api/src/http/controllers/risks-api.ts',
  'apps/worker/src/notification-jobs',
  'apps/worker/src/consumers',
  'apps/worker/src/projection-jobs',
  'apps/web/src/app/(buyer)',
  'apps/web/src/app/(builder)',
  'apps/web/src/app/(public)/invitations',
  'apps/web/src/features/buyer',
  'apps/web/src/features/delivery',
  'apps/web/src/features/attention',
  'apps/web/src/features/risks',
  'apps/web/src/features/product-selection',
  'apps/web/src/widgets/buyer-navigation',
  'apps/web/src/widgets/delivery-navigation',
  'packages/events',
  'packages/application/src/buyer',
  'packages/application/src/delivery',
  'packages/application/src/collaboration',
  'packages/application/src/attention',
  'packages/application/src/risks',
  'packages/domain/src/attention',
  'packages/domain/src/delivery',
  'packages/domain/src/risks',
  'packages/domain/src/collaboration/acceptance',
  'packages/domain/src/collaboration/invitation',
  'packages/domain/src/collaboration/review',
  'packages/domain/src/collaboration/sharing',
  'packages/domain/src/collaboration/change',
  'packages/domain/src/collaboration/notification',
  'packages/contracts/src/attention',
  'packages/contracts/src/risks',
  'packages/contracts/src/products',
  'packages/persistence/src/attention',
  'packages/persistence/src/risks',
  'packages/projections/src/attention',
  'packages/projections/src/risks',
] as const;

/** Where production code lives. Tests and docs may still describe history. */
const SOURCE_ROOTS = ['apps/api/src', 'apps/worker/src', 'apps/web/src', 'packages'];

function sourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.next') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path);
  }
  return out;
}

describe('the buyer engine', () => {
  it('has no module left in the tree', () => {
    expect(REMOVED_PATHS.filter((path) => existsSync(join(ROOT, path)))).toEqual([]);
  });

  it('is imported by nothing', () => {
    const pattern =
      /from\s+['"](?:@procli\/events|@procli\/(?:application|domain|persistence|projections)\/(?:buyer|delivery|attention|risks)(?:\/|['"])|@procli\/application\/collaboration)/;
    const offenders = SOURCE_ROOTS.flatMap((root) => sourceFiles(join(ROOT, root)))
      .filter((file) => pattern.test(readFileSync(file, 'utf8')))
      .map((file) => file.slice(ROOT.length + 1));

    expect(offenders).toEqual([]);
  });

  it('has no buyer role left in the identity model', () => {
    const actor = readFileSync(
      join(ROOT, 'packages/domain/src/collaboration/identity/actor.types.ts'),
      'utf8',
    );
    expect(actor).not.toMatch(/BUYER_/);
  });
});
