'use server';

import { apiGet, apiSend } from '../../../server/api-client';

export interface ApiKeyView {
  readonly id: string;
  readonly name: string;
  readonly prefix: string;
  readonly last4: string;
  readonly status: string;
  readonly createdAt: string;
  readonly lastUsedAt: string | null;
}

export interface ApiKeyManagerState {
  readonly keys: ApiKeyView[];
  readonly displayOnce?: string;
  readonly error?: string;
}

export async function manageApiKeys(previous: ApiKeyManagerState, form: FormData): Promise<ApiKeyManagerState> {
  const intent = String(form.get('intent') ?? '');
  const id = String(form.get('id') ?? '');
  let displayOnce: string | undefined;
  let result;
  if (intent === 'create') {
    result = await apiSend<{ key: { plainTextKey: string } }>('/v1/api-keys', { method: 'POST', body: { name: String(form.get('name') ?? 'CLI key') } });
  } else if (intent === 'rotate' && id) {
    result = await apiSend<{ key: { plainTextKey: string } }>(`/v1/api-keys/${encodeURIComponent(id)}/rotate`, { method: 'POST' });
  } else if (intent === 'revoke' && id) {
    result = await apiSend<never>(`/v1/api-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
  } else {
    return { ...previous, error: 'Invalid API-key action.' };
  }
  if (result.status !== 'OK') return { ...previous, error: `${result.code}: ${result.message}` };
  if (intent !== 'revoke') displayOnce = (result.data as { key: { plainTextKey: string } }).key.plainTextKey;
  const listed = await apiGet<{ keys: ApiKeyView[] }>('/v1/api-keys', { revalidate: 0 });
  return listed.status === 'OK' ? { keys: listed.data.keys, ...(displayOnce ? { displayOnce } : {}) } : { ...previous, error: listed.message };
}
