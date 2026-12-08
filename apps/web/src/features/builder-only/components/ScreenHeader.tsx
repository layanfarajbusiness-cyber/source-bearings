import * as React from 'react';

/**
 * The title block every Builder Only working screen opens with.
 *
 * A plain heading rather than the hero: these are working surfaces, and the
 * space a hero takes is space the tree, the map, the storyboard and the flow
 * need. An optional way back sits above the title for screens that open one
 * thing out of a list, and an aside at the right holds the screen's one or
 * two actions.
 */
export function ScreenHeader({
  title,
  description,
  aside,
  back,
}: {
  title: React.ReactNode;
  description?: string;
  aside?: React.ReactNode;
  back?: { href: string; label: string };
}): React.JSX.Element {
  return (
    <header className="pc-rw-header">
      <div className="pc-rw-header__text">
        {back ? (
          <a className="pc-rw-header__back" href={back.href}>
            <span aria-hidden="true">←</span> {back.label}
          </a>
        ) : null}
        <h1 className="pc-rw-header__title">{title}</h1>
        {description ? <p className="pc-rw-header__description">{description}</p> : null}
      </div>
      {aside ? <div className="pc-rw-header__aside">{aside}</div> : null}
    </header>
  );
}
