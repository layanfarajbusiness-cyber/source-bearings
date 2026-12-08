import type { FileContext } from "../../context/file-context";
import type { CrossFileDetector } from "./cross-file-rule-types";
import * as h from "./cross-file-legacy-helpers";

export const x008DuplicateValidationSchemas: CrossFileDetector = {
    id: "X-008",
    name: "Duplicate validation schemas across API routes",
    detect(context) {
      const groups = new Map<string, FileContext[]>();

      for (const file of h.activeFiles(context)) {
        const filePath = h.pathOf(file);
        const source = h.sourceOf(file);

        if (!file.isApiFile && !/\/api\/.*\/route\.(ts|js)$/i.test(filePath)) continue;

        for (const match of source.matchAll(/z\.object\s*\(\s*\{([\s\S]*?)\}\s*\)/g)) {
          const key = h.normalizeSnippet(match[1]);
          const list = groups.get(key) ?? [];
          list.push(file);
          groups.set(key, list);
        }
      }

      return [...groups.values()].flatMap((files) => {
        if (files.length < 2) return [];

        return [
          h.createFinding({
            ruleId: "X-008",
            filePath: h.pathOf(files[0]),
            source: h.sourceOf(files[0]),
            token: "z.object",
            title: "Duplicate validation schema across API routes",
            message:
              "The same Zod validation schema appears in multiple API routes. Duplicated validation logic can drift and weaken contract consistency.",
            recommendation:
              "Move the schema into a shared validation module and import it from each route.",
            relatedFiles: files.map(h.pathOf),
          }),
        ];
      });
    },
  };
