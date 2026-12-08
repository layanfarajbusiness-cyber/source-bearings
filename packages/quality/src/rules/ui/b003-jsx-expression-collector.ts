import {
  isInsideTypeOnlyBlock,
  isTypeOnlyLine,
} from "./b003-type-only-lines";

export function collectJsxExpression(lines: string[], startIndex: number): string {
  const collected: string[] = [];
  let braceDepth = 0;
  let started = false;

  for (let index = startIndex; index < Math.min(lines.length, startIndex + 18); index += 1) {
    const line = lines[index] ?? "";

    if (isTypeOnlyLine(line) || isInsideTypeOnlyBlock(lines, index)) {
      continue;
    }
    collected.push(line);

    for (const char of line) {
      if (char === "{") {
        braceDepth += 1;
        started = true;
      } else if (char === "}") {
        braceDepth -= 1;
      }
    }

    if (started && braceDepth <= 0) {
      break;
    }

    if (line.includes(";") && !line.includes("{") && collected.length > 1) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}
