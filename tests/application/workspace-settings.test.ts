/**
 * A workspace's settings page: the repository behind it, scanning it again,
 * its scan history, and disconnecting it.
 *
 * Rendered from the real screen against a mocked API, because what matters is
 * what reaches the reader: that each action returns to this page, that a
 * disconnect cannot be sent without an explicit confirmation, and that a failed
 * read is named rather than rendered as an empty repository.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();

vi.mock('../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: vi.fn() }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));

import { SettingsScreen } from '../../apps/web/src/features/builder-only/settings';
import { safeReturnPath } from '../../apps/web/src/features/repository-context/navigation';

const REPOSITORY = {
  repositoryId: 'repo_1',
  projectId: 'prj_1',
  projectName: 'Storefront',
  provider: 'github',
  installationId: '42',
  owner: 'acme',
  name: 'storefront',
  fullName: 'acme/storefront',
  defaultBranch: 'main',
  visibility: 'private',
  connectedAt: '2026-01-01T00:00:00.000Z',
  latestRun: null,
  workspaceHref: '/understand/workspace/prj_1',
};

const SNAPSHOTS = {
  snapshots: [
    { snapshotId: 'snp_2', branchName: 'main', commitSha: 'bbbbbbbbbb', capturedAt: '2026-02-01T10:00:00.000Z', analysed: true },
    { snapshotId: 'snp_1', branchName: 'main', commitSha: 'aaaaaaaaaa', capturedAt: '2026-01-01T10:00:00.000Z', analysed: false },
  ],
};

function respond(options: { connected?: unknown; snapshots?: unknown } = {}): void {
  apiGet.mockImplementation(async (path: string) => {
    if (path === '/api/repositories/connected') {
      return options.connected ?? { status: 'OK', data: { connected: [REPOSITORY] } };
    }
    if (path.endsWith('/builder-only/snapshots')) {
      return options.snapshots ?? { status: 'OK', data: SNAPSHOTS };
    }
    throw new Error(`unexpected read ${path}`);
  });
}

async function render(projectId = 'prj_1', outcome?: Parameters<typeof SettingsScreen>[0]['outcome']) {
  return renderToStaticMarkup(await SettingsScreen({ projectId, outcome }));
}

beforeEach(() => {
  apiGet.mockReset();
});

describe('workspace settings', () => {
  test('shows the repository behind the workspace', async () => {
    respond();
    const html = await render();

    expect(html).toContain('acme/storefront');
    expect(html).toContain('Storefront');
    expect(html).toContain('GitHub');
    expect(html).toContain('main');
  });

  test('offers a scan that returns to this page, on the branch it last read', async () => {
    respond();
    const html = await render();

    expect(html).toContain('Scan now');
    expect(html).toContain('name="returnTo" value="/understand/workspace/prj_1/settings"');
    expect(html).toMatch(/name="branch"[^>]*value="main"/);
  });

  test('lists the scan history newest first, opening only analysed scans', async () => {
    respond();
    const html = await render();

    expect(html.indexOf('bbbbbbb')).toBeLessThan(html.indexOf('aaaaaaa'));
    expect(html).toContain('/understand/workspace/prj_1?snapshot=snp_2');
    expect(html).not.toContain('snapshot=snp_1');
    expect(html).toContain('Not analysed');
  });

  test('cannot send a disconnect without an explicit confirmation', async () => {
    respond();
    const html = await render();

    expect(html).toContain('Disconnect repository');
    expect(html).toMatch(/<input type="checkbox" name="confirm" required=""/);
  });

  test('says a disconnected repository is disconnected, and keeps its history', async () => {
    respond({ connected: { status: 'OK', data: { connected: [] } } });
    const html = await render();

    expect(html).toContain('This repository is not connected.');
    expect(html).toContain('/understand/repositories');
    expect(html).not.toContain('Disconnect repository');
    expect(html).toContain('bbbbbbb');
  });

  test('names a failed read rather than showing an empty repository', async () => {
    respond({
      connected: { status: 'UNAVAILABLE', code: 'SESSION_INVALID', message: 'Sign in again.', correlationId: 'cor_1' },
    });
    const html = await render();

    expect(html).toContain('SESSION_INVALID');
    expect(html).not.toContain('Scan now');
  });

  test('reports the outcome of the action that returned here', async () => {
    respond();
    expect(await render('prj_1', { runStarted: 'acme/storefront' })).toContain(
      'A scan started for acme/storefront',
    );
    expect(await render('prj_1', { errorCode: 'BRANCH_NOT_FOUND' })).toContain('BRANCH_NOT_FOUND');
  });
});

describe('where an action may return to', () => {
  test('accepts a workspace page', () => {
    expect(safeReturnPath('/understand/workspace/prj_1/settings')).toBe(
      '/understand/workspace/prj_1/settings',
    );
    expect(safeReturnPath('/understand/workspace/prj%2F1')).toBe('/understand/workspace/prj%2F1');
  });

  test('refuses anything else rather than redirecting to it', () => {
    for (const candidate of [
      '',
      null,
      undefined,
      'https://evil.example/understand/workspace/p',
      '//evil.example/understand/workspace/p',
      '/understand/workspace/p/settings?next=https://evil.example',
      '/understand/workspace/p/../../admin',
      '/projects/p/attention',
    ]) {
      expect(safeReturnPath(candidate)).toBeNull();
    }
  });
});
