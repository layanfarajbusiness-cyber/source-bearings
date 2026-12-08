import { hasForceColorEnvironment, hasNoColorEnvironment } from "../config/quality-environment";
import { stripAnsi as stripAnsiText } from "../utils/text-utils";
const LIMIT_16 = 16;
const LIMIT_22 = 22;
const LIMIT_31 = 31;
const LIMIT_32 = 32;
const LIMIT_33 = 33;
const LIMIT_34 = 34;
const LIMIT_36 = 36;
const LIMIT_72 = 72;
const LIMIT_90 = 90;

const ANSI_DEFAULT_COLOR_CODE = 39;
export type TerminalColor =
  | "red"
  | "yellow"
  | "green"
  | "cyan"
  | "blue"
  | "gray"
  | "bold"
  | "dim"
  | "none";

export type TerminalTheme = {
  useColor: boolean;
  symbols: TerminalSymbols;
};

export type TerminalSymbols = {
  success: string;
  warning: string;
  error: string;
  info: string;
  bullet: string;
  arrow: string;
  separator: string;
};

export const DEFAULT_TERMINAL_SYMBOLS: TerminalSymbols = {
  success: "✓",
  warning: "!",
  error: "✕",
  info: "i",
  bullet: "-",
  arrow: "→",
  separator: "─",
};

export const ASCII_TERMINAL_SYMBOLS: TerminalSymbols = {
  success: "OK",
  warning: "!",
  error: "X",
  info: "i",
  bullet: "-",
  arrow: "->",
  separator: "-",
};

export function createTerminalTheme(input: {
  useColor?: boolean;
  ascii?: boolean;
} = {}): TerminalTheme {
  return {
    useColor: input.useColor ?? shouldUseColor(),
    symbols: input.ascii ? ASCII_TERMINAL_SYMBOLS : DEFAULT_TERMINAL_SYMBOLS,
  };
}

export function colorize(
  value: string,
  color: TerminalColor,
  enabled = true,
): string {
  if (!enabled || color === "none") {
    return value;
  }

  const code = getColorCode(color);

  if (!code) {
    return value;
  }

  const [open, close] = code;

  return `\u001b[${open}m${value}\u001b[${close}m`;
}

export function bold(value: string, enabled = true): string {
  return colorize(value, "bold", enabled);
}

export function dim(value: string, enabled = true): string {
  return colorize(value, "dim", enabled);
}

export function red(value: string, enabled = true): string {
  return colorize(value, "red", enabled);
}

export function yellow(value: string, enabled = true): string {
  return colorize(value, "yellow", enabled);
}

export function green(value: string, enabled = true): string {
  return colorize(value, "green", enabled);
}

export function cyan(value: string, enabled = true): string {
  return colorize(value, "cyan", enabled);
}

export function blue(value: string, enabled = true): string {
  return colorize(value, "blue", enabled);
}

export function gray(value: string, enabled = true): string {
  return colorize(value, "gray", enabled);
}

export function colorBySeverity(
  value: string,
  severity: "critical" | "warning" | "info",
  enabled = true,
): string {
  switch (severity) {
    case "critical":
      return red(value, enabled);

    case "warning":
      return yellow(value, enabled);

    case "info":
      return blue(value, enabled);

    default:
      return assertNeverSeverity(severity);
  }
}

export function colorByGrade(
  value: string,
  grade: "A" | "B" | "C" | "D" | "F",
  enabled = true,
): string {
  switch (grade) {
    case "A":
      return green(value, enabled);

    case "B":
      return cyan(value, enabled);

    case "C":
      return yellow(value, enabled);

    case "D":
    case "F":
      return red(value, enabled);

    default:
      return assertNeverGrade(grade);
  }
}

export function renderSectionTitle(title: string, theme: TerminalTheme): string {
  return bold(title, theme.useColor);
}

export function renderSeparator(
  width = LIMIT_72,
  theme: TerminalTheme = createTerminalTheme(),
): string {
  return theme.symbols.separator.repeat(Math.max(1, width));
}

export function renderBullet(
  text: string,
  theme: TerminalTheme = createTerminalTheme(),
): string {
  return `${theme.symbols.bullet} ${text}`;
}

export function renderIndented(
  value: string,
  spaces = 2,
): string {
  const prefix = " ".repeat(Math.max(0, spaces));

  return value
    .split(/\r?\n/)
    .map((line) => `${prefix}${line}`)
    .join("\n");
}

export function renderKeyValue(
  key: string,
  value: string | number | boolean | undefined,
  options: {
    keyWidth?: number;
    useColor?: boolean;
  } = {},
): string {
  const keyWidth = Math.max(1, options.keyWidth ?? LIMIT_16);
  const formattedKey = `${key}:`.padEnd(keyWidth, " ");
  const formattedValue = value === undefined ? "-" : String(value);

  return `${gray(formattedKey, options.useColor ?? false)}${formattedValue}`;
}

export function renderStatusSymbol(
  status: "success" | "warning" | "error" | "info",
  theme: TerminalTheme = createTerminalTheme(),
): string {
  switch (status) {
    case "success":
      return green(theme.symbols.success, theme.useColor);

    case "warning":
      return yellow(theme.symbols.warning, theme.useColor);

    case "error":
      return red(theme.symbols.error, theme.useColor);

    case "info":
      return blue(theme.symbols.info, theme.useColor);

    default:
      return assertNeverStatus(status);
  }
}

export function stripAnsi(value: string): string {
  return stripAnsiText(value);
}

export function visibleLength(value: string): number {
  return stripAnsi(value).length;
}

export function padEndVisible(
  value: string,
  targetLength: number,
  fillString = " ",
): string {
  const length = visibleLength(value);

  if (length >= targetLength) {
    return value;
  }

  return `${value}${fillString.repeat(targetLength - length)}`;
}

export function padStartVisible(
  value: string,
  targetLength: number,
  fillString = " ",
): string {
  const length = visibleLength(value);

  if (length >= targetLength) {
    return value;
  }

  return `${fillString.repeat(targetLength - length)}${value}`;
}

export function shouldUseColor(): boolean {
  if (hasNoColorEnvironment()) {
    return false;
  }

  if (hasForceColorEnvironment()) {
    return true;
  }

  return Boolean(process.stdout.isTTY);
}

function getColorCode(
  color: TerminalColor,
): [number, number] | undefined {
  switch (color) {
    case "red":
      return [LIMIT_31, ANSI_DEFAULT_COLOR_CODE];

    case "yellow":
      return [LIMIT_33, ANSI_DEFAULT_COLOR_CODE];

    case "green":
      return [LIMIT_32, ANSI_DEFAULT_COLOR_CODE];

    case "cyan":
      return [LIMIT_36, ANSI_DEFAULT_COLOR_CODE];

    case "blue":
      return [LIMIT_34, ANSI_DEFAULT_COLOR_CODE];

    case "gray":
      return [LIMIT_90, ANSI_DEFAULT_COLOR_CODE];

    case "bold":
      return [1, LIMIT_22];

    case "dim":
      return [2, LIMIT_22];

    case "none":
      return undefined;

    default:
      return assertNeverColor(color);
  }
}

function assertNeverColor(value: never): never {
  throw new Error(`Unsupported terminal color: ${String(value)}`);
}

function assertNeverSeverity(value: never): never {
  throw new Error(`Unsupported terminal severity: ${String(value)}`);
}

function assertNeverGrade(value: never): never {
  throw new Error(`Unsupported terminal grade: ${String(value)}`);
}

function assertNeverStatus(value: never): never {
  throw new Error(`Unsupported terminal status: ${String(value)}`);
}
