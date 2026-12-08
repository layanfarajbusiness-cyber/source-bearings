import { describe, expect, test } from 'vitest';

import { PREVIEW_IDENTITIES, PREVIEW_IDENTITY_HEADER, MIN_PREVIEW_SECRET_LENGTH } from '@procli/contracts';
import type { SaasActor, SaasStore } from '@procli/persistence/saas/saas-store';

import { authenticateDashboardRequest } from '../../apps/api/src/auth/authenticate-dashboard';
import { collectPreviewProblems, readPreviewConfig } from '../../apps/api/src/auth/preview-access';
import { collectConfigProblems, type ApiRuntimeConfig } from '../../apps/api/src/bootstrap/env/runtime';

const SECRET = 's'.repeat(MIN_PREVIEW_SECRET_LENGTH);

const request = (headers: Record<string, string> = {}) => ({ headers }) as never;

function actorFor(clerkUserId: string): SaasActor {
  return {
    clerkUserId,
    clerkOrganizationId: null,
    procliUserId: `internal-${clerkUserId}`,
    userId: `collab-${clerkUserId}`,
    tenantId: `tenant-${clerkUserId}`,
    tenantName: clerkUserId,
    workspaceType: 'personal',
    role: 'TENANT_OWNER',
  };
}

/** A store that provisions on demand, like the real one. */
function recordingStore(seeded: string[] = []) {
  const provisioned = new Set(seeded);
  const calls: Array<{ clerkUserId: string; email: string }> = [];
  const store = {
    async resolveClerkActor(clerkUserId: string) {
      return provisioned.has(clerkUserId) ? actorFor(clerkUserId) : null;
    },
    async provisionClerkUser(input: { clerkUserId: string; email: string }) {
      calls.push({ clerkUserId: input.clerkUserId, email: input.email });
      provisioned.add(input.clerkUserId);
      return { procliUserId: 'p', userId: 'c', tenantId: 't' };
    },
  } as unknown as SaasStore;
  return { store, calls };
}

const previewConfig = { preview: { secret: SECRET } } as ApiRuntimeConfig;

describe('preview access gate', () => {
  test('needs both the flag and a long secret', () => {
    expect(readPreviewConfig({}).preview).toBeUndefined();
    // The secret alone must not enable it — a value left behind in an
    // environment should never silently switch off authentication.
    expect(readPreviewConfig({ PROCLI_PREVIEW_SECRET: SECRET }).preview).toBeUndefined();
    expect(readPreviewConfig({ PROCLI_PREVIEW_MODE: '1', PROCLI_PREVIEW_SECRET: SECRET }).preview).toEqual({
      secret: SECRET,
    });
  });

  test('a short secret is a reported problem, not a silent fall back to Clerk', () => {
    expect(readPreviewConfig({ PROCLI_PREVIEW_MODE: '1', PROCLI_PREVIEW_SECRET: 'short' }).preview).toBeUndefined();
    // Both messages state the matching requirement, because setting the secret
    // on one service and not the other trades this failure for a 401 later.
    const tooShort = collectPreviewProblems({ PROCLI_PREVIEW_MODE: '1', PROCLI_PREVIEW_SECRET: 'short' });
    expect(tooShort).toHaveLength(1);
    expect(tooShort[0]).toContain(`at least ${MIN_PREVIEW_SECRET_LENGTH} characters`);
    expect(tooShort[0]).toContain('identical on the API and web services');

    const missing = collectPreviewProblems({ PROCLI_PREVIEW_MODE: '1' });
    expect(missing).toHaveLength(1);
    expect(missing[0]).toContain('PROCLI_PREVIEW_SECRET is required when PROCLI_PREVIEW_MODE=1.');
    expect(missing[0]).toContain('identical on the API and web services');
    expect(collectPreviewProblems({})).toEqual([]);
  });

  test('Clerk variables stop being required, and GitHub does not', () => {
    const base = {
      DATABASE_URL: 'postgres://example',
      GITHUB_APP_SLUG: 'procli',
      GITHUB_APP_ID: '123',
      GITHUB_APP_PRIVATE_KEY: 'key',
      PROCLI_WEB_ORIGIN: 'https://app.example.test',
      PROCLI_KEY_PEPPER: 'p'.repeat(32),
    } satisfies NodeJS.ProcessEnv;

    const withClerk = collectConfigProblems(base);
    expect(withClerk).toContain('CLERK_SECRET_KEY is required.');
    expect(withClerk).toContain('CLERK_AUTHORIZED_PARTIES is required.');

    const withPreview = collectConfigProblems({
      ...base,
      PROCLI_PREVIEW_MODE: '1',
      PROCLI_PREVIEW_SECRET: SECRET,
    });
    expect(withPreview).toEqual([]);

    // Repository connection works the same in both modes, so its configuration
    // stays required — preview mode is about identity, not about GitHub.
    const withoutGithub = collectConfigProblems({
      ...base,
      GITHUB_APP_ID: '',
      GITHUB_APP_PRIVATE_KEY: '',
      PROCLI_PREVIEW_MODE: '1',
      PROCLI_PREVIEW_SECRET: SECRET,
    });
    expect(withoutGithub).toContain('GITHUB_APP_ID is required.');
    expect(withoutGithub).toContain('GITHUB_APP_PRIVATE_KEY or GITHUB_APP_PRIVATE_KEY_BASE64 is required.');
  });
});

describe('preview request authentication', () => {
  test('rejects a missing, empty or wrong secret', async () => {
    const { store } = recordingStore();
    for (const headers of [{}, { authorization: 'Bearer ' }, { authorization: `Bearer ${'x'.repeat(48)}` }, { authorization: SECRET }]) {
      await expect(
        authenticateDashboardRequest({ request: request(headers), store, config: previewConfig }),
      ).rejects.toMatchObject({ status: 401 });
    }
  });

  test('provisions the requested persona and returns its real actor', async () => {
    const { store, calls } = recordingStore();

    const second = await authenticateDashboardRequest({
      request: request({ authorization: `Bearer ${SECRET}`, [PREVIEW_IDENTITY_HEADER]: 'preview_second_builder' }),
      store,
      config: previewConfig,
    });

    expect(second.clerkUserId).toBe('preview_second_builder');
    expect(calls).toEqual([{ clerkUserId: 'preview_second_builder', email: 'second-builder@preview.invalid' }]);

    // Second call resolves the existing persona rather than provisioning again.
    await authenticateDashboardRequest({
      request: request({ authorization: `Bearer ${SECRET}`, [PREVIEW_IDENTITY_HEADER]: 'preview_second_builder' }),
      store,
      config: previewConfig,
    });
    expect(calls).toHaveLength(1);
  });

  test('personas get separate tenants, which is what makes the handover testable', async () => {
    const { store } = recordingStore();
    const actors = await Promise.all(
      PREVIEW_IDENTITIES.map((identity) =>
        authenticateDashboardRequest({
          request: request({ authorization: `Bearer ${SECRET}`, [PREVIEW_IDENTITY_HEADER]: identity.id }),
          store,
          config: previewConfig,
        }),
      ),
    );
    expect(new Set(actors.map((actor) => actor.tenantId)).size).toBe(PREVIEW_IDENTITIES.length);
  });

  test('an unknown persona resolves to the first rather than to nothing', async () => {
    const { store } = recordingStore();
    const actor = await authenticateDashboardRequest({
      request: request({ authorization: `Bearer ${SECRET}`, [PREVIEW_IDENTITY_HEADER]: 'preview_root' }),
      store,
      config: previewConfig,
    });
    expect(actor.clerkUserId).toBe(PREVIEW_IDENTITIES[0]!.id);
  });

  test('never falls through to Clerk, and Clerk never falls through to it', async () => {
    // With preview configured, a Clerk token is not a credential: the branch is
    // taken on configuration, so an unrelated bearer is simply the wrong secret.
    const { store } = recordingStore();
    await expect(
      authenticateDashboardRequest({
        request: request({ authorization: 'Bearer eyJhbGciOiJSUzI1NiJ9.e30.x' }),
        store,
        config: previewConfig,
      }),
    ).rejects.toMatchObject({ status: 401, code: 'PREVIEW_SECRET_REJECTED' });

    // And without preview configured, the shared secret is not accepted either.
    const clerkOnly = { clerkSecretKey: 'sk_test', clerkAuthorizedParties: ['https://example.com'] } as ApiRuntimeConfig;
    await expect(
      authenticateDashboardRequest({ request: request({ authorization: `Bearer ${SECRET}` }), store, config: clerkOnly }),
    ).rejects.toMatchObject({ status: 401, code: 'CLERK_SESSION_INVALID' });
  });

  /**
   * The codes have to identify the authenticator, not just the outcome.
   *
   * A two-service preview deployment has exactly two common misconfigurations —
   * the API was never switched into preview mode, or the two services hold
   * different secrets — and while both answered `SESSION_INVALID` there was no
   * way to tell them apart from the browser. They have completely different
   * fixes, so a shared code sends whoever is debugging to the wrong service.
   */
  test('the two authenticators fail under different codes', async () => {
    const { store } = recordingStore();
    const wrongSecret = request({ authorization: `Bearer ${'z'.repeat(MIN_PREVIEW_SECRET_LENGTH)}` });

    const preview = await authenticateDashboardRequest({ request: wrongSecret, store, config: previewConfig }).catch(
      (error: { code: string }) => error.code,
    );
    const clerk = await authenticateDashboardRequest({
      request: wrongSecret,
      store,
      config: { clerkSecretKey: 'sk_test', clerkAuthorizedParties: ['https://example.com'] } as ApiRuntimeConfig,
    }).catch((error: { code: string }) => error.code);

    expect(preview).toBe('PREVIEW_SECRET_REJECTED');
    expect(clerk).toBe('CLERK_SESSION_INVALID');
    expect(preview).not.toBe(clerk);
  });

  test('a missing credential also names the mode', async () => {
    const { store } = recordingStore();
    await expect(
      authenticateDashboardRequest({ request: request(), store, config: previewConfig }),
    ).rejects.toMatchObject({ code: 'PREVIEW_SECRET_REQUIRED' });
    await expect(
      authenticateDashboardRequest({
        request: request(),
        store,
        config: { clerkSecretKey: 'sk_test', clerkAuthorizedParties: ['https://x.example'] } as ApiRuntimeConfig,
      }),
    ).rejects.toMatchObject({ code: 'CLERK_AUTHENTICATION_REQUIRED' });
  });
});
