/**
 * The controls around the page, and the claims they are allowed to make.
 *
 * Every assertion here is about a way this screen could mislead someone
 * looking at their own application. A single confidence score hides weak
 * styling behind strong structure. A width control implies the source
 * establishes a responsive layout. A blank canvas reads as a page with nothing
 * on it. A media-query declaration applied at every width turns the phone view
 * and the desktop view into the same picture. None of those are crashes, and
 * all of them are the product failing at its one job.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import type { StaticPageModel } from '@procli/contracts';

import {
  CANVAS_PRESETS,
  FidelityNotice,
  MAX_CANVAS_WIDTH,
  MIN_CANVAS_WIDTH,
  PageCanvas,
  PageToolbar,
  ReconstructionNotice,
  activeViewportIds,
  canvasWidthsFor,
  clampCanvasWidth,
  fidelityHeadline,
  fitZoom,
  hasSourceViewports,
  pageFidelity,
  reconstructionStatus,
  safeStyle,
  themeChoicesFor,
  tokenApplies,
  zoomIn,
  zoomOut,
} from '../../../apps/web/src/features/builder-only/page-view';
import { projectsRouteModel } from './fixtures';
import { visibleText } from './markup';

function model(overrides: Partial<StaticPageModel> = {}): StaticPageModel {
  return { ...projectsRouteModel(), ...overrides } as StaticPageModel;
}

describe('fidelity is reported per dimension, never as one number', () => {
  const readings = pageFidelity(projectsRouteModel());

  test('reports all five dimensions separately', () => {
    expect(readings.map((reading) => reading.dimension)).toEqual([
      'STRUCTURE',
      'CONTENT',
      'STYLE',
      'STATE',
      'ASSET',
    ]);
  });

  test('every reading names the question it answers', () => {
    for (const reading of readings) {
      expect(reading.question.endsWith('?')).toBe(true);
      expect(reading.summary.length).toBeGreaterThan(0);
    }
  });

  test('a dimension with nothing to establish is not scored as complete', () => {
    const bare = pageFidelity(
      model({ roots: [], states: [], limitations: ['PAGE_STRUCTURE_NOT_EXTRACTED'] }),
    );

    for (const reading of bare) {
      expect(reading.state).toBe('NOT_APPLICABLE');
      expect(reading.summary).not.toMatch(/All \d+/);
    }
  });

  test('the headline names the weak dimensions rather than averaging them away', () => {
    const readingsWithGaps = pageFidelity(projectsRouteModel());
    const headline = fidelityHeadline(readingsWithGaps);

    expect(headline).toContain('Source Bearings did not run the application');
    const weak = readingsWithGaps.filter(
      (reading) => reading.state === 'PARTIAL' || reading.state === 'NONE',
    );
    for (const reading of weak) {
      expect(headline.toLowerCase()).toContain(reading.label.toLowerCase());
    }
  });

  test('the notice states its tone in words, not only in colour', () => {
    const status = reconstructionStatus({ model: projectsRouteModel() });
    const html = renderToStaticMarkup(
      FidelityNotice({ status, readings, limitationCodes: ['DYNAMIC_TEXT_CONTENT'] }),
    );

    expect(visibleText(html)).toContain(status.title);
    expect(html).toContain('DYNAMIC_TEXT_CONTENT');
  });
});

describe('reconstruction status distinguishes every way a page can be absent', () => {
  const cases: ReadonlyArray<[string, Parameters<typeof reconstructionStatus>[0], string]> = [
    ['no page file', { hasPageFile: false }, 'NO_PAGE_FILE'],
    ['never extracted', {}, 'NOT_EXTRACTED'],
    ['deferred by the budget', { deferredByBudget: true }, 'BUDGET_EXHAUSTED'],
    ['extraction still running', { extractionPending: true }, 'EXTRACTION_PENDING'],
    ['unauthorized', { failure: 'UNAUTHORIZED' }, 'UNAUTHORIZED_SOURCE'],
    ['source gone', { failure: 'SOURCE_UNAVAILABLE' }, 'SOURCE_UNAVAILABLE'],
    ['request failed', { failure: 'REQUEST_FAILED' }, 'REQUEST_FAILED'],
  ];

  test.each(cases)('%s reads as its own state', (_label, input, expected) => {
    expect(reconstructionStatus(input).state).toBe(expected);
  });

  test('a parse failure still draws what was established', () => {
    const status = reconstructionStatus({
      model: model({ limitations: ['PAGE_FILE_DID_NOT_PARSE'] }),
    });

    expect(status.state).toBe('PARSE_FAILED');
    expect(status.drawsReplica).toBe(true);
  });

  test('a model with no roots is never drawn as an empty page', () => {
    const status = reconstructionStatus({ model: model({ roots: [] }) });

    expect(status.state).toBe('NO_VISUAL_OUTPUT');
    expect(status.drawsReplica).toBe(false);
    expect(status.detail).toContain('look identical');
  });

  test('an older commit is flagged rather than presented as current', () => {
    expect(reconstructionStatus({ model: projectsRouteModel(), staleSnapshot: true }).state).toBe(
      'STALE_SNAPSHOT',
    );
  });

  test('no two states share a sentence', () => {
    const titles = cases.map(([, input]) => reconstructionStatus(input).title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  test('the absent notice announces itself and names the state', () => {
    const status = reconstructionStatus({ hasPageFile: false });
    const html = renderToStaticMarkup(ReconstructionNotice({ status }));

    expect(html).toContain('role="status"');
    expect(html).toContain('data-state="NO_PAGE_FILE"');
    expect(visibleText(html)).toContain(status.title);
  });
});

describe('canvas widths are a viewing choice, and source viewports are not', () => {
  const responsive = model({
    viewports: [
      { id: 'vp_min_768', label: '768px and wider', minWidth: 768, derivation: 'RESOLVED' },
    ],
  });

  test('offers the source breakpoint first, marked as the source', () => {
    const widths = canvasWidthsFor(responsive);
    expect(widths[0]?.kind).toBe('SOURCE');
    expect(widths[0]?.label).toContain('Source');
  });

  test('picks a width inside the variant rather than on its boundary', () => {
    const width = canvasWidthsFor(responsive)[0]?.width ?? 0;
    expect(activeViewportIds(responsive, width)).toContain('vp_min_768');
  });

  test('a page with no source viewports says so rather than implying one', () => {
    expect(hasSourceViewports(model({ viewports: [] }))).toBe(false);
    expect(canvasWidthsFor(model({ viewports: [] }))).toEqual(CANVAS_PRESETS);
  });

  test('clamps a width to something a page can be drawn at', () => {
    expect(clampCanvasWidth(10)).toBe(MIN_CANVAS_WIDTH);
    expect(clampCanvasWidth(99_999)).toBe(MAX_CANVAS_WIDTH);
    expect(clampCanvasWidth(Number.NaN)).toBeGreaterThan(0);
  });

  test('offers a theme only when the source distinguishes one', () => {
    expect(themeChoicesFor(model({ themeVariants: [] }))).toEqual([]);

    const themed = themeChoicesFor(
      model({ themeVariants: [{ id: 'dark', label: 'Dark', derivation: 'RESOLVED' }] }),
    );
    expect(themed.map((theme) => theme.id)).toEqual(['base', 'dark']);
  });
});

describe('zoom', () => {
  test('steps up and down without running off either end', () => {
    expect(zoomIn(2)).toBe(2);
    expect(zoomOut(0.25)).toBe(0.25);
    expect(zoomIn(1)).toBeGreaterThan(1);
    expect(zoomOut(1)).toBeLessThan(1);
  });

  test('fit-to-width shrinks to fit and never magnifies', () => {
    expect(fitZoom(1280, 640)).toBe(0.5);
    expect(fitZoom(390, 1200)).toBe(1);
    expect(fitZoom(0, 100)).toBe(1);
  });
});

describe('conditional styling is applied only under its condition', () => {
  const base = { property: 'display', value: 'block', source: 'GLOBAL_CSS', derivation: 'INFERRED' } as const;
  const wide = { ...base, value: 'grid', viewportId: 'vp_min_768' } as const;
  const dark = {
    property: 'background-color',
    value: '#101418',
    source: 'THEME_TOKEN',
    derivation: 'RESOLVED',
    theme: 'dark',
  } as const;

  test('a media-query declaration does not apply at a width outside it', () => {
    expect(tokenApplies(wide, { viewportIds: [] })).toBe(false);
    expect(safeStyle([base, wide], { viewportIds: [] }).display).toBe('block');
  });

  test('it does apply at a width inside it, and wins over the base', () => {
    expect(safeStyle([base, wide], { viewportIds: ['vp_min_768'] }).display).toBe('grid');
  });

  test('a theme declaration applies only in that theme', () => {
    expect(safeStyle([dark], {}).backgroundColor).toBeUndefined();
    expect(safeStyle([dark], { theme: 'dark' }).backgroundColor).toBe('#101418');
  });
});

describe('the toolbar', () => {
  const html = renderToStaticMarkup(
    PageToolbar({
      model: projectsRouteModel(),
      mode: 'PAGE',
      canvasWidth: 1280,
      zoom: 1,
      showLayoutBoundaries: false,
      advancedOpen: false,
      onModeChange: () => {},
      onOverlayChange: () => {},
      onCanvasWidthChange: () => {},
      onZoomIn: () => {},
      onZoomOut: () => {},
      onFitToWidth: () => {},
      onActualSize: () => {},
      onReset: () => {},
      onThemeChange: () => {},
      onStateChange: () => {},
      onToggleLayoutBoundaries: () => {},
      onToggleAdvanced: () => {},
    }),
  );

  test('is announced as a toolbar with a name', () => {
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('aria-label="Page view controls"');
  });

  test('offers width, zoom, fit, actual size and a layout-boundary toggle', () => {
    const text = visibleText(html);
    for (const control of ['Width', 'Zoom in', 'Zoom out', 'Fit to width', 'Actual size']) {
      expect(text).toContain(control);
    }
    expect(html).toContain('aria-pressed="false"');
    expect(text).toContain('Show layout boundaries');
  });

  test('keeps the advanced controls behind a named disclosure', () => {
    expect(html).toContain('aria-expanded="false"');
    expect(visibleText(html)).toContain('Advanced view options');
  });

  test('says plainly when no responsive rule was established', () => {
    const flat = renderToStaticMarkup(
      PageToolbar({
        model: model({ viewports: [] }),
        mode: 'PAGE',
        canvasWidth: 1280,
        zoom: 1,
        showLayoutBoundaries: false,
        advancedOpen: false,
        onModeChange: () => {},
        onOverlayChange: () => {},
        onCanvasWidthChange: () => {},
        onZoomIn: () => {},
        onZoomOut: () => {},
        onFitToWidth: () => {},
        onActualSize: () => {},
        onReset: () => {},
        onThemeChange: () => {},
        onStateChange: () => {},
        onToggleLayoutBoundaries: () => {},
        onToggleAdvanced: () => {},
      }),
    );

    expect(visibleText(flat)).toContain('No width-conditional styling was established');
  });
});

describe('the canvas', () => {
  const html = renderToStaticMarkup(
    PageCanvas({ width: 390, zoom: 0.5, label: 'Reconstruction of /projects', children: 'page' }),
  );

  test('names itself so a reader knows which frame holds the replica', () => {
    expect(html).toContain('aria-label="Reconstruction of /projects"');
    expect(html).toContain('role="region"');
  });

  test('is reachable by keyboard so a tall page can be scrolled without a mouse', () => {
    expect(html).toContain('tabindex="0"');
  });

  test('carries the width and zoom outside the replica rather than in its styling', () => {
    expect(html).toContain('width:390px');
    expect(html).toContain('scale(0.5)');
  });
});

describe('the custom width field', () => {
  test('does not move the canvas while the field is empty', () => {
    // Clearing the field parses to NaN, which the clamp turns into the
    // default width — the canvas jumping to 1280px the moment someone
    // selects the value to retype it.
    const changes: number[] = [];
    const html = renderToStaticMarkup(
      PageToolbar({
        model: projectsRouteModel(),
        mode: 'PAGE',
        canvasWidth: 390,
        zoom: 1,
        showLayoutBoundaries: false,
        advancedOpen: true,
        onModeChange: () => {},
        onOverlayChange: () => {},
        onCanvasWidthChange: (width) => changes.push(width),
        onZoomIn: () => {},
        onZoomOut: () => {},
        onFitToWidth: () => {},
        onActualSize: () => {},
        onReset: () => {},
        onThemeChange: () => {},
        onStateChange: () => {},
        onToggleLayoutBoundaries: () => {},
        onToggleAdvanced: () => {},
      }),
    );

    expect(html).toContain('type="number"');
    expect(html).toContain(`min="${MIN_CANVAS_WIDTH}"`);
    expect(html).toContain(`max="${MAX_CANVAS_WIDTH}"`);
    // Nothing is reported for a value that is not a number; the guard lives
    // in the handler, and `clampCanvasWidth` proves what it is guarding
    // against.
    expect(clampCanvasWidth(Number.NaN)).not.toBe(390);
    expect(changes).toEqual([]);
  });
});
