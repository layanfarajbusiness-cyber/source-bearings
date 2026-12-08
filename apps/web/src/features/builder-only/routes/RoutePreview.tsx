'use client';

import * as React from 'react';
import type { StaticPageModel } from '@procli/contracts';

import { PageReplica } from '../page-view';

/**
 * A small, read-only picture of a route's reconstructed page.
 *
 * The same replica Page View draws, scaled down and made inert: it is there
 * so a reader recognises the page, and the way to work with it is the page
 * view one click away. Only ever given a model Source Bearings actually rebuilt — the
 * caller says so in words when there is none, because an empty thumbnail is
 * indistinguishable from a page with nothing on it.
 */
export function RoutePreview({
  model,
  href,
}: {
  model: StaticPageModel;
  /** Where the full page view opens. */
  href: string;
}): React.JSX.Element {
  return (
    <a className="pc-bo-preview" href={href} aria-label="Open the full page view">
      {/* React 18 has no typed `inert`; the empty string is how it reaches the DOM. */}
      <span className="pc-bo-preview__frame" aria-hidden="true" {...({ inert: '' } as object)}>
        <span className="pc-bo-preview__scale">
          <PageReplica model={model} mode="PAGE" />
        </span>
      </span>
    </a>
  );
}
