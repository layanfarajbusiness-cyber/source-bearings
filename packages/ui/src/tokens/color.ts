/**
 * Colour tokens for the Procli workspace.
 *
 * The values are the source of truth for the CSS custom properties declared in
 * `apps/web/src/styles/tokens.css`. Anything that needs a colour in TypeScript
 * (charts, canvas rendering, inline SVG) reads it from here rather than
 * hardcoding a hex value.
 */

export const palette = {
  /** Sidebar and hero surfaces. */
  ink900: '#08080c',
  ink800: '#101017',
  ink700: '#1b1b24',
  ink600: '#2a2a36',

  /** Application canvas and cards. */
  canvas: '#ededf1',
  surface: '#ffffff',
  surfaceMuted: '#f5f5f8',
  border: '#e2e2e9',

  /** Text. */
  text: '#101014',
  textMuted: '#61616e',
  textInverse: '#ffffff',
  textInverseMuted: '#a5a5b4',

  /** Brand accent — navigation selection, iconography, focus. */
  violet700: '#4c1d95',
  violet600: '#5b21b6',
  violet500: '#7c3aed',
  violet400: '#8b5cf6',
  violetSoft: '#ede9fe',

  /** Primary calls to action. */
  yellow500: '#fbd34d',
  yellow400: '#fde047',
  yellowSoft: '#fdf0b8',

  /** Status. Always paired with text — never colour alone. */
  critical: '#e11d64',
  warning: '#f59e0b',
  action: '#7c3aed',
  ready: '#22c55e',
  neutral: '#8b8b99',
} as const;

export type PaletteToken = keyof typeof palette;

/** Status tones mapped to their palette entry. */
export const toneColor = {
  CRITICAL: palette.critical,
  WARNING: palette.warning,
  ACTION: palette.action,
  READY: palette.ready,
  NEUTRAL: palette.neutral,
} as const;

export type Tone = keyof typeof toneColor;
