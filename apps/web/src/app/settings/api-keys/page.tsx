import * as React from 'react';
import { apiGet } from '../../../server/api-client';
import { ApiKeyManager } from './ApiKeyManager';
import type { ApiKeyView } from './actions';

export const metadata = { title: 'API keys · Source Bearings' };
export const dynamic = 'force-dynamic';

export default async function ApiKeysPage(): Promise<React.JSX.Element> {
  const result = await apiGet<{ keys: ApiKeyView[] }>('/v1/api-keys', { revalidate: 0 });
  return <main className="pc-main"><div className="pc-page">
    <ApiKeyManager initial={result.status === 'OK' ? { keys: result.data.keys } : { keys: [], error: result.message }} />
  </div></main>;
}
