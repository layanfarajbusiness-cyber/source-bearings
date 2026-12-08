'use client';

import * as React from 'react';
import type { StaticPageModel } from '@procli/contracts';

import { PageReplica } from '../page-view/PageReplica';

/**
 * A step card's thumbnail, drawn on the client.
 *
 * The replica's nodes keep a ref each so focus can follow a selection in the
 * page workspace, and a ref is a client-only hook. The storyboard itself is a
 * server component, so the thumbnail crosses the boundary here, with nothing
 * but the inert page model as its prop. Nothing on the card depends on it:
 * the frame is hidden from assistive technology and takes no pointer input.
 */
export function StepPreview({ model }: { model: StaticPageModel }): React.JSX.Element {
  return (
    <div className="pc-storyboard__preview-frame" aria-hidden="true">
      <PageReplica model={model} mode="PAGE" selectedStateId={undefined} />
    </div>
  );
}
