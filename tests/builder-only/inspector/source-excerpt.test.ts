/**
 * Showing the code behind a claim.
 *
 * The inspector says what an element is; this says why Procli believes it. It
 * is the end of the chain the whole product exists to make walkable — click a
 * thing, see the lines that produced it — so the ways it can go wrong are
 * specific.
 *
 * It must render source as text. The excerpt is repository content, and a
 * viewer that let it become markup would turn every analysed repository into
 * a way to attack the person analysing it.
 *
 * It must not show source to a reader who may not see source. The excerpt list
 * is already empty for those roles by the time it arrives, and the viewer has
 * to read that as "not shown" rather than as "no code".
 *
 * And it must distinguish an excerpt that was withheld from one that is
 * merely absent. A blank panel where key material was redacted reads as a
 * blank file.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import { githubBlobUrl } from '../../../packages/domain/src/application-knowledge';
import { SourceExcerpt } from '../../../apps/web/src/features/builder-only/inspector/SourceExcerpt';
import type { PageSourceExcerpt } from '../../../packages/contracts/src';

function excerpt(overrides: Partial<PageSourceExcerpt> = {}): PageSourceExcerpt {
  return {
    evidenceId: 'ev_1',
    path: 'app/dashboard/page.tsx',
    startLine: 12,
    endLine: 13,
    excerptStartLine: 10,
    text: ['const a = 1;', 'export default function Page() {', '  return <p>Hi</p>;', '}'].join(
      '\n',
    ),
    language: 'typescript',
    limitationCodes: [],
    ...overrides,
  };
}

function render(node: React.JSX.Element): string {
  return renderToStaticMarkup(node);
}

describe('the GitHub deep link', () => {
  test('points at the analysed commit, not at a branch', () => {
    const url = githubBlobUrl({
      repository: 'acme/storefront',
      commitSha: 'abc1234',
      path: 'app/dashboard/page.tsx',
      startLine: 12,
      endLine: 14,
    });

    // A branch link drifts: the lines it highlights today are different lines
    // next week, and the evidence stops matching the claim.
    expect(url).toBe(
      'https://github.com/acme/storefront/blob/abc1234/app/dashboard/page.tsx#L12-L14',
    );
  });

  test('links a single line without a pointless range', () => {
    expect(
      githubBlobUrl({
        repository: 'acme/storefront',
        commitSha: 'abc1234',
        path: 'app/page.tsx',
        startLine: 7,
        endLine: 7,
      }),
    ).toBe('https://github.com/acme/storefront/blob/abc1234/app/page.tsx#L7');
  });

  test('builds no link when the repository or the commit is unknown', () => {
    expect(
      githubBlobUrl({ commitSha: 'abc1234', path: 'app/page.tsx', startLine: 1, endLine: 1 }),
    ).toBeUndefined();
    expect(
      githubBlobUrl({ repository: 'acme/storefront', path: 'app/page.tsx', startLine: 1, endLine: 1 }),
    ).toBeUndefined();
  });

  test('escapes the parts it is given rather than trusting them', () => {
    const url = githubBlobUrl({
      repository: 'acme/store front',
      commitSha: 'abc 1234',
      path: 'app/a b/page tsx.tsx',
      startLine: 1,
      endLine: 1,
    });

    // Repository names and paths come from a provider payload. A link built by
    // concatenation is a link somebody else gets to shape.
    expect(url).not.toContain(' ');
    expect(url).toContain('store%20front');
    expect(url?.startsWith('https://github.com/')).toBe(true);
  });

  test('cannot be redirected somewhere other than github.com', () => {
    const url = githubBlobUrl({
      repository: 'evil.example.com/x',
      commitSha: 'a',
      path: 'p',
      startLine: 1,
      endLine: 1,
    });

    expect(url?.startsWith('https://github.com/')).toBe(true);
  });
});

describe('the excerpt viewer', () => {
  test('shows the path, the analysed commit and the range', () => {
    const html = render(
      SourceExcerpt({
        excerpt: excerpt(),
        repository: 'acme/storefront',
        commitSha: 'abc1234',
      }),
    );

    expect(html).toContain('app/dashboard/page.tsx');
    expect(html).toContain('abc1234');
    expect(html).toContain('12');
  });

  test('numbers the lines from where the excerpt starts, not from the range', () => {
    const html = render(SourceExcerpt({ excerpt: excerpt() }));

    // The window opens above the evidence so the reader has context. Numbering
    // it from the range would put the wrong number against every line.
    expect(html).toContain('>10<');
    expect(html).toContain('>11<');
  });

  test('renders repository source as text, never as markup', () => {
    const html = render(
      SourceExcerpt({
        excerpt: excerpt({
          text: '<script>alert(1)</script><img onerror="x" src=y>',
        }),
      }),
    );

    // The property that matters is that no element is created. The escaped
    // text still contains the characters `onerror=`, which is correct and
    // harmless: it sits inside a text node, so no attribute exists.
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('onerror=&quot;x&quot;');
  });

  test('offers the GitHub link when the commit is known', () => {
    const html = render(
      SourceExcerpt({ excerpt: excerpt(), repository: 'acme/storefront', commitSha: 'abc1234' }),
    );

    expect(html).toContain(
      'https://github.com/acme/storefront/blob/abc1234/app/dashboard/page.tsx#L12-L13',
    );
    expect(html).toContain('rel="noreferrer noopener"');
  });

  test('offers no link at all rather than a broken one', () => {
    const html = render(SourceExcerpt({ excerpt: excerpt() }));

    expect(html).not.toContain('github.com');
  });

  test('says an excerpt was withheld rather than showing a blank panel', () => {
    const html = render(
      SourceExcerpt({
        excerpt: excerpt({ text: undefined, limitationCodes: ['EXCERPT_WITHHELD_KEY_MATERIAL'] }),
      }),
    );

    expect(html.toLowerCase()).toContain('withheld');
    expect(html).toContain('EXCERPT_WITHHELD_KEY_MATERIAL');
  });

  test('says a truncated excerpt is truncated', () => {
    const html = render(
      SourceExcerpt({ excerpt: excerpt({ limitationCodes: ['EXCERPT_TRUNCATED'] }) }),
    );

    expect(html).toContain('EXCERPT_TRUNCATED');
  });

  test('says source is not shown when there is no excerpt for this reader', () => {
    const html = render(SourceExcerpt({ excerpt: undefined }));

    // For a reader without source permission the list arrives empty. "Not
    // shown" and "no code" are different sentences, and only one is true.
    expect(html.toLowerCase()).toContain('not shown');
  });
});
