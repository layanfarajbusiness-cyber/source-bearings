import type { FileContext } from "../../../context/file-context";

export type TypeShapeKind = "type" | "interface";

export type TypeShapeProperty = {
  name: string;
  optional: boolean;
  rawType: string;
};

export type TypeShapeDefinition = {
  kind: TypeShapeKind;
  name: string;
  filePath: string;
  properties: TypeShapeProperty[];
  signature: string;
  line: number;
  column: number;
};

export type TypeShapeMap = {
  shapes: TypeShapeDefinition[];
  duplicateGroups: TypeShapeDefinition[][];
};

export function buildTypeShapeMap(files: FileContext[]): TypeShapeMap {
  const shapes = files.flatMap((file) => extractTypeShapesFromFile(file));
  const groups = new Map<string, TypeShapeDefinition[]>();

  for (const shape of shapes) {
    const current = groups.get(shape.signature) ?? [];
    current.push(shape);
    groups.set(shape.signature, current);
  }

  return {
    shapes: shapes.sort((left, right) =>
      `${left.filePath}:${left.name}`.localeCompare(`${right.filePath}:${right.name}`),
    ),
    duplicateGroups: [...groups.values()]
      .filter((group) => group.length > 1)
      .map((group) =>
        group.sort((left, right) =>
          `${left.filePath}:${left.name}`.localeCompare(`${right.filePath}:${right.name}`),
        ),
      ),
  };
}

export function extractTypeShapesFromFile(file: FileContext): TypeShapeDefinition[] {
  const filePath = normalizePath(file.relativePath ?? file.filePath);
  const source = file.source ?? file.content ?? "";

  if (!source.trim()) {
    return [];
  }

  return [
    ...extractInterfaceShapes(source, filePath),
    ...extractTypeLiteralShapes(source, filePath),
  ];
}

function extractInterfaceShapes(source: string, filePath: string): TypeShapeDefinition[] {
  const shapes: TypeShapeDefinition[] = [];
  const re = /\bexport\s+interface\s+([A-Za-z_$][\w$]*)\s*\{([\s\S]*?)\}/g;

  for (const match of source.matchAll(re)) {
    const name = match[1];
    const body = match[2];
    const index = match.index ?? 0;

    if (!name || !body) continue;

    const properties = parseProperties(body);
    if (properties.length === 0) continue;

    const location = getLocation(source, index);

    shapes.push({
      kind: "interface",
      name,
      filePath,
      properties,
      signature: buildSignature(properties),
      line: location.line,
      column: location.column,
    });
  }

  return shapes;
}

function extractTypeLiteralShapes(source: string, filePath: string): TypeShapeDefinition[] {
  const shapes: TypeShapeDefinition[] = [];
  const re = /\bexport\s+type\s+([A-Za-z_$][\w$]*)\s*=\s*\{/g;

  for (const match of source.matchAll(re)) {
    const name = match[1];
    const index = match.index ?? 0;
    const openBraceIndex = source.indexOf("{", index);

    if (!name || openBraceIndex === -1) continue;

    const closeBraceIndex = findMatchingBrace(source, openBraceIndex);

    if (closeBraceIndex === -1) continue;

    const body = source.slice(openBraceIndex + 1, closeBraceIndex);
    const properties = parseProperties(body);

    if (properties.length === 0) continue;

    const location = getLocation(source, index);

    shapes.push({
      kind: "type",
      name,
      filePath,
      properties,
      signature: buildSignature(properties),
      line: location.line,
      column: location.column,
    });
  }

  return shapes;
}



function findMatchingBrace(source: string, openBraceIndex: number): number {
  let depth = 0;

  for (let index = openBraceIndex; index < source.length; index += 1) {
    const char = source[index];

    if (char === "{") {
      depth += 1;
    }

    if (char === "}") {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}


function parseProperties(body: string): TypeShapeProperty[] {
  const properties: TypeShapeProperty[] = [];
  const re = /^[ \t]*([A-Za-z_$][\w$]*)[ \t]*(\?)?[ \t]*:[ \t]*([^;\n,]+)[ \t]*[;\n,]?/gm;

  for (const match of body.matchAll(re)) {
    const name = match[1];
    const optional = match[2] === "?";
    const rawType = normalizeType(match[3] ?? "");

    if (!name || !rawType) continue;

    properties.push({
      name,
      optional,
      rawType,
    });
  }

  return properties.sort((left, right) => left.name.localeCompare(right.name));
}

function buildSignature(properties: TypeShapeProperty[]): string {
  return properties
    .map((property) => `${property.name}${property.optional ? "?" : ""}:${property.rawType}`)
    .join("|");
}

function normalizeType(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/\s*\|\s*/g, "|")
    .replace(/\s*&\s*/g, "&")
    .trim();
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function getLocation(source: string, index: number): { line: number; column: number } {
  const before = source.slice(0, index);
  const lines = before.split(/\r?\n/);

  return {
    line: lines.length,
    column: lines[lines.length - 1]?.length ?? 0,
  };
}
