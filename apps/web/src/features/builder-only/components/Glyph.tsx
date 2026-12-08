import * as React from 'react';

/**
 * Line glyphs the Builder Only screens need and the shared icon set does not
 * have: home, folder, code, layers, branch, page, pin and person.
 *
 * Kept here rather than added to `@procli/ui` because the shared set is pinned
 * by the delivery product's tests, and a name added there for one product is a
 * name the other starts depending on. Same grid and stroke as the shared
 * icons, so the two sit side by side without either looking borrowed.
 */
export type GlyphName =
  | 'home'
  | 'folder'
  | 'code'
  | 'layers'
  | 'branch'
  | 'page'
  | 'pin'
  | 'person'
  | 'gear'
  | 'external';

const PATHS: Record<GlyphName, React.ReactNode> = {
  home: (
    <>
      <path d="M3.5 10.5 12 3.8l8.5 6.7" />
      <path d="M5.5 9v11h13V9" />
      <path d="M10 20v-6h4v6" />
    </>
  ),
  folder: <path d="M3.5 6.5a1.5 1.5 0 0 1 1.5-1.5h4.4l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v9.3A1.5 1.5 0 0 1 19 19.5H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  code: (
    <>
      <path d="m8.5 7.5-5 4.5 5 4.5" />
      <path d="m15.5 7.5 5 4.5-5 4.5" />
      <path d="m13.5 5-3 14" />
    </>
  ),
  layers: (
    <>
      <path d="m12 3.5 8.5 4.5-8.5 4.5L3.5 8z" />
      <path d="m3.5 12 8.5 4.5 8.5-4.5" />
      <path d="m3.5 16 8.5 4.5 8.5-4.5" />
    </>
  ),
  branch: (
    <>
      <circle cx="7" cy="5.5" r="2" />
      <circle cx="7" cy="18.5" r="2" />
      <circle cx="17" cy="8.5" r="2" />
      <path d="M7 7.5v9" />
      <path d="M17 10.5c0 4-10 2.5-10 6" />
    </>
  ),
  page: (
    <>
      <path d="M6 3.5h8l4 4v13H6z" />
      <path d="M14 3.5v4h4" />
    </>
  ),
  pin: (
    <>
      <circle cx="12" cy="12" r="7.5" />
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5" />
    </>
  ),
  person: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" />
    </>
  ),
  external: (
    <>
      <path d="M14 4.5h5.5V10" />
      <path d="M19.5 4.5 11 13" />
      <path d="M18 14v5.5H4.5V6H10" />
    </>
  ),
};

export function Glyph({
  name,
  size = 18,
  label,
  className,
}: {
  name: GlyphName;
  size?: number;
  /** When given, the glyph is announced with this name; otherwise it is decorative. */
  label?: string;
  className?: string;
}): React.JSX.Element {
  return (
    <svg
      className={['pc-icon', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
