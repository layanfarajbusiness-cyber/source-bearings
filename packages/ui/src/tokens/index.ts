export * from './color';

/** Corner radii. The workspace is built from soft, heavily rounded surfaces. */
export const radius = {
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '22px',
  pill: '999px',
} as const;

/** Spacing scale, in pixels. */
export const space = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px',
  '2xl': '32px',
  '3xl': '48px',
} as const;

/** Type scale. Headline weights are deliberately heavy and tight. */
export const typography = {
  display: { size: '44px', weight: 800, tracking: '-0.03em', leading: 1.05 },
  title: { size: '26px', weight: 700, tracking: '-0.02em', leading: 1.15 },
  heading: { size: '18px', weight: 650, tracking: '-0.01em', leading: 1.3 },
  body: { size: '15px', weight: 400, tracking: '0', leading: 1.55 },
  label: { size: '12px', weight: 600, tracking: '0.06em', leading: 1.3 },
} as const;
