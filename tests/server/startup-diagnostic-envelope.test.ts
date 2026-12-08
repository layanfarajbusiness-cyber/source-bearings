import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

import { startStartupDiagnosticServer } from '@procli/observability';
import { adviceFor } from '../../apps/web/src/features/repository-context/copy/connection-copy';

/**
 * The diagnosis has to survive the trip to the screen.
 *
 * When a service cannot start it binds a listener that answers every request
 * with 503 and its own list of problems — including the API calls the frontend
 * makes. Those clients read `error.code` and `error.message`, and fall back to
 * the bare status when neither is present.
 *
 * So for several rounds of a real deployment the reason was sitting in the
 * response body while the screen showed only `HTTP_503`, which is precisely the
 * dead end this listener exists to prevent.
 */
describe('startup diagnostic response', () => {
  async function fetchDiagnostic(accept: string): Promise<{ status: number; body: string }> {
    const server = startStartupDiagnosticServer({
      service: 'procli-api',
      port: 0,
      problems: ['DATABASE_URL is required.', 'PROCLI_KEY_PEPPER is required.'],
      documentation: 'docs/deployment.md',
    });

    await new Promise((resolve) => server.on('listening', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/repositories`, {
        headers: { accept },
      });
      return { status: response.status, body: await response.text() };
    } finally {
      server.close();
    }
  }

  test('carries the standard error envelope a client can read', async () => {
    const { status, body } = await fetchDiagnostic('application/json');
    const parsed = JSON.parse(body) as { error?: { code?: string; message?: string } };

    expect(status).toBe(503);
    expect(parsed.error?.code).toBe('SERVICE_NOT_CONFIGURED');
    // The message has to carry the problems, not merely repeat the status.
    expect(parsed.error?.message).toContain('DATABASE_URL is required.');
    expect(parsed.error?.message).toContain('PROCLI_KEY_PEPPER is required.');
  });

  test('still answers a browser in plain text', async () => {
    const { body } = await fetchDiagnostic('text/html');
    expect(body).toContain('procli-api cannot start.');
    expect(body).toContain('- DATABASE_URL is required.');
  });

  test('says a redeploy is needed rather than implying it clears itself', async () => {
    // The wording used to be "served only while configuration is incomplete",
    // which reads as a promise. This process has already failed to start and
    // never retries, so the page outlives the fault it describes.
    const { body } = await fetchDiagnostic('text/html');
    expect(body).toContain('does not retry');
    expect(body).toContain('Redeploy the service');
    expect(body).not.toContain('served only while configuration is incomplete');
  });

  test('the frontend has advice for the code rather than falling through', async () => {
    // Falling through to CONNECTION_FAILED would render "could not determine
    // why" for a failure the response explained precisely.
    const advice = adviceFor('SERVICE_NOT_CONFIGURED');
    expect(advice.message).not.toBe(adviceFor('CONNECTION_FAILED').message);
    expect(advice.retryable).toBe(false);
  });
});

/**
 * The last hop: curated copy must not swallow the server's specifics.
 *
 * `adviceFor` turns a code into a sentence and a next action, which is right
 * for failures a page can anticipate. It is wrong when the server holds the
 * only specifics — a misconfigured service lists which variables are missing —
 * and rendering only "its configuration is incomplete" throws that away.
 */
describe('server detail reaches the page', () => {
  test('ErrorState renders the server message alongside the advice', () => {
    const source = readFileSync(
      resolve('packages/ui/src/components/EmptyState.tsx'),
      'utf8',
    );
    expect(source).toContain('detail?: string;');
    // Suppressed when it merely repeats the curated line, so the notice does
    // not say the same sentence twice.
    expect(source).toContain('detail !== message');
  });

  test('the connect screen passes it rather than discarding it', () => {
    const source = readFileSync(
      resolve('apps/web/src/features/repository-context/components/ConnectRepositoriesScreen.tsx'),
      'utf8',
    );
    expect(source).toMatch(/detail=\{result\.message\}/);
  });
});
