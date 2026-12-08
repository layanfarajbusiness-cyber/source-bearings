import { normalizePath } from "./path-utils";

export type SourceLike = {
  source?: string;
  content?: string;
  filePath?: string;
  relativePath?: string;
  path?: string;
};

export function sourceOf(file: SourceLike | undefined): string {
  if (typeof file?.source === "string") {
    return file.source;
  }

  if (typeof file?.content === "string") {
    return file.content;
  }

  return "";
}

export function pathOf(file: SourceLike | undefined): string {
  if (typeof file?.relativePath === "string") {
    return normalizePath(file.relativePath);
  }

  if (typeof file?.filePath === "string") {
    return normalizePath(file.filePath);
  }

  if (typeof file?.path === "string") {
    return normalizePath(file.path);
  }

  return "";
}


export function optionalSourceOf(file: SourceLike | undefined): string | undefined {
  const source = sourceOf(file);

  return source.length > 0 ? source : undefined;
}

export function optionalPathOf(file: SourceLike | undefined): string | undefined {
  const filePath = pathOf(file);

  return filePath.length > 0 ? filePath : undefined;
}
