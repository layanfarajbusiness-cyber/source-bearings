export function isInsideTypeOnlyBlock(lines: string[], index: number): boolean {
  let depth = 0;

  for (let i = index; i >= 0; i -= 1) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();

    if (/^(type|interface)\s+[A-Za-z_$][\w$]*/.test(trimmed)) {
      return true;
    }

    for (const char of line) {
      if (char === "}") depth -= 1;
      if (char === "{") depth += 1;
    }

    if (depth < -3) {
      return false;
    }

    if (
      /^(export\s+)?(function|const|let|var|class)\b/.test(trimmed) ||
      /^\s*return\s*\(/.test(line)
    ) {
      return false;
    }
  }

  return false;
}

export function isTypeOnlyLine(line: string): boolean {
  const trimmed = line.trim();

  return (
    /^(type|interface)\s+[A-Za-z_$][\w$]*/.test(trimmed) ||
    /^[A-Za-z_$][\w$]*\??:\s*[^=;,{]+[;,]?$/.test(trimmed) ||
    /^[A-Za-z_$][\w$]*\??:\s*\{/.test(trimmed)
  );
}
