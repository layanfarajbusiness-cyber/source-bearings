'use client';

import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

import {
  BUILDER_ONLY_DESTINATIONS,
  builderOnlyProjectPath,
} from '../../features/builder-only/navigation';

/**
 * Builder Only's section tabs — the second navigation row.
 *
 * Deliberately a separate component from the delivery sidebar rather than the
 * same one filtered by product. A filtered navigation is one edit away from
 * leaking a destination into the wrong product, and these two experiences do
 * not share navigation — so they do not share the component that renders it
 * either.
 *
 * Flat, four tabs, equal width. Overview is a destination too, but it is the
 * home of the project and is reached from the home button in the row above;
 * the tabs are the four questions about the application, none of which comes
 * first.
 */
export function BuilderOnlyTabs({ projectId }: { projectId: string }): React.JSX.Element {
  const pathname = usePathname() ?? '';

  return (
    <nav className="pc-bo-tabs" aria-label="Application sections" id="project-navigation">
      <ul className="pc-bo-tabs__list">
        {BUILDER_ONLY_DESTINATIONS.filter((destination) => destination.key !== 'overview').map(
          (destination) => {
            const href = builderOnlyProjectPath(projectId, destination.segment);
            const active = pathname === href || pathname.startsWith(`${href}/`);

            return (
              <li className="pc-bo-tabs__item" key={destination.key}>
                <Link
                  className="pc-bo-tabs__tab"
                  href={href}
                  aria-current={active ? 'page' : undefined}
                >
                  {destination.label}
                </Link>
              </li>
            );
          },
        )}
      </ul>
    </nav>
  );
}
