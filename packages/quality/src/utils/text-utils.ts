const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function normalizeLineEndings(value: string): string {
  return value.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

export function splitLines(value: string): string[] {
  return normalizeLineEndings(value).split("\n");
}

export function countNonEmptyLines(value: string): number {
  return splitLines(value).filter((line) => line.trim().length > 0).length;
}

export function truncateText(
  value: string,
  maxLength: number,
  suffix = "...",
): string {
  if (maxLength <= 0) {
    return "";
  }

  if (value.length <= maxLength) {
    return value;
  }

  if (maxLength <= suffix.length) {
    return suffix.slice(0, maxLength);
  }

  return `${value.slice(0, maxLength - suffix.length)}${suffix}`;
}

export function truncateMiddle(
  value: string,
  maxLength: number,
  separator = "...",
): string {
  if (maxLength <= 0) {
    return "";
  }

  if (value.length <= maxLength) {
    return value;
  }

  if (maxLength <= separator.length) {
    return separator.slice(0, maxLength);
  }

  const available = maxLength - separator.length;
  const startLength = Math.ceil(available / 2);
  const endLength = Math.floor(available / 2);

  return `${value.slice(0, startLength)}${separator}${value.slice(
    value.length - endLength,
  )}`;
}

export function indentText(value: string, spaces = 2): string {
  const indentation = " ".repeat(Math.max(0, spaces));

  return splitLines(value)
    .map((line) => `${indentation}${line}`)
    .join("\n");
}

export function removeEmptyLines(value: string): string {
  return splitLines(value)
    .filter((line) => line.trim().length > 0)
    .join("\n");
}

export function compactBlankLines(value: string, maxBlankLines = 1): string {
  const lines = splitLines(value);
  const result: string[] = [];
  let blankCount = 0;

  for (const line of lines) {
    if (line.trim().length === 0) {
      blankCount += 1;

      if (blankCount <= maxBlankLines) {
        result.push("");
      }

      continue;
    }

    blankCount = 0;
    result.push(line);
  }

  return result.join("\n").trim();
}

export function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function toSnakeCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

export function toCamelCase(value: string): string {
  const words = splitWords(value);

  if (words.length === 0) {
    return "";
  }

  const [firstWord, ...remainingWords] = words;

  return [
    firstWord?.toLowerCase() ?? "",
    ...remainingWords.map(capitalizeWord),
  ].join("");
}

export function toPascalCase(value: string): string {
  return splitWords(value).map(capitalizeWord).join("");
}

export function capitalizeFirst(value: string): string {
  if (value.length === 0) {
    return "";
  }

  return `${value[0]?.toUpperCase() ?? ""}${value.slice(1)}`;
}

export function lowercaseFirst(value: string): string {
  if (value.length === 0) {
    return "";
  }

  return `${value[0]?.toLowerCase() ?? ""}${value.slice(1)}`;
}

export function splitWords(value: string): string[] {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^a-zA-Z0-9]+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

export function includesAny(
  value: string,
  searchValues: string[],
  options: {
    caseSensitive?: boolean;
  } = {},
): boolean {
  const haystack = options.caseSensitive ? value : value.toLowerCase();

  return searchValues.some((searchValue) => {
    const needle = options.caseSensitive
      ? searchValue
      : searchValue.toLowerCase();

    return haystack.includes(needle);
  });
}

export function startsWithAny(
  value: string,
  prefixes: string[],
  options: {
    caseSensitive?: boolean;
  } = {},
): boolean {
  const target = options.caseSensitive ? value : value.toLowerCase();

  return prefixes.some((prefix) => {
    const normalizedPrefix = options.caseSensitive
      ? prefix
      : prefix.toLowerCase();

    return target.startsWith(normalizedPrefix);
  });
}

export function endsWithAny(
  value: string,
  suffixes: string[],
  options: {
    caseSensitive?: boolean;
  } = {},
): boolean {
  const target = options.caseSensitive ? value : value.toLowerCase();

  return suffixes.some((suffix) => {
    const normalizedSuffix = options.caseSensitive
      ? suffix
      : suffix.toLowerCase();

    return target.endsWith(normalizedSuffix);
  });
}

export function removePrefix(value: string, prefix: string): string {
  if (!value.startsWith(prefix)) {
    return value;
  }

  return value.slice(prefix.length);
}

export function removeSuffix(value: string, suffix: string): string {
  if (!value.endsWith(suffix)) {
    return value;
  }

  return value.slice(0, -suffix.length);
}

export function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

export function countOccurrences(value: string, searchValue: string): number {
  if (searchValue.length === 0) {
    return 0;
  }

  let count = 0;
  let index = 0;

  while (true) {
    const foundIndex = value.indexOf(searchValue, index);

    if (foundIndex === -1) {
      return count;
    }

    count += 1;
    index = foundIndex + searchValue.length;
  }
}

export function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

export function stableTextHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

export function normalizeForFingerprint(value: string): string {
  return normalizeWhitespace(value)
    .replace(/\d+/g, "<number>")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .toLowerCase();
}

export function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

export function safeJoin(
  values: Array<string | undefined | null | false>,
  separator = " ",
): string {
  return values.filter(isNonEmptyString).join(separator);
}

function capitalizeWord(value: string): string {
  const lower = value.toLowerCase();

  return capitalizeFirst(lower);
}
