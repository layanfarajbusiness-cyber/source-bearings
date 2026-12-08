import { afterEach, describe, expect, test } from "vitest";
import {
  blue,
  bold,
  colorByGrade,
  colorBySeverity,
  colorize,
  createTerminalTheme,
  cyan,
  dim,
  gray,
  green,
  padEndVisible,
  padStartVisible,
  red,
  renderBullet,
  renderIndented,
  renderKeyValue,
  renderSectionTitle,
  renderSeparator,
  renderStatusSymbol,
  shouldUseColor,
  stripAnsi,
  visibleLength,
  yellow,
} from "@procli/quality/renderers/terminal-theme";

const originalNoColor = process.env.NO_COLOR;
const originalForceColor = process.env.FORCE_COLOR;

afterEach(() => {
  if (originalNoColor === undefined) {
    delete process.env.NO_COLOR;
  } else {
    process.env.NO_COLOR = originalNoColor;
  }

  if (originalForceColor === undefined) {
    delete process.env.FORCE_COLOR;
  } else {
    process.env.FORCE_COLOR = originalForceColor;
  }
});

describe("terminal-theme", () => {
  test("renders ANSI styles only when enabled", () => {
    expect(colorize("text", "red", false)).toBe("text");
    expect(stripAnsi(red("text", true))).toBe("text");
    expect(stripAnsi(bold("text", true))).toBe("text");
    expect(stripAnsi(dim("text", true))).toBe("text");
    expect(stripAnsi(yellow("text", true))).toBe("text");
    expect(stripAnsi(green("text", true))).toBe("text");
    expect(stripAnsi(cyan("text", true))).toBe("text");
    expect(stripAnsi(blue("text", true))).toBe("text");
    expect(stripAnsi(gray("text", true))).toBe("text");
  });

  test("maps severities, grades, and statuses", () => {
    expect(stripAnsi(colorBySeverity("critical", "critical", true))).toBe(
      "critical",
    );
    expect(stripAnsi(colorByGrade("grade", "A", true))).toBe("grade");

    const theme = createTerminalTheme({ useColor: false, ascii: true });
    expect(renderStatusSymbol("success", theme)).toBe("OK");
    expect(renderStatusSymbol("warning", theme)).toBe("!");
    expect(renderStatusSymbol("error", theme)).toBe("X");
    expect(renderStatusSymbol("info", theme)).toBe("i");
  });

  test("renders structured terminal text", () => {
    const theme = createTerminalTheme({ useColor: false, ascii: true });

    expect(renderSectionTitle("Quality", theme)).toBe("Quality");
    expect(renderSeparator(12, theme)).toBe("------------");
    expect(renderBullet("Fix warnings", theme)).toBe("- Fix warnings");
    expect(renderIndented("nested", 2)).toBe("  nested");
    expect(renderKeyValue("Score", "70", { keyWidth: 7 })).toBe("Score: 70");
    expect(padEndVisible("\u001b[31mA\u001b[39m", 3)).toBe(
      "\u001b[31mA\u001b[39m  ",
    );
    expect(padStartVisible("\u001b[31mA\u001b[39m", 3)).toBe(
      "  \u001b[31mA\u001b[39m",
    );
    expect(visibleLength("\u001b[31mABC\u001b[39m")).toBe(3);
  });

  test("uses color based on environment flags", () => {
    delete process.env.NO_COLOR;
    process.env.FORCE_COLOR = "1";
    expect(shouldUseColor()).toBe(true);

    process.env.NO_COLOR = "1";
    process.env.FORCE_COLOR = "1";
    expect(shouldUseColor()).toBe(false);
  });

  test("throws for unsupported exhaustive values", () => {
    const unsupportedColor = "orange" as never;
    const unsupportedSeverity = "severe" as never;
    const unsupportedGrade = "Z" as never;
    const unsupportedStatus = "unknown" as never;

    expect(() => colorize("text", unsupportedColor, true)).toThrow(
      "Unsupported terminal color: orange",
    );
    expect(() => colorBySeverity("text", unsupportedSeverity)).toThrow(
      "Unsupported terminal severity: severe",
    );
    expect(() => colorByGrade("text", unsupportedGrade)).toThrow(
      "Unsupported terminal grade: Z",
    );
    expect(() => renderStatusSymbol(unsupportedStatus)).toThrow(
      "Unsupported terminal status: unknown",
    );
  });
});
