import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';

// @ts-expect-error - deployment scripts are plain ESM, deliberately unbuilt.
import { bindHost } from '../../scripts/deploy/web-standalone.mjs';
// @ts-expect-error - same.
import { parseServerArgs } from '../../scripts/deploy/web-start.mjs';

/**
 * The frontend has to bind an address the platform's router can reach.
 *
 * This is a regression test for a real outage. `web-start.mjs` used to pass
 * `process.env.HOSTNAME ?? '0.0.0.0'` to Next's standalone server. Every OCI
 * runtime sets HOSTNAME to the container's id, so the fallback never fired, the
 * server tried to resolve the id as a bind address, and it exited with
 * `getaddrinfo ENOTFOUND` before listening on anything. The platform answered
 * 502 in about three milliseconds — which looks exactly like a build that never
 * produced a server, and is why it took a while to find.
 */
describe('frontend bind address', () => {
  test('ignores a container-assigned HOSTNAME', () => {
    // What Docker actually sets: the container id.
    expect(bindHost({ HOSTNAME: 'a1b2c3d4e5f6' })).toBe('0.0.0.0');
    // And what a platform that sets a friendlier name would produce.
    expect(bindHost({ HOSTNAME: 'example-web' })).toBe('0.0.0.0');
  });

  test('binds every interface when nothing is set', () => {
    expect(bindHost({})).toBe('0.0.0.0');
    expect(bindHost({ PROCLI_WEB_BIND_HOST: '   ' })).toBe('0.0.0.0');
  });

  test('honours an explicit Procli-specific override', () => {
    // Deliberately its own variable: nothing else in a container sets it by
    // accident, which is precisely what went wrong with HOSTNAME.
    expect(bindHost({ PROCLI_WEB_BIND_HOST: '127.0.0.1', HOSTNAME: 'a1b2c3d4e5f6' })).toBe('127.0.0.1');
  });

  test('the start script replaces HOSTNAME rather than defaulting it', () => {
    // Comments stripped first. The file explains the bug by quoting Next's own
    // `process.env.HOSTNAME || '0.0.0.0'`, and an assertion that cannot tell
    // that prose from the code it warns about would fail on its own warning.
    const code = readFileSync(resolve('scripts/deploy/web-start.mjs'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

    // The shape of the original bug: any `??` or `||` fallback on HOSTNAME is
    // dead code in a container, because the variable is always already set.
    expect(code).not.toMatch(/process\.env\.HOSTNAME\s*(\?\?|\|\|)/);
    expect(code).toContain('HOSTNAME: host');
  });
});

/**
 * A second regression test for the same outage, from the other direction.
 *
 * The platform does not run the repository-root dispatcher for the frontend. It
 * runs the frontend's own package script and appends its own flags:
 *
 *     next start -- --hostname 0.0.0.0 --port 3000
 *
 * `next start` accepts neither after a `--`, so it read `--hostname` as the
 * project directory and exited before binding — the same 502 with no upstream,
 * reached a different way. The flags are reasonable; nothing was accepting them.
 */
describe('platform-supplied server flags', () => {
  test('reads host and port flags added by the deployment platform', () => {
    expect(parseServerArgs(['--', '--hostname', '0.0.0.0', '--port', '3000'])).toEqual({
      hostname: '0.0.0.0',
      port: '3000',
    });
  });

  test('accepts the equals form and the short port flag', () => {
    expect(parseServerArgs(['--hostname=127.0.0.1', '--port=8080'])).toEqual({
      hostname: '127.0.0.1',
      port: '8080',
    });
    expect(parseServerArgs(['-p', '4000'])).toEqual({ port: '4000' });
  });

  test('ignores flags with no value rather than consuming the next flag', () => {
    // `--hostname --port 3000` must not bind to the string "--port".
    expect(parseServerArgs(['--hostname', '--port', '3000'])).toEqual({ port: '3000' });
    expect(parseServerArgs([])).toEqual({});
    expect(parseServerArgs(['--unrelated', 'value'])).toEqual({});
  });

  test('the frontend package scripts run the standalone wrappers', () => {
    const scripts = JSON.parse(readFileSync(resolve('apps/web/package.json'), 'utf8')).scripts;

    // `next start` cannot serve an `output: standalone` build at all: it warns,
    // starts, and then answers every request with a 500.
    expect(scripts.start).not.toMatch(/next\s+start/);
    expect(scripts.start).toContain('web-start.mjs');

    // And the build has to copy the static assets Next leaves out of the
    // standalone tree, or every stylesheet and script 404s.
    expect(scripts.build).toContain('web-standalone.mjs');
  });
});
