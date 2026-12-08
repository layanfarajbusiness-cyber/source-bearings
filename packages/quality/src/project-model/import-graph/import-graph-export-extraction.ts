import type {
  ExportSymbol,
  ImportGraphNode,
} from "./import-graph.types";

export function extractExports(node: ImportGraphNode, source: string): ExportSymbol[] {
  const exports: ExportSymbol[] = [];
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const statement = collectImportExportStatement(lines, index);
    const lineNumber = index + 1;

    const functionMatch = /^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/.exec(statement);
    if (functionMatch?.[1]) {
      exports.push(createExport(node.filePath, functionMatch[1], functionMatch[1], false, false, null, lineNumber));
      continue;
    }

    const constMatch = /^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(statement);
    if (constMatch?.[1]) {
      exports.push(createExport(node.filePath, constMatch[1], constMatch[1], false, false, null, lineNumber));
      continue;
    }

    const typeMatch = /^\s*export\s+(?:type|interface)\s+([A-Za-z_$][\w$]*)/.exec(statement);
    if (typeMatch?.[1]) {
      exports.push(createExport(node.filePath, typeMatch[1], typeMatch[1], false, true, null, lineNumber));
      continue;
    }

    const defaultFunctionMatch = /^\s*export\s+default\s+(?:async\s+)?function\s*([A-Za-z_$][\w$]*)?/.exec(statement);
    if (defaultFunctionMatch) {
      exports.push(createExport(node.filePath, "default", defaultFunctionMatch[1] ?? null, true, false, null, lineNumber));
      continue;
    }

    const defaultMatch = /^\s*export\s+default\b/.exec(statement);
    if (defaultMatch) {
      exports.push(createExport(node.filePath, "default", null, true, false, null, lineNumber));
      continue;
    }

    const namedMatch = /^\s*export\s+(?:type\s+)?\{([\s\S]*?)\}/.exec(statement);
    if (namedMatch?.[1]) {
      const isTypeOnly = /^\s*export\s+type\b/.test(statement);
      for (const part of splitCommaList(namedMatch[1])) {
        const parsed = parseExportPart(part);
        if (!parsed.exportedName) continue;

        exports.push(
          createExport(
            node.filePath,
            parsed.exportedName,
            parsed.localName,
            parsed.exportedName === "default",
            isTypeOnly,
            getReExportSource(statement),
            lineNumber,
          ),
        );
      }
    }
  }

  return dedupeExports(exports);
}

function createExport(
  filePath: string,
  exportedName: string,
  localName: string | null,
  isDefault: boolean,
  isTypeOnly: boolean,
  sourceModule: string | null,
  line: number,
): ExportSymbol {
  return {
    filePath,
    exportedName,
    localName,
    sourceModule,
    isDefault,
    isTypeOnly,
    isReExport: sourceModule !== null,
    line,
  };
}

function parseExportPart(part: string): {
  localName: string | null;
  exportedName: string | null;
} {
  const cleaned = part.trim().replace(/^type\s+/, "").trim();

  if (!cleaned) {
    return { localName: null, exportedName: null };
  }

  const [local, exported] = cleaned.split(/\s+as\s+/).map((value) => value.trim());

  return {
    localName: local || null,
    exportedName: exported || local || null,
  };
}

function getReExportSource(statement: string): string | null {
  const match = /\s+from\s+["']([^"']+)["']/.exec(statement);
  return match?.[1] ?? null;
}

function collectImportExportStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (let index = startIndex; index < Math.min(lines.length, startIndex + 20); index += 1) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      /^\s*import\s+["'][^"']+["']\s*$/.test(line) ||
      /^\s*export\s+/.test(line) && !line.includes("{")
    ) {
      break;
    }

    if (collected.join("\n").includes(" from ")) {
      const text = collected.join("\n");
      if (/["'][^"']+["']\s*;?\s*$/.test(text.trim())) {
        break;
      }
    }
  }

  return collected.join("\n").trim();
}

function splitCommaList(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function dedupeExports(exports: ExportSymbol[]): ExportSymbol[] {
  const seen = new Set<string>();
  const result: ExportSymbol[] = [];

  for (const item of exports) {
    const key = [
      item.filePath,
      item.exportedName,
      item.localName ?? "",
      item.sourceModule ?? "",
      item.line,
    ].join(":");

    if (seen.has(key)) continue;
    seen.add(key);
    result.push(item);
  }

  return result;
}
