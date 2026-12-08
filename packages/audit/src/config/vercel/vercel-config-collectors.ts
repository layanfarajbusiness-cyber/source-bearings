import type {
  VercelHeader,
  VercelHeaderRule,
  VercelRedirectRule,
  VercelRewriteRule,
} from "./vercel-config-types";

export function collectVercelHeaderRules(
  parsed: Record<string, unknown>,
  rawContent: string,
): VercelHeaderRule[] {
  const headersValue = parsed.headers;

  if (!Array.isArray(headersValue)) {
    return [];
  }

  return headersValue
    .filter(isRecord)
    .map((rule): VercelHeaderRule | null => {
      const source = stringOrUndefined(rule.source);
      const headers = Array.isArray(rule.headers) ? rule.headers : [];

      if (!source || headers.length === 0) {
        return null;
      }

      const parsedHeaders = headers
        .filter(isRecord)
        .map((header): VercelHeader | null => {
          const key = stringOrUndefined(header.key);
          const value = stringOrUndefined(header.value);

          if (!key || !value) {
            return null;
          }

          return { key, value };
        })
        .filter((header): header is VercelHeader => Boolean(header));

      if (parsedHeaders.length === 0) {
        return null;
      }

      return {
        source,
        headers: dedupeHeaders(parsedHeaders),
        line: findLineForText(rawContent, source),
        text: JSON.stringify(rule),
      };
    })
    .filter((rule): rule is VercelHeaderRule => Boolean(rule));
}

export function collectVercelRedirectRules(
  parsed: Record<string, unknown>,
  rawContent: string,
): VercelRedirectRule[] {
  const redirectsValue = parsed.redirects;

  if (!Array.isArray(redirectsValue)) {
    return [];
  }

  return redirectsValue
    .filter(isRecord)
    .map((rule): VercelRedirectRule | null => {
      const source = stringOrUndefined(rule.source);
      const destination = stringOrUndefined(rule.destination);

      if (!source || !destination) {
        return null;
      }

      return {
        source,
        destination,
        permanent:
          typeof rule.permanent === "boolean" ? rule.permanent : undefined,
        statusCode:
          typeof rule.statusCode === "number" ? rule.statusCode : undefined,
        line: findLineForText(rawContent, source),
        text: JSON.stringify(rule),
      };
    })
    .filter((rule): rule is VercelRedirectRule => Boolean(rule));
}

export function collectVercelRewriteRules(
  parsed: Record<string, unknown>,
  rawContent: string,
): VercelRewriteRule[] {
  const rewritesValue = parsed.rewrites;

  if (!Array.isArray(rewritesValue)) {
    return [];
  }

  return rewritesValue
    .filter(isRecord)
    .map((rule): VercelRewriteRule | null => {
      const source = stringOrUndefined(rule.source);
      const destination = stringOrUndefined(rule.destination);

      if (!source || !destination) {
        return null;
      }

      return {
        source,
        destination,
        line: findLineForText(rawContent, source),
        text: JSON.stringify(rule),
      };
    })
    .filter((rule): rule is VercelRewriteRule => Boolean(rule));
}

function dedupeHeaders(headers: VercelHeader[]): VercelHeader[] {
  const seen = new Set<string>();
  const result: VercelHeader[] = [];

  for (const header of headers) {
    const key = `${header.key.toLowerCase()}:${header.value}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(header);
  }

  return result;
}

export function findLineForText(content: string, text: string): number {
  const index = content.indexOf(text);

  if (index < 0) {
    return 1;
  }

  return content.slice(0, index).split(/\r?\n/).length;
}

export function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}
