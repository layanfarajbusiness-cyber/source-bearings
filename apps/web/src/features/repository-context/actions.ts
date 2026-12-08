'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import type { ConnectedRepositorySummary, WorkspaceRunSummary } from '@procli/contracts';

import { apiSend } from '../../server/api-client';
import { repositoriesPath, safeReturnPath } from './navigation';

/**
 * The three things a reader can do to a repository: connect it, run it, and
 * disconnect it.
 *
 * Each is a plain form action: no client-side state, no optimistic rendering.
 * The page is a statement of what is connected and what has been built, and the
 * only honest way to update it is to re-read it after the server has acted.
 *
 * A failure carries the server's own error code back in the URL rather than a
 * message. The code is what the page turns into specific advice — flattening it
 * here would collapse a rate limit, a revoked installation and a missing branch
 * into the same shrug.
 *
 * Run and disconnect are offered from a workspace's settings page as well as
 * from the repositories page, so they return to whichever page the form named
 * in `returnTo` — checked against the workspace paths, never trusted as given.
 */

/** Sends the reader back with a named outcome to render. */
function finish(query: string, returnTo: string | null = null): never {
  const target = returnTo ?? repositoriesPath();
  revalidatePath(target);
  if (returnTo) revalidatePath(repositoriesPath());
  redirect(`${target}?${query}`);
}

function returnPathFrom(formData: FormData): string | null {
  return safeReturnPath(String(formData.get('returnTo') ?? ''));
}

export async function connectRepositoryAction(formData: FormData): Promise<void> {
  const installationId = String(formData.get('installationId') ?? '');
  const fullName = String(formData.get('fullName') ?? '');
  const branch = String(formData.get('branch') ?? '').trim();

  const result = await apiSend<ConnectedRepositorySummary>('/api/repositories', {
    method: 'POST',
    body: {
      provider: 'github',
      installationId,
      fullName,
      ...(branch ? { branch } : {}),
    },
  });

  finish(
    result.status === 'OK'
      ? `connected=${encodeURIComponent(result.data.fullName)}`
      : `connection_error=${encodeURIComponent(result.code)}`,
  );
}

export async function runWorkspaceAction(formData: FormData): Promise<void> {
  const repositoryId = String(formData.get('repositoryId') ?? '');
  const branch = String(formData.get('branch') ?? '').trim();

  const result = await apiSend<WorkspaceRunSummary>(
    `/api/repositories/${encodeURIComponent(repositoryId)}/runs`,
    { method: 'POST', body: branch ? { branch } : {} },
  );

  finish(
    result.status === 'OK'
      ? `run_started=${encodeURIComponent(result.data.fullName)}`
      : `connection_error=${encodeURIComponent(result.code)}`,
    returnPathFrom(formData),
  );
}

export async function disconnectRepositoryAction(formData: FormData): Promise<void> {
  const repositoryId = String(formData.get('repositoryId') ?? '');
  const fullName = String(formData.get('fullName') ?? '');

  const result = await apiSend<never>(`/api/repositories/${encodeURIComponent(repositoryId)}`, {
    method: 'DELETE',
  });

  // A disconnected repository has nothing left to manage from its workspace,
  // so a successful disconnect always lands on the repositories page. A failed
  // one returns to wherever it was attempted, with the reason.
  finish(
    result.status === 'OK'
      ? `disconnected=${encodeURIComponent(fullName)}`
      : `connection_error=${encodeURIComponent(result.code)}`,
    result.status === 'OK' ? null : returnPathFrom(formData),
  );
}
