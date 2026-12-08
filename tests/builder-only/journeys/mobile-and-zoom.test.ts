/**
 * The Journeys destination on a phone, and at 200%.
 *
 * Neither can be rendered here — there is no browser in this suite, and a
 * screenshot diff would prove the layout is the same rather than that it is
 * usable. What can be proven is the contract the layout rests on, and it is
 * the contract that actually breaks: a step card with a fixed width puts a
 * horizontal scrollbar on the whole page at 320 pixels, a left-to-right
 * storyboard runs off the side of a phone, a `nowrap` on a route pattern
 * pushes the viewport wider than the screen, and a container with a fixed
 * height and hidden overflow eats its own text the moment somebody doubles
 * the font size.
 *
 * So this file reads the stylesheet, keeps track of which media query each
 * rule sits under, and holds the journey surface to rules that survive both.
 * It also checks the markup for the two things a phone cannot recover from:
 * a viewport that forbids zooming, and a picture whose text alternative is
 * hidden on small screens — which would take the whole path away from exactly
 * the reader with the least room for it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { buildBuilderOnlyExperience } from '@procli/domain/application-knowledge';
import { buildJourneyIndex, discoverJourneys } from '@procli/analysis/builder-only/journeys';

const apiGet = vi.fn();

vi.mock('../../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: vi.fn(),
  fixturesEnabled: () => false,
}));

const { JourneysScreen } = await import(
  '../../../apps/web/src/features/builder-only/journeys/JourneysScreen'
);

import { buildCorpus } from './corpus';

const WEB = join(__dirname, '..', '..', '..', 'apps', 'web', 'src');
// Both sheets that draw the journeys surface: the original rules and the
// workspace restyle layered on top of them. A restyle that reintroduced a
// fixed width or a `nowrap` would otherwise slip past every rule below.
const STYLES = [
  readFileSync(join(WEB, 'styles', 'builder-only.css'), 'utf8'),
  readFileSync(join(WEB, 'styles', 'builder-only-journeys.css'), 'utf8'),
].join('\n');
const LAYOUT = readFileSync(join(WEB, 'app', 'layout.tsx'), 'utf8');

const CORPUS = buildCorpus();
const MODEL = buildBuilderOnlyExperience(CORPUS.bundle, { pages: CORPUS.pages });
const JOURNEY = discoverJourneys(buildJourneyIndex(MODEL)).journeys.find(
  (journey) => journey.stepCount > 2,
)!;

/** The narrowest screen the product is held to. */
const PHONE_WIDTH = 320;

beforeEach(() => {
  apiGet.mockReset();
});

async function render(query: Record<string, string | undefined> = {}): Promise<string> {
  apiGet.mockImplementation(async (path: string) => {
    if (String(path).includes('/builder-only/experience')) return { status: 'OK', data: MODEL };
    if (/\/page-(model|reconstruction)\//.test(String(path))) {
      return { status: 'UNAVAILABLE', code: 'RESOURCE_NOT_FOUND', message: 'No page.' };
    }
    return {
      status: 'OK',
      data: {
        context: {
          projectId: 'p1',
          modelState: 'CURRENT',
          modelStateExplanation: '',
          extractionCompleteness: 1,
          unresolvedCount: 0,
          roleProjection: 'BUILDER',
        },
      },
    };
  });

  return renderToStaticMarkup(await JourneysScreen({ projectId: 'p1', query }));
}

/* ------------------------------------------------------------ a tiny parser */

interface Rule {
  readonly selector: string;
  readonly body: string;
  /** The media query this rule sits under, or undefined at the top level. */
  readonly media?: string;
}

/**
 * Every rule in the sheet, with the media query it sits under.
 *
 * Deliberately small: it handles one level of `@media` nesting, which is all
 * this stylesheet uses, and treats anything it does not understand as a
 * top-level rule rather than dropping it. A parser that silently skipped
 * blocks would turn every assertion below into a test of nothing.
 */
function rules(css: string): Rule[] {
  const out: Rule[] = [];
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');

  let index = 0;
  let media: string | undefined;
  let depthAtMediaOpen = 0;
  let depth = 0;
  let buffer = '';

  while (index < withoutComments.length) {
    const character = withoutComments[index]!;

    if (character === '{') {
      const header = buffer.trim();
      buffer = '';

      if (header.startsWith('@media')) {
        media = header;
        depthAtMediaOpen = depth;
        depth += 1;
        index += 1;
        continue;
      }

      // A declaration block: read to its matching close.
      let body = '';
      let inner = 1;
      index += 1;
      while (index < withoutComments.length && inner > 0) {
        const next = withoutComments[index]!;
        if (next === '{') inner += 1;
        if (next === '}') inner -= 1;
        if (inner > 0) body += next;
        index += 1;
      }
      out.push({ selector: header, body, media });
      continue;
    }

    if (character === '}') {
      depth -= 1;
      if (media !== undefined && depth === depthAtMediaOpen) media = undefined;
      buffer = '';
      index += 1;
      continue;
    }

    buffer += character;
    index += 1;
  }

  return out;
}

const RULES = rules(STYLES);

/** Rules whose selector touches the journeys surface. */
const JOURNEY_RULES = RULES.filter((rule) =>
  /pc-(journey|storyboard|step-inspector|path-explorer|saved-view)/.test(rule.selector),
);

function declaration(body: string, property: string): string | undefined {
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i').exec(body);
  return match?.[1]?.trim();
}

/** Media queries that only apply above a phone, so their rules do not count. */
function appliesOnAPhone(rule: Rule): boolean {
  if (!rule.media) return true;
  const min = /min-width:\s*(\d+)px/.exec(rule.media);
  if (min && Number(min[1]) > PHONE_WIDTH) return false;
  return !/prefers-reduced-motion|print/.test(rule.media);
}

describe('the parser this file rests on', () => {
  test('found the journeys surface, rather than nothing', () => {
    expect(JOURNEY_RULES.length).toBeGreaterThan(40);
    expect(JOURNEY_RULES.some((rule) => rule.media !== undefined)).toBe(true);
  });
});

describe('at 320 pixels', () => {
  test('nothing on the journeys surface is wider than the screen', () => {
    const offenders = JOURNEY_RULES.filter(appliesOnAPhone).flatMap((rule) => {
      const found: string[] = [];
      for (const property of ['min-width', 'width']) {
        const value = declaration(rule.body, property);
        const pixels = value ? /^(\d+)px$/.exec(value) : null;
        if (pixels && Number(pixels[1]) > PHONE_WIDTH) {
          found.push(`${rule.selector} { ${property}: ${value} }`);
        }
      }
      return found;
    });

    expect(offenders).toEqual([]);
  });

  test('the left-to-right storyboard becomes a column', () => {
    const collapse = RULES.find(
      (rule) =>
        rule.media !== undefined &&
        /max-width/.test(rule.media) &&
        rule.selector.includes("pc-storyboard[data-orientation='HORIZONTAL']"),
    );

    expect(collapse, 'a horizontal board with no phone rule runs off the side').toBeDefined();
    expect(declaration(collapse!.body, 'flex-direction')).toBe('column');
  });

  test('long identifiers wrap rather than pushing the page sideways', () => {
    // Route patterns, subject ids and evidence paths are unbroken strings.
    // Each of these places renders one, and each has to be able to break it.
    for (const selector of [
      'pc-step-inspector__ids',
      'pc-step-inspector__evidence-path',
      'pc-storyboard__preview-frame',
      'pc-journey-limitations__code',
    ]) {
      // Any rule reaching that class will do — some sheets break the string
      // on the box, others on everything inside it.
      const breaking = JOURNEY_RULES.filter(
        (entry) =>
          entry.selector.includes(selector) &&
          declaration(entry.body, 'overflow-wrap') === 'anywhere',
      );

      expect(breaking.length, `${selector} never allows a long string to break`).toBeGreaterThan(
        0,
      );
    }
  });

  test('no journey text is told never to wrap', () => {
    const offenders = JOURNEY_RULES.filter(appliesOnAPhone)
      .filter((rule) => declaration(rule.body, 'white-space') === 'nowrap')
      .map((rule) => rule.selector);

    expect(offenders).toEqual([]);
  });

  test('the forms stack instead of sitting in one row', () => {
    for (const selector of ['.pc-path-explorer', '.pc-saved-view__form']) {
      const rule = JOURNEY_RULES.find((entry) => entry.selector.trim() === selector);

      expect(rule, `${selector} has no layout rule`).toBeDefined();
      expect(declaration(rule!.body, 'flex-wrap')).toBe('wrap');
    }
  });
});

describe('at 200%', () => {
  test('no text-bearing journey container has a fixed height it can overflow', () => {
    // The preview frame is exempt and is the only exemption: it is a
    // decoration, hidden from assistive technology, and the card's own text
    // sits outside it.
    const exempt = /preview/;

    const offenders = JOURNEY_RULES.filter(appliesOnAPhone)
      .filter((rule) => !exempt.test(rule.selector))
      .filter((rule) => {
        const height = declaration(rule.body, 'height');
        const overflow = declaration(rule.body, 'overflow');
        return Boolean(height && /^\d+px$/.test(height) && overflow === 'hidden');
      })
      .map((rule) => rule.selector);

    expect(offenders).toEqual([]);
  });

  test('the step inspector stacks its question above its answer', () => {
    const section = JOURNEY_RULES.find(
      (rule) => rule.selector.trim() === '.pc-step-inspector__section',
    );

    expect(section).toBeDefined();
    // Anything that puts the term and the definition side by side runs out of
    // room first, and it runs out on the reader who has the least.
    expect(declaration(section!.body, 'display')).not.toBe('grid');
    expect(declaration(section!.body, 'float')).toBeUndefined();
  });

  test('the page never forbids zooming', () => {
    expect(LAYOUT).not.toMatch(/maximum-scale/);
    expect(LAYOUT).not.toMatch(/user-scalable\s*[:=]\s*(no|0)/);
  });
});

describe('what a phone must not lose', () => {
  test('the whole path in words is in the markup, not behind a media query', async () => {
    const html = await render({ journey: JOURNEY.id });

    expect(html).toContain('pc-storyboard__text-list');
    for (const step of JOURNEY.steps) {
      expect(html).toContain(`Step ${step.order}`);
    }
  });

  test('nothing hides the text alternative on a small screen', () => {
    const hidden = RULES.filter(
      (rule) =>
        rule.media !== undefined &&
        /max-width/.test(rule.media) &&
        rule.selector.includes('pc-storyboard__text') &&
        declaration(rule.body, 'display') === 'none',
    );

    expect(hidden).toEqual([]);
  });

  test('the step inspector renders the same answers on a phone as anywhere else', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });

    // Nothing in the component varies by width, and this is what keeps it
    // that way: a phone layout that drops a section would drop evidence.
    for (const question of [
      'What screen this is',
      'How the person arrived',
      'What control caused it',
      'What conditions apply',
      'What can happen next',
      'What else could have happened',
      'What is unresolved or broken',
      'What proves this step',
    ]) {
      expect(html).toContain(question);
    }
  });

  test('every control is a link, a button or a field — nothing needs a hover', async () => {
    const html = await render({ journey: JOURNEY.id, step: '2' });

    // A phone has no hover. Anything that only reveals itself on one is gone.
    expect(html).not.toMatch(/onMouseOver|onmouseover/);
    expect(html).not.toMatch(/title="[^"]{40,}"/);
  });
});
