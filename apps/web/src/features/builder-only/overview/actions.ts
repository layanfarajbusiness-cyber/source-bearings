'use server';

/**
 * Rerun the scan, from the overview.
 *
 * The same write the connect page makes — a new run of the repository behind
 * this project — sent back here rather than to that page, because a reader who
 * asked for a fresh analysis of the thing they are looking at expects to stay
 * looking at it. The outcome travels in the URL as the server's own code, so
 * a refused run is explained rather than shrugged at.
 */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import type { WorkspaceRunSummary } from '@procli/contracts';

import { apiSend } from '../../../server/api-client';
import { builderOnlyProjectPath } from '../navigation';

export async function rerunScanAction(formData: FormData): Promise<void> {
  const projectId = String(formData.get('projectId') ?? '');
  const repositoryId = String(formData.get('repositoryId') ?? '');
  const branch = String(formData.get('branch') ?? '').trim();
  const path = builderOnlyProjectPath(projectId);

  if (!projectId || !repositoryId) redirect(`${path}?scan_error=INVALID_REQUEST`);

  const result = await apiSend<WorkspaceRunSummary>(
    `/api/repositories/${encodeURIComponent(repositoryId)}/runs`,
    { method: 'POST', body: branch ? { branch } : {} },
  );

  revalidatePath(path);
  redirect(
    result.status === 'OK'
      ? `${path}?scan=started`
      : `${path}?scan_error=${encodeURIComponent(result.code)}`,
  );
}
