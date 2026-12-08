'use server';

/**
 * The one write on the Gaps surface.
 *
 * A plain form post: no optimistic rendering, no client-held draft. The page is
 * a statement of what the server holds, and the only honest way to update one
 * is to re-read it after the server has acted.
 *
 * Authorization is the server's, not this function's. A reader who may not
 * annotate gets a 404 from the API and lands back on the page with a code in
 * the URL — the form is hidden from them as well, but the hiding is a courtesy
 * and the refusal is the control.
 *
 * Failures carry the server's own error code back in the URL rather than a
 * message. The code is what the page turns into specific advice; flattening it
 * here would collapse "that finding is not in this analysis" and "you cannot
 * do that" into the same shrug.
 */
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { writeGapAnnotation } from './api';
import { builderOnlyProjectPath } from '../navigation';

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim();
}

export async function annotateGapFindingAction(formData: FormData): Promise<void> {
  const projectId = text(formData, 'projectId');
  const fingerprint = text(formData, 'fingerprint');
  const snapshot = text(formData, 'snapshot');
  const status = text(formData, 'status');
  const note = text(formData, 'note');
  const reason = text(formData, 'reason');

  const path = builderOnlyProjectPath(projectId, 'gaps');

  const search = new URLSearchParams();
  if (fingerprint) search.set('finding', fingerprint);
  if (snapshot) search.set('snapshot', snapshot);

  if (!projectId || !fingerprint || !status) {
    search.set('error', 'INVALID_REQUEST');
    redirect(`${path}?${search.toString()}`);
  }

  const result = await writeGapAnnotation(
    projectId,
    fingerprint,
    {
      status,
      // Empty is absent rather than an empty string. A stored empty note reads
      // on screen as somebody having written nothing on purpose.
      note: note.length > 0 ? note : undefined,
      reason: reason.length > 0 ? reason : undefined,
    },
    { snapshot: snapshot.length > 0 ? snapshot : undefined },
  );

  if (result.status !== 'OK') search.set('error', result.code);

  revalidatePath(path);
  redirect(`${path}?${search.toString()}`);
}
