import * as React from 'react';

/**
 * A loading placeholder. Skeletons must match the shape of the real content so
 * nothing shifts once data arrives, and must never imply a count or a result.
 */
export function Skeleton({
  width,
  height = 16,
  radius = 8,
}: {
  width?: number | string;
  height?: number | string;
  radius?: number;
}): React.JSX.Element {
  return (
    <span
      className="pc-skeleton"
      style={{ width: width ?? '100%', height, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}
