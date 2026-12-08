import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

/**
 * The read path must surface the API's named failure, not just its status.
 *
 * A regression test for a diagnosability bug that cost several rounds of
 * debugging. The API answers errors as
 *
 *     { error: { code, message, correlationId } }
 *
 * and `apiSend` unwrapped that envelope while `apiGet` read only the top level.
 * So every failed read collapsed to `HTTP_401` / `HTTP_403` and the actual
 * reason was discarded before it reached the screen. On a live deployment that
 * meant "the API rejected our credentials" and "this workspace does not exist
 * yet" — SESSION_INVALID and WORKSPACE_NOT_AVAILABLE — were the same red box.
 *
 * Those codes are the entire point of the failure shape: a page can only give
 * different advice for different failures if it can tell them apart.
 */
describe('API error envelope', () => {
  const source = readFileSync(resolve('apps/web/src/server/api-client.ts'), 'utf8');

  test('both the read and the write path unwrap through one helper', () => {
    // Two hand-rolled unwrappings is how they drifted apart in the first place.
    expect(source.match(/namedError\(/g)?.length).toBeGreaterThanOrEqual(3);
    expect(source).not.toMatch(/as ApiErrorBody;\s*\n\s*return \{\s*\n\s*status: 'UNAVAILABLE',\s*\n\s*code: body\.code/);
  });

  test('the API really does nest its errors under `error`', () => {
    // The other half of the contract. If the API ever stops nesting, the
    // helper's fallback keeps working — but this pins why the helper exists.
    const api = readFileSync(resolve('apps/api/src/main.ts'), 'utf8');
    expect(api).toMatch(/error: \{ code: error\.code, message: error\.message, correlationId \}/);
  });

  test('the API states which authenticator is in effect', () => {
    // Preview mode has to match on both services; an API still in Clerk mode
    // answers 401 to a valid preview secret, which looks like a wrong secret.
    const api = readFileSync(resolve('apps/api/src/main.ts'), 'utf8');
    expect(api).toMatch(/auth: config\.preview \? 'preview' : 'clerk'/);
  });
});
