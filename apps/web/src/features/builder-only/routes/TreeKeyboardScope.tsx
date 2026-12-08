'use client';

import * as React from 'react';

/**
 * Arrow-key navigation over a tree that already works without it.
 *
 * The tree is server-rendered links, so every row is reachable by Tab and
 * activated by Enter before any script runs. What this adds is what a person
 * who uses a tree expects: up and down move between rows, left and right
 * close and open a branch, Home and End jump to the ends.
 *
 * It owns no data and knows nothing about routes. It attaches one listener to
 * the container and moves focus between the rows already in the DOM, which is
 * why the tree can stay a server component and keep its whole state in the
 * URL. A keyboard layer that needed the row data would have forced the tree
 * into the browser, and then the 2,000-route bound would be a client problem
 * rather than a solved one.
 */
export function TreeKeyboardScope({
  children,
  label,
}: {
  children: React.ReactNode;
  label: string;
}): React.JSX.Element {
  const container = React.useRef<HTMLDivElement>(null);

  const rows = React.useCallback((): HTMLElement[] => {
    if (!container.current) return [];
    return [...container.current.querySelectorAll<HTMLElement>('[data-tree-row]')];
  }, []);

  const onKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      const all = rows();
      const current = all.findIndex((row) => row.contains(event.target as Node));
      if (current < 0) return;

      const focus = (index: number): void => {
        const next = all[Math.max(0, Math.min(all.length - 1, index))];
        if (!next) return;
        event.preventDefault();
        (next.querySelector<HTMLElement>('a, button') ?? next).focus();
      };

      switch (event.key) {
        case 'ArrowDown':
          focus(current + 1);
          break;
        case 'ArrowUp':
          focus(current - 1);
          break;
        case 'Home':
          focus(0);
          break;
        case 'End':
          focus(all.length - 1);
          break;
        case 'ArrowRight':
        case 'ArrowLeft': {
          const row = all[current]!;
          const expanded = row.getAttribute('aria-expanded');
          // Right opens a closed branch, left closes an open one; each is the
          // same link the mouse would click, so expansion stays in the URL.
          const wantsToggle =
            (event.key === 'ArrowRight' && expanded === 'false') ||
            (event.key === 'ArrowLeft' && expanded === 'true');

          if (wantsToggle) {
            const toggle = row.querySelector<HTMLElement>('[data-tree-toggle]');
            if (toggle) {
              event.preventDefault();
              toggle.click();
            }
          } else if (event.key === 'ArrowLeft') {
            // Already closed, or a leaf: move to the parent row.
            const level = Number(row.getAttribute('aria-level') ?? '1');
            for (let position = current - 1; position >= 0; position -= 1) {
              if (Number(all[position]!.getAttribute('aria-level') ?? '1') < level) {
                focus(position);
                return;
              }
            }
          }
          break;
        }
        default:
          break;
      }
    },
    [rows],
  );

  return (
    <div
      ref={container}
      role="tree"
      aria-label={label}
      className="pc-tree"
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}
