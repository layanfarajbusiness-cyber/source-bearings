/**
 * Acceptance 3 and 4: the renderer draws data, and only data.
 *
 * This is the product's central safety promise, so it is tested from both
 * ends. Behaviourally: a model whose every string is markup produces visible
 * text and no element. Structurally: no file in the renderer contains a way to
 * turn a string into markup, or a model field into a component — because a
 * behavioural test only covers the strings someone thought to write down,
 * while the structural one covers the shape of the code that draws them.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import {
  PageReplica,
  SAFE_STYLE_PROPERTIES,
  refusedStyleTokens,
  safeStyle,
} from '../../../apps/web/src/features/builder-only/page-view';
import { HOSTILE_IMAGE, HOSTILE_SCRIPT, hostileTextModel, projectsRouteModel } from './fixtures';
import { visibleText } from './markup';

const RENDERER_DIR = join(
  __dirname,
  '..',
  '..',
  '..',
  'apps/web/src/features/builder-only/page-view',
);

function rendererSources(): Array<{ file: string; text: string }> {
  return readdirSync(RENDERER_DIR)
    .filter((entry) => /\.tsx?$/.test(entry))
    .map((entry) => ({ file: entry, text: readFileSync(join(RENDERER_DIR, entry), 'utf8') }));
}

describe('repository strings are text', () => {
  const html = renderToStaticMarkup(PageReplica({ model: hostileTextModel(), mode: 'PAGE' }));
  const xray = renderToStaticMarkup(
    PageReplica({ model: hostileTextModel(), mode: 'XRAY', overlay: 'UNRESOLVED' }),
  );

  test('markup-looking text produces no element', () => {
    for (const markup of [html, xray]) {
      // Escaped text legitimately contains the characters `onerror` and
      // `src=x`; what must not exist is a tag or an attribute built from them.
      expect(markup).not.toMatch(/<\s*(script|img|iframe|object|embed|svg|style)\b/i);
      expect(markup).not.toMatch(/\son[a-z]+=["']/i);
      expect(markup.toLowerCase()).not.toContain('javascript:');
    }
  });

  test('markup-looking text is visible to the reader as the text it is', () => {
    const text = visibleText(html);
    expect(text).toContain(HOSTILE_SCRIPT);
    expect(text).toContain(HOSTILE_IMAGE);
  });

  test('an off-origin asset path is never turned into a request', () => {
    expect(html).not.toContain('src="');
    expect(html).not.toContain('href="');
    expect(html).not.toContain('evil.example.com/pixel.png"');
  });

  test('the escaped form is what reaches the markup', () => {
    expect(html).toContain('&lt;script&gt;');
  });
});

describe('styles are an allowlist, never a string', () => {
  test('applies an allowlisted property with a plain value', () => {
    expect(safeStyle([{ property: 'color', value: '#0a7', source: 'INLINE', derivation: 'PROVEN' }])).toEqual({
      color: '#0a7',
    });
  });

  test('refuses a property that can load a resource or escape the replica', () => {
    for (const property of ['background-image', 'position', 'z-index', 'transform', 'animation', '--brand']) {
      expect(
        safeStyle([{ property, value: 'anything', source: 'INLINE', derivation: 'PROVEN' }]),
      ).toEqual({});
    }
  });

  test('refuses a value that tries to close the declaration or fetch something', () => {
    for (const value of [
      'red; position: fixed',
      'url(https://evil.example.com/pixel.png)',
      'expression(alert(1))',
      '#fff /* } body { */',
      'a'.repeat(200),
    ]) {
      expect(safeStyle([{ property: 'color', value, source: 'INLINE', derivation: 'PROVEN' }])).toEqual({});
    }
  });

  test('reports what it refused rather than dropping it silently', () => {
    const refused = refusedStyleTokens(hostileTextModel().roots[0]!.children[6]!.styles);
    expect(refused.length).toBeGreaterThan(0);
    expect(refused.every((token) => typeof token.reason === 'string' && token.reason.length > 0)).toBe(true);
  });

  test('the allowlist holds no shorthand that can carry a url', () => {
    for (const property of SAFE_STYLE_PROPERTIES) {
      expect(['background', 'border', 'font', 'list-style', 'mask', 'content']).not.toContain(property);
    }
  });

  test('a repository style never reaches the markup as a style string it wrote', () => {
    const html = renderToStaticMarkup(PageReplica({ model: hostileTextModel(), mode: 'PAGE' }));
    expect(html).not.toContain('position:fixed');
    expect(html).not.toContain('background-image');
  });

  test('a proven style still reaches the page', () => {
    const html = renderToStaticMarkup(PageReplica({ model: projectsRouteModel(), mode: 'PAGE' }));
    expect(html).toContain('border-radius:8px');
  });
});

describe('the renderer accepts no executable input', () => {
  test('no file can turn a string into markup', () => {
    const offences = rendererSources()
      .filter(({ text }) =>
        /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function|Function\(/.test(
          text,
        ),
      )
      .map(({ file }) => file);

    expect(offences).toEqual([]);
  });

  test('no file builds an element type out of data', () => {
    const sources = rendererSources();

    // Every component this feature defines, by name.
    const local = new Set<string>(['React.Fragment']);
    for (const { text } of sources) {
      for (const match of text.matchAll(/(?:export\s+)?function\s+([A-Z][A-Za-z0-9]*)\s*\(/g)) {
        local.add(match[1] as string);
      }
      // A context this directory creates is local too; its provider is a
      // fixed name, never one read out of the model.
      for (const match of text.matchAll(/const\s+([A-Z][A-Za-z0-9]*)\s*=\s*React\.createContext\(/g)) {
        local.add(`${match[1] as string}.Provider`);
      }
    }

    const offences: string[] = [];
    for (const { file, text } of sources) {
      if (/createElement\(\s*(?!['"])/.test(text)) offences.push(`${file}: createElement of a value`);

      // Every JSX tag is either an HTML element written out in full, or a
      // component defined in this directory. A tag built from a model field
      // would appear here as a name that is neither.
      // A generic argument (`useState<PageViewMode>`) always follows an
      // identifier; a JSX tag never does.
      for (const match of text.matchAll(/(?:^|[\s(){}>=,])<([A-Z][A-Za-z0-9.]*)[\s/>]/gm)) {
        const tag = match[1] as string;
        if (!local.has(tag)) offences.push(`${file}: <${tag}>`);
      }
    }

    expect(offences).toEqual([]);
  });

  test('no file imports anything outside the app and the frozen contracts', () => {
    const offences: string[] = [];
    for (const { file, text } of rendererSources()) {
      for (const match of text.matchAll(/from\s+'([^']+)'/g)) {
        const specifier = match[1] as string;
        const allowed =
          specifier === 'react' ||
          specifier === '@procli/contracts' ||
          specifier.startsWith('./') ||
          specifier.startsWith('../');
        if (!allowed) offences.push(`${file}: ${specifier}`);
      }
    }
    expect(offences).toEqual([]);
  });

  test('a model doctored with a component and a handler renders identically', () => {
    const clean = projectsRouteModel();
    const doctored = projectsRouteModel() as unknown as Record<string, unknown>;
    const root = (doctored.roots as unknown[])[0] as Record<string, unknown>;
    root.component = () => 'pwned';
    root.render = function render() {
      return 'pwned';
    };
    root.html = '<script>alert(1)</script>';
    root.onClick = () => undefined;
    root.dangerouslySetInnerHTML = { __html: '<script>alert(1)</script>' };

    expect(
      renderToStaticMarkup(PageReplica({ model: doctored as never, mode: 'PAGE' })),
    ).toEqual(renderToStaticMarkup(PageReplica({ model: clean, mode: 'PAGE' })));
  });

  test('a node with no evidence is reported rather than drawn as fact', () => {
    const model = projectsRouteModel();
    const unattributed = {
      ...model,
      roots: [
        {
          ...model.roots[0]!,
          children: [],
          evidence: [],
        },
      ],
    };

    const html = renderToStaticMarkup(PageReplica({ model: unattributed as never, mode: 'PAGE' }));
    expect(html.toLowerCase()).toContain('no evidence');
  });
});
