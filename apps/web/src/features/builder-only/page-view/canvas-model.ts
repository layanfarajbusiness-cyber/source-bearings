import type { StaticPageModel, StaticThemeVariant, StaticViewportVariant } from '@procli/contracts';

/**
 * How wide the canvas is, how far it is zoomed, and what that is allowed to
 * claim.
 *
 * The temptation is to treat the width control as a responsive preview. It is
 * not one, and pretending otherwise is the most plausible lie this screen can
 * tell: a reader drags the canvas to phone width, the layout does not change,
 * and they conclude the application does not adapt. Sometimes that is true.
 * Sometimes nothing here ever looked.
 *
 * So the widths are two different things kept apart. A *canvas width* is a
 * viewing choice — how much room the replica is given on this screen — and it
 * claims nothing. A *source viewport* is a width the repository's own styling
 * conditions on, and selecting one applies real declarations. The interface
 * offers both and says which is which; a page with no source viewports says
 * so rather than letting the canvas width imply an answer.
 */
export interface CanvasWidth {
  readonly id: string;
  readonly label: string;
  readonly width: number;
  /** A device class Source Bearings offers, not something the repository said. */
  readonly kind: 'PRESET' | 'SOURCE' | 'CUSTOM' | 'FIT';
}

/** The narrowest and widest the canvas may be driven, in CSS pixels. */
export const MIN_CANVAS_WIDTH = 240;
export const MAX_CANVAS_WIDTH = 2560;

export const CANVAS_PRESETS: readonly CanvasWidth[] = [
  { id: 'mobile', label: 'Mobile — 390px', width: 390, kind: 'PRESET' },
  { id: 'tablet', label: 'Tablet — 834px', width: 834, kind: 'PRESET' },
  { id: 'desktop', label: 'Desktop — 1280px', width: 1280, kind: 'PRESET' },
];

export function clampCanvasWidth(width: number): number {
  if (!Number.isFinite(width)) return CANVAS_PRESETS[2]?.width ?? 1280;
  return Math.min(MAX_CANVAS_WIDTH, Math.max(MIN_CANVAS_WIDTH, Math.round(width)));
}

/**
 * The widths this page can be viewed at, with the source's own first.
 *
 * A breakpoint the repository declares is offered as a width just above it, so
 * choosing it actually enters the variant rather than sitting on its boundary.
 * Presets follow, and they are labelled as Source Bearings's choices because they are.
 */
export function canvasWidthsFor(model: StaticPageModel): readonly CanvasWidth[] {
  const fromSource = (model.viewports ?? [])
    .filter((variant) => variant.minWidth !== undefined || variant.maxWidth !== undefined)
    .map((variant) => ({
      id: variant.id,
      label: `Source: ${variant.label}`,
      width: clampCanvasWidth(
        variant.minWidth !== undefined ? variant.minWidth + 40 : (variant.maxWidth as number) - 40,
      ),
      kind: 'SOURCE' as const,
    }));

  const seen = new Set(fromSource.map((entry) => entry.width));
  return [...fromSource, ...CANVAS_PRESETS.filter((preset) => !seen.has(preset.width))];
}

/**
 * Whether the source says anything at all about how this page adapts.
 *
 * The control that resizes the canvas has to be able to say "and nothing here
 * establishes that the layout changes with it", because a replica that does
 * not move is otherwise indistinguishable from a source that says it should
 * not.
 */
export function hasSourceViewports(model: StaticPageModel): boolean {
  return (model.viewports ?? []).length > 0;
}

/** The viewport variants a given canvas width falls inside. */
export function activeViewportIds(
  model: StaticPageModel,
  canvasWidth: number,
): readonly string[] {
  return (model.viewports ?? [])
    .filter((variant: StaticViewportVariant) => {
      if (variant.minWidth !== undefined && canvasWidth < variant.minWidth) return false;
      if (variant.maxWidth !== undefined && canvasWidth > variant.maxWidth) return false;
      return variant.minWidth !== undefined || variant.maxWidth !== undefined;
    })
    .map((variant) => variant.id);
}

/**
 * The themes this page can be drawn in.
 *
 * `light` is offered only when the source distinguishes it. A theme selector
 * that always offered both would imply the repository has a light theme and a
 * dark one, when a great many have exactly one and a handful of dark overrides.
 */
export function themeChoicesFor(model: StaticPageModel): readonly StaticThemeVariant[] {
  const declared = model.themeVariants ?? [];
  if (declared.length === 0) return [];

  const base: StaticThemeVariant = {
    id: 'base',
    label: 'As written',
    derivation: 'PROVEN',
  };
  return [base, ...declared];
}

/** Zoom steps, coarse enough that a reader can reach a useful one by clicking. */
export const ZOOM_STEPS: readonly number[] = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];

export const DEFAULT_ZOOM = 1;

export function zoomIn(zoom: number): number {
  return ZOOM_STEPS.find((step) => step > zoom + 0.001) ?? (ZOOM_STEPS.at(-1) as number);
}

export function zoomOut(zoom: number): number {
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom - 0.001) ?? (ZOOM_STEPS[0] as number);
}

/**
 * The zoom that makes a canvas of `canvasWidth` fit in `availableWidth`.
 *
 * Never magnifies. Fit-to-width on a canvas narrower than the frame should
 * leave it alone rather than blow it up to fill space, because a replica drawn
 * larger than its own width is a picture of a layout nobody has.
 */
export function fitZoom(canvasWidth: number, availableWidth: number): number {
  if (canvasWidth <= 0 || availableWidth <= 0) return DEFAULT_ZOOM;
  return Math.min(DEFAULT_ZOOM, Math.round((availableWidth / canvasWidth) * 100) / 100);
}

export function zoomLabel(zoom: number): string {
  return `${Math.round(zoom * 100)}%`;
}
