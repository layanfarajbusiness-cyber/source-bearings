/**
 * Stepping through every reference behind an element.
 *
 * The single-window viewer next door proves one excerpt renders safely. This
 * proves the reader can reach all of them: a control's own line, the
 * declaration of the component that renders it, the condition that shows it
 * and the action it is wired to are four different files, and the one the
 * reader asked about is rarely the first.
 *
 * The hostile cases are here rather than in a separate security file because
 * they are the same code path. A repository is allowed to contain
 * `<script>alert(1)</script>` in a string, a path with `../..` in it and a
 * line ten thousand characters long, and none of those may change anything
 * about the interface displaying them.
 */
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { PageSourceExcerpt } from '@procli/contracts';

import { SourceEvidenceViewer } from '../../../apps/web/src/features/builder-only/inspector/SourceEvidenceViewer';
import { evidenceForNode } from '../../../apps/web/src/features/builder-only/inspector/evidence-roles';
import { findNode } from '../../../apps/web/src/features/builder-only/page-view/selection';
import { CHECKOUT_COMMIT, checkoutExcerpts, checkoutPageModel } from './fixtures';

const model = checkoutPageModel();
const excerpts = checkoutExcerpts();

function entriesFor(nodeId: string) {
  const node = findNode(model, nodeId);
  if (!node) throw new Error(`no node ${nodeId}`);
  return evidenceForNode(model, node);
}

function render(nodeId: string, selectedEvidenceId?: string): string {
  // Rendered as an element rather than called as a function: the viewer holds
  // state, and a component with hooks invoked directly is not a component.
  return renderToStaticMarkup(
    React.createElement(SourceEvidenceViewer, {
      entries: entriesFor(nodeId),
      excerpts,
      repository: 'acme/shop',
      commitSha: CHECKOUT_COMMIT,
      selectedEvidenceId,
    }),
  );
}

describe('moving between references', () => {
  test('says which reference of how many is on screen', () => {
    expect(render('n_form')).toContain('Reference 1 of');
  });

  test('opens the reference it was asked for, not always the first', () => {
    const html = render('n_form', 'ev_form_decl');

    expect(html).toContain('Where this component is defined');
    expect(html).toContain('src/components/checkout/CheckoutForm.tsx');
  });

  test('falls back to the first reference when the one asked for is no longer here', () => {
    const html = render('n_form', 'ev_from_another_element');

    expect(html).toContain('Reference 1 of');
  });

  test('disables the step it cannot take rather than offering a control that does nothing', () => {
    const first = render('n_form');

    expect(first).toMatch(/Previous reference<\/button>/);
    expect(first).toContain('disabled');
  });

  test('names what kind of reference this is, because a code window cannot say', () => {
    expect(render('n_submit')).toContain('Where this element is written');
  });

  test('says why these lines matter beside them', () => {
    expect(render('n_form', 'ev_form_decl')).toContain('Changing it changes every page that uses it');
  });

  test('renders nothing at all for an element with no references', () => {
    expect(
      renderToStaticMarkup(
        React.createElement(SourceEvidenceViewer, { entries: [], excerpts }),
      ),
    ).toBe('');
  });
});

describe('the window itself', () => {
  test('numbers lines from where the window opens, not from the cited range', () => {
    const html = render('n_form', 'ev_form_decl');

    // The excerpt starts two lines above the range so a reader has context.
    expect(html).toContain('start="12"');
    expect(html).toContain('>12<');
  });

  test('pins the link to the analysed commit', () => {
    expect(render('n_form')).toContain(CHECKOUT_COMMIT);
  });

  test('says an excerpt was withheld rather than drawing a blank file', () => {
    const html = render('n_form', 'ev_style');

    expect(html).toContain('withheld');
    expect(html).toContain('will not put on a screen');
  });

  test('explains a limitation code in words and keeps the code', () => {
    const html = render('n_banner', 'ev_banner');

    expect(html).toContain('EXCERPT_TRUNCATED');
    expect(html).toContain('longer than the window shown');
  });

  test('offers no copy control where there is nothing to copy', () => {
    const withheld = render('n_form', 'ev_style');

    expect(withheld).not.toContain('Copy these lines');
    expect(withheld).toContain('Copy path');
  });
});

describe('source a repository is allowed to contain', () => {
  test('renders markup in an excerpt as text, never as markup', () => {
    const html = render('n_banner', 'ev_banner');

    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
  });

  test('renders a hostile path as text and never as a link target', () => {
    const hostile: PageSourceExcerpt = {
      evidenceId: 'ev_form_call',
      path: '../../etc/passwd" onmouseover="alert(1)',
      startLine: 1,
      endLine: 1,
      excerptStartLine: 1,
      text: 'root:x:0:0',
      limitationCodes: [],
    };

    const html = renderToStaticMarkup(
      React.createElement(SourceEvidenceViewer, {
        entries: entriesFor('n_form'),
        excerpts: [hostile],
        repository: 'acme/shop',
        commitSha: CHECKOUT_COMMIT,
      }),
    );

    expect(html).not.toContain('onmouseover="alert(1)"');
    expect(html).toContain('&quot;');
  });

  test('draws a very long line without letting it out of its container', () => {
    const long: PageSourceExcerpt = {
      evidenceId: 'ev_form_call',
      path: 'src/bundle.min.js',
      startLine: 1,
      endLine: 1,
      excerptStartLine: 1,
      text: 'a'.repeat(10000),
      limitationCodes: ['EXCERPT_TRUNCATED'],
    };

    const html = renderToStaticMarkup(
      React.createElement(SourceEvidenceViewer, {
        entries: entriesFor('n_form'),
        excerpts: [long],
      }),
    );

    // The class carries the wrapping rule; what matters here is that a single
    // enormous line is still one line inside the code element.
    expect(html).toContain('pc-source__code');
    expect(html.match(/<li class="pc-source__line/g)?.length).toBe(1);
  });
});

describe('a reader who may not see source', () => {
  test('is told the location is not shown rather than shown a file at the root', () => {
    const html = renderToStaticMarkup(
      React.createElement(SourceEvidenceViewer, {
        entries: [
          {
            ref: {
              id: 'ev_redacted',
              origin: 'REPOSITORY' as const,
              label: 'A reference without a location',
            },
            role: 'ELEMENT' as const,
            relevance: 'The lines that produced this element.',
          },
        ],
        excerpts: [],
      }),
    );

    expect(html).toContain('not shown here');
    expect(html).toContain('not about whether code exists');
  });
});
