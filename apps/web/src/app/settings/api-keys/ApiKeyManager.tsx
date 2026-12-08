'use client';

import * as React from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { manageApiKeys, type ApiKeyManagerState } from './actions';

function Submit({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { pending } = useFormStatus();
  return <button type="submit" disabled={pending}>{pending ? 'Working…' : children}</button>;
}

export function ApiKeyManager({ initial }: { initial: ApiKeyManagerState }): React.JSX.Element {
  const [state, action] = useFormState(manageApiKeys, initial);
  return <section aria-labelledby="api-key-heading">
    <h1 id="api-key-heading">CLI API keys</h1>
    <p>Keys belong to your active workspace. A new secret is shown once; Source Bearings stores only its hash, prefix, and last four characters.</p>
    {state.displayOnce ? <div role="status" className="pc-card"><strong>Copy this key now</strong><pre>{state.displayOnce}</pre></div> : null}
    {state.error ? <p role="alert">{state.error}</p> : null}
    <form action={action}>
      <input type="hidden" name="intent" value="create" />
      <label>Key name <input name="name" maxLength={80} required defaultValue="My CLI" /></label>
      <Submit>Create key</Submit>
    </form>
    <ul>
      {state.keys.map((key) => <li key={key.id} className="pc-card">
        <strong>{key.name}</strong> <code>{key.prefix}…{key.last4}</code> <span>{key.status}</span>
        {key.status === 'active' ? <>
          <form action={action}><input type="hidden" name="intent" value="rotate" /><input type="hidden" name="id" value={key.id} /><Submit>Rotate</Submit></form>
          <form action={action}><input type="hidden" name="intent" value="revoke" /><input type="hidden" name="id" value={key.id} /><Submit>Revoke</Submit></form>
        </> : null}
      </li>)}
    </ul>
  </section>;
}
