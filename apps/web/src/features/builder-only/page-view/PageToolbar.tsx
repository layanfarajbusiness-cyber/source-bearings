import * as React from 'react';
import type { StaticPageModel } from '@procli/contracts';

import {
  MAX_CANVAS_WIDTH,
  MIN_CANVAS_WIDTH,
  canvasWidthsFor,
  hasSourceViewports,
  themeChoicesFor,
  zoomLabel,
} from './canvas-model';
import { PageViewModeSwitch } from './PageViewModeSwitch';
import type { PageViewMode } from './view-model';
import type { XrayOverlayId } from './xray';

/**
 * The controls above the canvas.
 *
 * Three rules keep this from becoming the thing a reader has to learn before
 * they can look at their own page.
 *
 * What a reader reaches for constantly sits on the surface: the Page / X-ray
 * switch and its overlays first, because they decide what question the canvas
 * answers, then the width, the theme, the state and the zoom. What they reach
 * for occasionally — a custom width, a reset — lives behind one clearly named
 * disclosure.
 *
 * Every control says whether the thing it changes is a fact about the
 * repository or a choice about this screen. The width menu is the sharp case:
 * a source breakpoint applies real declarations, a preset just gives the
 * replica more room, and a page with no breakpoints at all says so instead of
 * letting the resize imply an answer nobody established.
 *
 * Nothing here touches the model, and nothing here holds state. Every view
 * choice, the disclosure included, lives in one place on the surface above —
 * so "the view survives a change of state" is a property of one component
 * rather than an agreement between several.
 */
export interface PageToolbarProps {
  readonly model: StaticPageModel;
  readonly mode: PageViewMode;
  readonly overlay?: XrayOverlayId;
  readonly canvasWidth: number;
  readonly zoom: number;
  readonly theme?: string;
  readonly stateId?: string;
  readonly showLayoutBoundaries: boolean;
  readonly advancedOpen: boolean;
  readonly onModeChange: (mode: PageViewMode) => void;
  readonly onOverlayChange: (overlay: XrayOverlayId) => void;
  readonly onCanvasWidthChange: (width: number) => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFitToWidth: () => void;
  readonly onActualSize: () => void;
  readonly onReset: () => void;
  readonly onThemeChange: (theme: string | undefined) => void;
  readonly onStateChange: (stateId: string | undefined) => void;
  readonly onToggleLayoutBoundaries: () => void;
  readonly onToggleAdvanced: () => void;
}

export function PageToolbar(props: PageToolbarProps): React.JSX.Element {
  const { model, advancedOpen } = props;

  const widths = canvasWidthsFor(model);
  const themes = themeChoicesFor(model);
  const states = model.states ?? [];
  const responsive = hasSourceViewports(model);

  return (
    <div className="pc-pv-toolbar" role="toolbar" aria-label="Page view controls" aria-orientation="horizontal">
      {/* The question a reader is asking — what does this look like, or how
          is it built — comes first, and is never behind a disclosure. */}
      <div className="pc-pv-toolbar__primary">
        <PageViewModeSwitch
          mode={props.mode}
          overlay={props.overlay}
          onModeChange={props.onModeChange}
          onOverlayChange={props.onOverlayChange}
        />
      </div>

      <div className="pc-pv-toolbar__secondary">
        <label className="pc-pv-control">
          <span className="pc-pv-control__label">Width</span>
          <select
            className="pc-pv-control__select"
            value={String(props.canvasWidth)}
            aria-describedby="pc-pv-width-note"
            onChange={(event) => props.onCanvasWidthChange(Number.parseInt(event.target.value, 10))}
          >
            {widths.map((entry) => (
              <option key={entry.id} value={String(entry.width)}>
                {entry.label}
              </option>
            ))}
            {widths.every((entry) => entry.width !== props.canvasWidth) ? (
              <option value={String(props.canvasWidth)}>{`Custom — ${props.canvasWidth}px`}</option>
            ) : null}
          </select>
        </label>

        {themes.length > 0 ? (
          <label className="pc-pv-control">
            <span className="pc-pv-control__label">Theme</span>
            <select
              className="pc-pv-control__select"
              value={props.theme ?? 'base'}
              onChange={(event) =>
                props.onThemeChange(event.target.value === 'base' ? undefined : event.target.value)
              }
            >
              {themes.map((theme) => (
                <option key={theme.id} value={theme.id}>
                  {theme.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        {states.length > 0 ? (
          <label className="pc-pv-control">
            <span className="pc-pv-control__label">State</span>
            <select
              className="pc-pv-control__select"
              value={props.stateId ?? ''}
              onChange={(event) => props.onStateChange(event.target.value || undefined)}
            >
              {states.map((state) => (
                <option key={state.id} value={state.id}>
                  {state.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="pc-pv-zoom" role="group" aria-label="Zoom">
          <button type="button" className="pc-pv-zoom__button" onClick={props.onZoomOut}>
            Zoom out
          </button>
          <span className="pc-pv-zoom__value" aria-live="polite">
            {zoomLabel(props.zoom)}
          </span>
          <button type="button" className="pc-pv-zoom__button" onClick={props.onZoomIn}>
            Zoom in
          </button>
          <button type="button" className="pc-pv-zoom__button" onClick={props.onFitToWidth}>
            Fit to width
          </button>
          <button type="button" className="pc-pv-zoom__button" onClick={props.onActualSize}>
            Actual size
          </button>
        </div>

        <button
          type="button"
          className="pc-pv-toolbar__toggle"
          aria-pressed={props.showLayoutBoundaries}
          onClick={props.onToggleLayoutBoundaries}
        >
          {props.showLayoutBoundaries ? 'Hide layout boundaries' : 'Show layout boundaries'}
        </button>

        <div className="pc-pv-toolbar__advanced">
          <button
            type="button"
            className="pc-pv-toolbar__toggle"
            aria-expanded={advancedOpen}
            aria-controls="pc-pv-advanced"
            onClick={props.onToggleAdvanced}
          >
            {advancedOpen ? 'Hide advanced view options' : 'Advanced view options'}
          </button>

          <div className="pc-pv-toolbar__advancedbody" id="pc-pv-advanced" hidden={!advancedOpen}>
            {advancedOpen ? (
              <>
                <label className="pc-pv-control">
                  <span className="pc-pv-control__label">Custom width</span>
                  <input
                    className="pc-pv-control__number"
                    type="number"
                    min={MIN_CANVAS_WIDTH}
                    max={MAX_CANVAS_WIDTH}
                    step={10}
                    value={props.canvasWidth}
                    onChange={(event) => {
                      // A half-typed or cleared field parses to NaN, which the
                      // clamp would turn into the default width — the canvas
                      // jumping to 1280px the moment someone selects the value
                      // to retype it. Nothing changes until there is a number.
                      const parsed = Number.parseInt(event.target.value, 10);
                      if (Number.isFinite(parsed)) props.onCanvasWidthChange(parsed);
                    }}
                  />
                </label>

                <button type="button" className="pc-pv-toolbar__toggle" onClick={props.onReset}>
                  Reset view
                </button>
              </>
            ) : null}
          </div>
        </div>
      </div>

      <p className="pc-pv-control__note" id="pc-pv-width-note">
        {responsive
          ? 'Widths marked “Source” apply rules the repository conditions on that width.'
          : 'No width-conditional styling was established for this page, so changing the width gives the replica more room and nothing more.'}
      </p>
    </div>
  );
}
