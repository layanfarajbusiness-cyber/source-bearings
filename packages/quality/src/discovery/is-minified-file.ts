// Content-based detection of minified / bundled output.
//
// Path-based detection (see skip-path-matching.ts `isMinifiedPath`) only catches
// `.min.js`, `.min.css`, and `.map`. Bundlers routinely emit plain `.js`/`.css`
// whose giveaway is structural: the whole file collapsed onto one or a few very
// long lines. This module flags that shape so such non-source output is excluded
// from the product map. Thresholds are deliberately conservative to avoid
// dropping hand-written source, and detection is gated to script/style
// extensions by the caller via `isMinifiableExtension`.

export type MinifiedContentDetection = {
  minified: boolean;
  reason?: string;
  maxLineLength: number;
  averageLineLength: number;
};

// Extensions where a minified/bundled shape is meaningful. Hand-authored
// TypeScript is intentionally excluded — it is not shipped minified.
export const MINIFIABLE_EXTENSIONS = [
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".css",
] as const;

// A single line at least this long is a strong minified signal on its own.
const SINGLE_LINE_LENGTH_THRESHOLD = 3000;
// Or a consistently high average line length across the file.
const AVERAGE_LINE_LENGTH_THRESHOLD = 500;
// Below this size the heuristics are unreliable, so never flag.
const MIN_LENGTH_FOR_DETECTION = 2000;
// Cap how much of a large file we scan.
const MAX_SCAN_CHARS = 200_000;

export function isMinifiableExtension(extension: string): boolean {
  const normalized = String(extension ?? "").toLowerCase();
  return (MINIFIABLE_EXTENSIONS as readonly string[]).includes(normalized);
}

export function detectMinifiedContent(source: string): MinifiedContentDetection {
  const text = String(source ?? "");

  if (text.length < MIN_LENGTH_FOR_DETECTION) {
    return { minified: false, maxLineLength: 0, averageLineLength: 0 };
  }

  const sample = text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;

  let maxLineLength = 0;
  let currentLineLength = 0;
  let lineCount = 1;

  for (let index = 0; index < sample.length; index += 1) {
    if (sample.charCodeAt(index) === 10 /* \n */) {
      if (currentLineLength > maxLineLength) maxLineLength = currentLineLength;
      currentLineLength = 0;
      lineCount += 1;
    } else {
      currentLineLength += 1;
    }
  }

  if (currentLineLength > maxLineLength) maxLineLength = currentLineLength;

  const averageLineLength = sample.length / lineCount;

  const minified =
    maxLineLength >= SINGLE_LINE_LENGTH_THRESHOLD ||
    averageLineLength >= AVERAGE_LINE_LENGTH_THRESHOLD;

  return {
    minified,
    reason: minified
      ? maxLineLength >= SINGLE_LINE_LENGTH_THRESHOLD
        ? `line of ${maxLineLength} characters`
        : `average line length ${Math.round(averageLineLength)}`
      : undefined,
    maxLineLength,
    averageLineLength,
  };
}

export function isMinifiedContent(source: string): boolean {
  return detectMinifiedContent(source).minified;
}

export function isMinifiedSourceFile(input: {
  extension: string;
  source: string;
}): boolean {
  return isMinifiableExtension(input.extension) && isMinifiedContent(input.source);
}
