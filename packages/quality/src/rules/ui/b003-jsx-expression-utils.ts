import type { ComplexJsxSignal } from "./b003-jsx-signal-types";

const HASH_SEED = 5381;
const HASH_MULTIPLIER = 33;
const HASH_PADDING = 8;
const HASH_RADIX = 16;
const UNSIGNED_SHIFT = 0;

export function countMatches(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);

  return [...source.matchAll(globalPattern)].length;
}

export function findFirstLogicIndex(line: string): number {
  const indexes = [
    line.indexOf("?"),
    line.indexOf("&&"),
    line.indexOf("||"),
    line.indexOf(".map"),
    line.indexOf(".filter"),
    line.indexOf("=>"),
  ].filter((index) => index >= 0);

  return indexes.length > 0 ? Math.min(...indexes) : 0;
}

export function reduceSignals(signals: ComplexJsxSignal[]): ComplexJsxSignal[] {
  const seen = new Set<string>();
  const reduced: ComplexJsxSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.expression}`;

    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

export function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.statement),
  ].join(":");
}

export function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function stableHash(value: string): string {
  let hash = HASH_SEED;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * HASH_MULTIPLIER) ^ value.charCodeAt(index);
  }

  return (hash >>> UNSIGNED_SHIFT).toString(HASH_RADIX).padStart(HASH_PADDING, "0");
}

export function dedupeB003SignalsByFileAndFamily<T extends {
  filePath?: string;
  line?: number;
  startLine?: number;
  kind?: string;
  pattern?: string;
  title?: string;
}>(signals: T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const signal of signals) {
    const family = String(signal.kind ?? signal.pattern ?? signal.title ?? "jsx-complexity");
    const filePath = String(signal.filePath ?? "");
    const key = `${filePath}:${family}`;

    if (seen.has(key)) continue;
    seen.add(key);
    result.push(signal);
  }

  return result;
}

export function keepStrongestB003SignalPerFile<T extends {
  filePath?: string;
  line?: number;
  startLine?: number;
  evidence?: unknown;
  kind?: string;
  pattern?: string;
  statement?: string;
}>(signals: T[]): T[] {
  const best = new Map<string, T>();

  for (const signal of signals) {
    const filePath = String(signal.filePath ?? "");
    const existing = best.get(filePath);

    if (!existing || scoreB003Signal(signal) > scoreB003Signal(existing)) {
      best.set(filePath, signal);
    }
  }

  return [...best.values()];
}

function scoreB003Signal(signal: {
  evidence?: unknown;
  kind?: string;
  pattern?: string;
  statement?: string;
}): number {
  const text = [
    signal.kind,
    signal.pattern,
    signal.statement,
    Array.isArray(signal.evidence) ? signal.evidence.join(" ") : signal.evidence,
  ].join(" ");

  let score = 0;
  if (/filter|map|reduce|sort/i.test(text)) score += 5;
  if (/ternary|\\?.*:|nested/i.test(text)) score += 4;
  if (/onClick|onChange|inline/i.test(text)) score += 3;
  if (/logical|&&|\\|\\|/i.test(text)) score += 2;
  score += Math.min(text.length / 200, 3);

  return score;
}
