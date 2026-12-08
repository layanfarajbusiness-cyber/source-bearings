'use client';

import * as React from 'react';

/**
 * The swim-lane's scrolling frame, opened on the selected step.
 *
 * A flow wider than its column scrolls, and a scroller opens at its left
 * edge — which, for a step late in the flow, is exactly where the card the
 * inspector is describing is not. So once the frame is laid out it is
 * scrolled to bring the selected card into the middle. Nothing else moves, and
 * without script the swim-lane still renders and still scrolls; it just opens
 * at the start.
 */
export function FlowViewport({ children }: { children: React.ReactNode }): React.JSX.Element {
  const frame = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    const element = frame.current;
    const selected = element?.querySelector<HTMLElement>('[aria-current="step"]');
    if (!element || !selected || element.scrollWidth <= element.clientWidth) return;

    const frameBox = element.getBoundingClientRect();
    const cardBox = selected.getBoundingClientRect();
    element.scrollLeft += cardBox.left + cardBox.width / 2 - (frameBox.left + frameBox.width / 2);
  }, []);

  return (
    <div className="pc-df-viewport" ref={frame}>
      {children}
    </div>
  );
}
