import * as React from 'react';

import { PAGE_VIEW_MODES, type PageViewMode } from './view-model';
import { XRAY_OVERLAYS, type XrayOverlayId } from './xray';

/**
 * The switch between the two views, and the choice of a single overlay.
 *
 * The overlays are radio buttons rather than checkboxes because the product
 * decision is that exactly one is emphasised at a time. Six layers drawn at
 * once is a diagram nobody reads, and a control that permits it would quietly
 * undo the decision.
 *
 * Neither control changes the model. Both change what is drawn over it.
 */
export interface PageViewModeSwitchProps {
  readonly mode: PageViewMode;
  readonly overlay?: XrayOverlayId;
  readonly onModeChange?: (mode: PageViewMode) => void;
  readonly onOverlayChange?: (overlay: XrayOverlayId) => void;
}

export function PageViewModeSwitch(props: PageViewModeSwitchProps): React.JSX.Element {
  const { mode, overlay, onModeChange, onOverlayChange } = props;

  return (
    <div className="pc-pv-switch">
      <div className="pc-pv-switch__modes" role="group" aria-label="How to draw this route">
        {PAGE_VIEW_MODES.map((option) => (
          <button
            key={option.id}
            type="button"
            className={`pc-pv-switch__mode${mode === option.id ? ' pc-pv-switch__mode--on' : ''}`}
            aria-pressed={mode === option.id}
            title={option.description}
            onClick={() => onModeChange?.(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>

      {mode === 'XRAY' ? (
        <fieldset className="pc-pv-switch__overlays">
          <legend className="pc-pv-switch__legend">Show one layer at a time</legend>
          {XRAY_OVERLAYS.map((option) => (
            <label className="pc-pv-switch__overlay" key={option.id}>
              <input
                type="radio"
                name="pc-pv-overlay"
                value={option.id}
                checked={overlay === option.id}
                onChange={() => onOverlayChange?.(option.id)}
              />
              <span className="pc-pv-switch__overlaylabel">{option.label}</span>
              <span className="pc-pv-switch__overlaynote">{option.description}</span>
            </label>
          ))}
        </fieldset>
      ) : null}
    </div>
  );
}
