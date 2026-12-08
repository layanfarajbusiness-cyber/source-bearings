import type { FileContext } from "../../../context/file-context";
import {
  buildQualityImportGraph,
  type ImportGraph,
} from "../../../project-model/import-graph";

export type CrossFileProjectModelInput = {
  files?: FileContext[];
  includeGenerated?: boolean;
  includeIgnored?: boolean;
};

export type CrossFileProjectModel = {
  files: FileContext[];
  graph: ImportGraph;
};

export function buildCrossFileProjectModel(
  input: CrossFileProjectModelInput = {},
): CrossFileProjectModel {
  const files = normalizeFiles(input.files ?? []);

  return {
    files,
    graph: buildQualityImportGraph({
      files,
      options: {
        includeGenerated: input.includeGenerated === true,
        includeIgnored: input.includeIgnored === true,
      },
    }),
  };
}

function normalizeFiles(files: FileContext[]): FileContext[] {
  return files.filter((file) => {
    if (!file) return false;
    const path = file.relativePath ?? file.filePath;
    return typeof path === "string" && path.trim().length > 0;
  });
}
