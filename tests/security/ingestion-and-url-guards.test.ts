/**
 * Security regression tests for repository ingestion and URL handling.
 *
 * Every test here is an attack, named as one. They exist because each of these
 * controls is invisible when it works and catastrophic when it silently stops
 * working — a size cap that is checked against a number the attacker supplied
 * looks exactly like a size cap that works.
 */
import { describe, expect, it } from 'vitest';

import {
  ArchiveRejectionLog,
  checkArchiveEntry,
  checkArchiveEntryCount,
  checkProducedBytes,
  isSafeArchivePath,
  MAX_ENTRY_BYTES,
} from '@procli/shared/archive-safety';
import {
  checkFetchableUrl,
  checkRenderableUrl,
  isBlockedHost,
  resolveSafeRedirect,
} from '@procli/shared/url-safety';

function entry(overrides: Record<string, unknown> = {}) {
  return {
    path: 'src/index.ts',
    declaredBytes: 1000,
    compressedBytes: 400,
    isDirectory: false,
    ...overrides,
  };
}

describe('archive path traversal', () => {
  it('refuses a path that climbs out of the archive root', () => {
    expect(isSafeArchivePath('../../etc/passwd')).toMatchObject({
      safe: false,
      reason: 'path_traversal',
    });
    expect(isSafeArchivePath('src/../../../etc/passwd').safe).toBe(false);
  });

  it('refuses a Windows-style traversal', () => {
    // A zip written on Windows carries backslashes, and a check that only knows
    // about forward slashes waves it straight through.
    expect(isSafeArchivePath('..\\..\\windows\\system32').safe).toBe(false);
  });

  it('refuses an absolute path', () => {
    expect(isSafeArchivePath('/etc/passwd')).toMatchObject({ safe: false, reason: 'absolute_path' });
  });

  it('refuses a drive letter, which is absolute without a leading slash', () => {
    expect(isSafeArchivePath('C:\\windows\\system32')).toMatchObject({
      safe: false,
      reason: 'absolute_path',
    });
  });

  it('refuses an embedded NUL, which truncates the path downstream', () => {
    // Anything that later hands this to a C API sees only the part before the
    // NUL, so the rest would be invisible to every check above.
    expect(isSafeArchivePath('src/ok.ts\0../../etc/passwd').safe).toBe(false);
  });

  it('accepts an ordinary repository path', () => {
    expect(isSafeArchivePath('apps/web/src/app/page.tsx').safe).toBe(true);
  });

  it('refuses an absurdly long path', () => {
    expect(isSafeArchivePath(`${'a/'.repeat(600)}file.ts`).safe).toBe(false);
  });
});

describe('archive entries that are not files', () => {
  it('refuses a symlink', () => {
    // A link to /etc/passwd turns any later extract-to-disk into an arbitrary
    // read.
    expect(checkArchiveEntry(entry({ isSymlink: true }))).toMatchObject({
      accepted: false,
      reason: 'not_a_regular_file',
    });
  });

  it('skips a directory without calling it a rejection', () => {
    expect(checkArchiveEntry(entry({ isDirectory: true }))).toEqual({ accepted: false });
  });
});

describe('zip bombs', () => {
  it('refuses an implausible compression ratio before decompressing', () => {
    expect(
      checkArchiveEntry(entry({ declaredBytes: 400_000, compressedBytes: 400 })),
    ).toMatchObject({ accepted: false, reason: 'compression_ratio' });
  });

  it('tolerates a genuinely repetitive file', () => {
    // A large lockfile or a generated dump compresses well and is not an
    // attack. Refusing it would make the guard something operators disable.
    expect(checkArchiveEntry(entry({ declaredBytes: 40_000, compressedBytes: 1000 })).accepted).toBe(true);
  });

  it('stops an entry that lied about its size, which is the whole attack', () => {
    // This is the check that matters. Every pre-decompression check reads a
    // number the archive's author chose; the classic bomb declares four
    // kilobytes and expands to hundreds of megabytes.
    expect(checkArchiveEntry(entry({ declaredBytes: 4000, compressedBytes: 400 })).accepted).toBe(true);

    expect(
      checkProducedBytes({ producedBytes: 400_000_000, declaredBytes: 4000, totalSoFar: 0 }),
    ).toMatchObject({ accepted: false, reason: 'entry_too_large' });
  });

  it('stops the archive as a whole once the total is exceeded', () => {
    expect(
      checkProducedBytes({
        producedBytes: MAX_ENTRY_BYTES,
        declaredBytes: MAX_ENTRY_BYTES,
        totalSoFar: 64 * 1024 * 1024,
      }),
    ).toMatchObject({ accepted: false, reason: 'total_size' });
  });

  it('refuses an archive with an implausible number of entries', () => {
    // Millions of tiny files exhaust the process without any one being large.
    expect(checkArchiveEntryCount(5_000_000)).toMatchObject({
      accepted: false,
      reason: 'entry_count',
    });
    expect(checkArchiveEntryCount(5_000).accepted).toBe(true);
  });
});

describe('what was refused is reportable', () => {
  it('tallies reasons so a snapshot can say what it could not read', () => {
    // A partial tree presented as complete is the dishonesty this product
    // exists to prevent, and that applies to ingestion as much as analysis.
    const log = new ArchiveRejectionLog();
    log.record('path_traversal');
    log.record('path_traversal');
    log.record('entry_too_large');
    log.record(undefined);

    expect(log.total).toBe(3);
    expect(log.summary()).toEqual({ entry_too_large: 1, path_traversal: 2 });
  });
});

describe('SSRF', () => {
  it('refuses the cloud metadata endpoint', () => {
    // The single most valuable SSRF target in any hosted deployment: it hands
    // instance credentials to anything that asks.
    expect(checkFetchableUrl('https://169.254.169.254/latest/meta-data/')).toMatchObject({
      safe: false,
      reason: 'blocked_destination',
    });
    expect(isBlockedHost('metadata.google.internal')).toBe(true);
  });

  it('refuses loopback and private ranges', () => {
    for (const host of ['127.0.0.1', 'localhost', '10.0.0.5', '172.16.0.1', '192.168.1.1', '0.0.0.0']) {
      expect(isBlockedHost(host)).toBe(true);
    }
  });

  it('refuses IPv6 loopback and an IPv4-mapped private address', () => {
    expect(isBlockedHost('::1')).toBe(true);
    expect(isBlockedHost('::ffff:169.254.169.254')).toBe(true);
    expect(isBlockedHost('fe80::1')).toBe(true);
  });

  it('refuses internal-looking suffixes', () => {
    expect(isBlockedHost('payments.internal')).toBe(true);
    expect(isBlockedHost('db.cluster.local')).toBe(true);
  });

  it('refuses a non-HTTPS scheme', () => {
    // A redirect chain starting at HTTP is trivially interceptable, and an
    // evidence link is something a reviewer is expected to trust.
    expect(checkFetchableUrl('http://example.com/evidence.pdf').reason).toBe('scheme_not_allowed');
    expect(checkFetchableUrl('file:///etc/passwd').reason).toBe('scheme_not_allowed');
    expect(checkFetchableUrl('gopher://example.com').reason).toBe('scheme_not_allowed');
  });

  it('refuses credentials embedded in the URL', () => {
    // They leak into logs and referrers, and `user@host` is a classic way to
    // make a URL look like it points somewhere it does not.
    expect(checkFetchableUrl('https://user:pw@example.com/x').reason).toBe('credentials_in_url');
  });

  it('accepts an ordinary public HTTPS URL', () => {
    expect(checkFetchableUrl('https://evidence.example.com/report.pdf').safe).toBe(true);
  });
});

describe('stored XSS through a URL field', () => {
  it('refuses javascript: and data: in something that will be rendered', () => {
    // Delivered through a field that looks like a URL, which is why the
    // renderable check is scheme-restricted even though nothing fetches it.
    expect(checkRenderableUrl('javascript:alert(1)').reason).toBe('scheme_not_allowed');
    expect(checkRenderableUrl('data:text/html,<script>alert(1)</script>').reason).toBe(
      'scheme_not_allowed',
    );
  });

  it('accepts the schemes a link may legitimately use', () => {
    expect(checkRenderableUrl('https://example.com').safe).toBe(true);
    expect(checkRenderableUrl('mailto:buyer@example.com').safe).toBe(true);
  });
});

describe('open redirect', () => {
  const allowed = ['https://app.procli.example'];
  const fallback = '/projects';

  it('accepts a relative path, which cannot leave the origin', () => {
    expect(resolveSafeRedirect({ candidate: '/projects/1', allowedOrigins: allowed, fallback })).toBe(
      '/projects/1',
    );
  });

  it('refuses a protocol-relative URL that only looks like a path', () => {
    // `//evil.example` starts with a slash and leaves the origin, which is why
    // the check is not simply "starts with a slash".
    expect(resolveSafeRedirect({ candidate: '//evil.example', allowedOrigins: allowed, fallback })).toBe(
      fallback,
    );
    expect(resolveSafeRedirect({ candidate: '/\\evil.example', allowedOrigins: allowed, fallback })).toBe(
      fallback,
    );
  });

  it('refuses a lookalike origin that would pass a prefix test', () => {
    // `https://app.procli.example.evil.test` starts with the allowed origin as
    // a string. Comparing parsed origins is what makes that fail.
    expect(
      resolveSafeRedirect({
        candidate: 'https://app.procli.example.evil.test/phish',
        allowedOrigins: allowed,
        fallback,
      }),
    ).toBe(fallback);
  });

  it('accepts an origin the deployment actually owns', () => {
    expect(
      resolveSafeRedirect({
        candidate: 'https://app.procli.example/billing',
        allowedOrigins: allowed,
        fallback,
      }),
    ).toBe('https://app.procli.example/billing');
  });

  it('falls back rather than throwing on junk', () => {
    // Every caller wants a destination and none has anything useful to do with
    // an error.
    expect(resolveSafeRedirect({ candidate: 'not a url', allowedOrigins: allowed, fallback })).toBe(fallback);
    expect(resolveSafeRedirect({ candidate: null, allowedOrigins: allowed, fallback })).toBe(fallback);
  });
});
