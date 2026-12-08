import type { FileContext } from "../../context/file-context";
import type { CrossFileDetector } from "./cross-file-rule-types";
import * as h from "./cross-file-legacy-helpers";

export const x001DuplicateComponentDefinitions: CrossFileDetector = {
    id: "X-001",
    name: "Duplicate component definitions",
    detect(context) {
      const groups = new Map<string, FileContext[]>();

      for (const file of h.activeFiles(context)) {
        const source = h.sourceOf(file);
        for (const match of source.matchAll(/\bexport\s+function\s+([A-Z]\w*)\s*\(/g)) {
          const name = match[1];
          const list = groups.get(name) ?? [];
          list.push(file);
          groups.set(name, list);
        }
      }

      return [...groups.entries()].flatMap(([name, files]) => {
        if (files.length < 2) return [];

        return [
          h.createFinding({
            ruleId: "X-001",
            filePath: h.pathOf(files[0]),
            source: h.sourceOf(files[0]),
            token: name,
            title: `Duplicate component definition: ${name}`,
            message:
              `The component ${name} is defined in multiple files. This creates duplicated UI behavior and unclear ownership.`,
            recommendation:
              "Move the shared component to one reusable location or rename components that intentionally represent different concepts.",
            relatedFiles: files.map(h.pathOf),
          }),
        ];
      });
    },
  };
