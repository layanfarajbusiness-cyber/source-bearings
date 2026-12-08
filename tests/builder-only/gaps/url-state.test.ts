/**
 * The whole view lives in the URL.
 *
 * Two properties, and both matter for the same reason: a link to a finding
 * with a filter applied has to open the same thing for whoever receives it.
 *
 * Parsing is total and closed. A value the catalogue does not recognise is
 * dropped here rather than forwarded — a filter value sent on unchecked
 * reaches a comparison that matches nothing, and the page then shows an empty
 * catalogue for an application full of findings. An honest component
 * rendering a dishonest result because the request was never validated.
 *
 * The request the server sees is rebuilt from the parsed values rather than
 * forwarded from the URL, so a parameter the parser rejected cannot reach the
 * server by a side door.
 */
import { describe, expect, test } from 'vitest';

import {
  gapHref,
  parseGapQuery,
  toApiSearch,
  toggleGapValue,
} from '../../../apps/web/src/features/builder-only/gaps/query';

describe('reading the URL', () => {
  test('an empty URL is the default view', () => {
    const query = parseGapQuery({});

    expect(query.section).toBe('BROKEN');
    expect(query.sort).toBe('PRIORITY');
    expect(query.offset).toBe(0);
    expect(query.classifications).toEqual([]);
    expect(query.annotated).toBeUndefined();
  });

  test('a value the contract does not define is dropped', () => {
    const query = parseGapQuery({
      classification: ['CONFIRMED_DEFECT', 'NOT_A_THING'],
      category: 'ALSO_NOT_A_THING',
      lifecycle: 'NEW',
      sort: 'NONSENSE',
      section: 'NOWHERE',
    });

    expect(query.classifications).toEqual(['CONFIRMED_DEFECT']);
    expect(query.categories).toEqual([]);
    expect(query.lifecycles).toEqual(['NEW']);
    expect(query.sort).toBe('PRIORITY');
    expect(query.section).toBe('BROKEN');
  });

  test('a negative or nonsensical page is the first page', () => {
    expect(parseGapQuery({ offset: '-4' }).offset).toBe(0);
    expect(parseGapQuery({ offset: 'abc' }).offset).toBe(0);
  });

  test('a limit beyond the maximum is clamped rather than refused', () => {
    // A caller asking for too much should get a lot rather than nothing.
    expect(parseGapQuery({ limit: '9999' }).limit).toBe(100);
  });

  test('the annotated filter has three states, not two', () => {
    // Absent means "do not filter"; `1` and `0` are two halves of a real
    // question. Collapsing the first into the second makes "show everything"
    // and "show what nobody has looked at" the same request.
    expect(parseGapQuery({}).annotated).toBeUndefined();
    expect(parseGapQuery({ annotated: '1' }).annotated).toBe(true);
    expect(parseGapQuery({ annotated: '0' }).annotated).toBe(false);
  });
});

describe('the request the server sees', () => {
  test('is built from the parsed values rather than forwarded', () => {
    const query = parseGapQuery({
      classification: ['CONFIRMED_DEFECT', 'NOT_A_THING'],
      q: '  checkout  ',
    });

    const search = toApiSearch(query);

    expect(search).toContain('classification=CONFIRMED_DEFECT');
    expect(search).not.toContain('NOT_A_THING');
    expect(search).toContain('q=checkout');
  });

  test('omits every parameter that is at its default', () => {
    expect(toApiSearch(parseGapQuery({}))).toBe('');
  });

  test('is stable for one view', () => {
    const first = toApiSearch(parseGapQuery({ classification: ['CONFIRMED_DEFECT'], q: 'a' }));
    const second = toApiSearch(parseGapQuery({ q: 'a', classification: ['CONFIRMED_DEFECT'] }));

    expect(first).toBe(second);
  });
});

describe('building links', () => {
  const base = '/understand/workspace/prj_1/gaps';

  test('changing one parameter keeps the rest', () => {
    const href = gapHref(base, { q: 'checkout', section: 'DUPLICATION' }, { finding: 'abc' });

    expect(href).toContain('q=checkout');
    expect(href).toContain('section=DUPLICATION');
    expect(href).toContain('finding=abc');
  });

  test('changing a parameter to undefined removes it', () => {
    const href = gapHref(base, { q: 'checkout', finding: 'abc' }, { finding: undefined });

    expect(href).toContain('q=checkout');
    expect(href).not.toContain('finding');
  });

  test('toggling a value adds it and then removes it', () => {
    const added = toggleGapValue(base, {}, 'classification', 'CONFIRMED_DEFECT');
    expect(added).toContain('classification=CONFIRMED_DEFECT');

    const removed = toggleGapValue(
      base,
      { classification: 'CONFIRMED_DEFECT' },
      'classification',
      'CONFIRMED_DEFECT',
    );
    expect(removed).not.toContain('classification');
  });

  test('toggling a second value keeps the first', () => {
    const href = toggleGapValue(
      base,
      { classification: 'CONFIRMED_DEFECT' },
      'classification',
      'PROBABLE_CONCERN',
    );

    expect(href).toContain('classification=CONFIRMED_DEFECT');
    expect(href).toContain('classification=PROBABLE_CONCERN');
  });

  test('toggling a filter returns to the first page', () => {
    // The second page of one filter is rarely the page a reader wants of
    // another.
    const href = toggleGapValue(
      base,
      { offset: '50', classification: 'CONFIRMED_DEFECT' },
      'classification',
      'PROBABLE_CONCERN',
    );

    expect(href).not.toContain('offset');
  });

  test('a link with no parameters is the bare path', () => {
    expect(gapHref(base, {}, {})).toBe(base);
  });

  test('a link round-trips through the parser unchanged', () => {
    const parameters = { classification: ['CONFIRMED_DEFECT'], section: 'DUPLICATION', q: 'x' };
    const href = gapHref(base, parameters, {});
    const search = new URLSearchParams(href.split('?')[1] ?? '');

    const reparsed = parseGapQuery({
      classification: search.getAll('classification'),
      section: search.get('section') ?? undefined,
      q: search.get('q') ?? undefined,
    });

    expect(reparsed.classifications).toEqual(['CONFIRMED_DEFECT']);
    expect(reparsed.section).toBe('DUPLICATION');
    expect(reparsed.searchText).toBe('x');
  });
});

describe('a page size is never zero', () => {
  test('`limit=0` is read as one, which is what the server does', () => {
    // The two sides disagreeing about the floor drew a "Next" link at offset
    // zero that never advanced: the page asked for nothing and the server sent
    // one, so every page looked like the first.
    expect(parseGapQuery({ limit: '0' }).limit).toBe(1);
  });

  test('a negative page size falls back rather than inverting the window', () => {
    expect(parseGapQuery({ limit: '-5' }).limit).toBeGreaterThan(0);
  });
});
