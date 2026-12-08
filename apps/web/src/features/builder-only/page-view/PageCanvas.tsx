import * as React from 'react';

/**
 * The frame the replica is drawn inside.
 *
 * Two jobs, and the second is a safety property rather than a visual one.
 *
 * It separates the reconstructed application from Source Bearings. A replica that bled
 * into the surrounding interface would not merely look wrong — a page drawn
 * from a customer repository that can paint Source Bearings's own chrome is a phishing
 * surface. The canvas is a bounded box with its own neutral background, and
 * `isolation: isolate` plus `contain` keep stacking and layout effects inside
 * it. The extractor already refuses `position: fixed` and the renderer's
 * allowlist refuses it again; this is the third fence.
 *
 * It gives the replica a width and a scale without pretending either is a
 * fact. The width is a viewing choice, the scale is a viewing choice, and the
 * element that carries them is Source Bearings's, outside the replica's own box, so
 * nothing about the zoom reaches the reconstructed styling.
 *
 * Scrolling is one axis in one place. A replica nested in its own scroller
 * inside the page's scroller is the arrangement where a reader loses the
 * bottom of a tall page and cannot tell why.
 */
export interface PageCanvasProps {
  readonly width: number;
  readonly zoom: number;
  /** Named so the frame announces what it holds, not just that it is a region. */
  readonly label: string;
  readonly children: React.ReactNode;
  readonly frameRef?: React.Ref<HTMLDivElement>;
}

export function PageCanvas(props: PageCanvasProps): React.JSX.Element {
  const { width, zoom, label, children } = props;

  return (
    <div className="pc-pv-canvas" ref={props.frameRef} data-zoom={zoom} data-width={width}>
      <div
        className="pc-pv-canvas__scroll"
        tabIndex={0}
        role="region"
        aria-label={label}
        // Scrolling a tall replica with the keyboard requires the scroller be
        // focusable, which is a real control and not decoration.
      >
        <div
          className="pc-pv-canvas__scale"
          style={{
            width: `${width}px`,
            transform: zoom === 1 ? undefined : `scale(${zoom})`,
            transformOrigin: 'top left',
            // Reserve the post-scale footprint so the scroller sizes to what
            // the reader can see rather than to the unscaled layout.
            marginRight: zoom === 1 ? undefined : `${Math.round(width * (zoom - 1))}px`,
          }}
        >
          <div className="pc-pv-canvas__page">{children}</div>
        </div>
      </div>
    </div>
  );
}
