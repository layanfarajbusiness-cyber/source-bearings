/**
 * Custom properties, resolved without running anything.
 *
 * Modern styling is mostly indirection: shadcn's `bg-background` is
 * `hsl(var(--background))`, and `--background` is declared on `:root` with a
 * different value under `.dark`. Refusing every `var()` threw all of that
 * away, so the replica drew an unstyled page. Here the variables a stylesheet
 * declares on the document scopes — `:root`, `html`, `body`, `[data-theme]`,
 * `.dark`/`.light`, Tailwind v4's `@theme` — become an environment, and a
 * value is substituted textually from it. Nothing is computed: `var(--x)`
 * becomes the text `--x` was given, and a variable nothing declares leaves the
 * value unresolved, which the renderer refuses and X-ray names.
 */

/** Variables by theme id; `''` is the unconditional scope. */
export type VariableEnvironment = ReadonlyMap<string, ReadonlyMap<string, string>>;

export const BASE_THEME = '';

/** The theme a document-scope selector declares variables for, or undefined when it is not one. */
export function variableScopeOf(selector: string): string | undefined {
  const trimmed = selector.trim();
  if (/^(:root|html|body|:host|\*)$/.test(trimmed)) return BASE_THEME;
  const attribute = /^(?::root|html|body)?\[data-theme\s*=\s*['"]?([A-Za-z0-9_-]+)['"]?\]$/.exec(trimmed);
  if (attribute) return (attribute[1] as string).toLowerCase();
  const themed = /^(?::root|html|body)?\.(dark|light)$/.exec(trimmed);
  if (themed) return themed[1] as string;
  return undefined;
}

const MAX_SUBSTITUTIONS = 16;
const VAR_PATTERN = /var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/;

export interface VariableResolution {
  readonly value: string;
  /** False when a `var()` remained that nothing declares. */
  readonly resolved: boolean;
  /** Whether any variable read has a theme-specific override. */
  readonly themed: ReadonlySet<string>;
  readonly used: boolean;
}

/**
 * Substitute every `var()` in a value under one theme.
 *
 * A theme's own declaration wins over the base one, as the cascade resolves
 * it for an element inside that theme. Substitution is bounded, so a
 * self-referencing variable stops rather than spins.
 */
export function substituteVariables(
  value: string,
  environment: VariableEnvironment,
  theme: string = BASE_THEME,
): VariableResolution {
  const base = environment.get(BASE_THEME);
  const scoped = theme === BASE_THEME ? undefined : environment.get(theme);
  const themed = new Set<string>();

  let current = value;
  let used = false;
  for (let step = 0; step < MAX_SUBSTITUTIONS; step += 1) {
    const match = VAR_PATTERN.exec(current);
    if (!match) return { value: current, resolved: true, themed, used };
    used = true;

    const name = match[1] as string;
    for (const [id, variables] of environment) {
      if (id !== BASE_THEME && variables.has(name)) themed.add(id);
    }

    const replacement = scoped?.get(name) ?? base?.get(name) ?? match[2]?.trim();
    if (replacement === undefined) return { value: current, resolved: false, themed, used };
    current = current.slice(0, match.index) + replacement + current.slice(match.index + match[0].length);
  }

  return { value: current, resolved: !VAR_PATTERN.test(current), themed, used };
}
