// Detection of Git LFS pointer files.
//
// When a repository uses Git LFS, large assets are replaced on checkout by a
// tiny text "pointer" file with a fixed format:
//
//   version https://git-lfs.github.com/spec/v1
//   oid sha256:<64 hex chars>
//   size <bytes>
//
// These stand in for binary assets and must not be parsed as source. A pointer
// can carry any extension (logo.png, model.bin, data.ts), so detection is
// content-based and extension-agnostic.

const LFS_VERSION_LINE = "version https://git-lfs.github.com/spec/v1";
const OID_LINE = /^oid sha256:[0-9a-f]{64}$/;
const SIZE_LINE = /^size [0-9]+$/;

// Pointer files are always small; anything larger is real content.
const MAX_POINTER_BYTES = 1024;

export function isGitLfsPointer(source: string): boolean {
  const text = String(source ?? "");

  if (text.length === 0 || text.length > MAX_POINTER_BYTES) {
    return false;
  }

  const lines = text
    .replace(/^﻿/, "")
    .split(/\r?\n/)
    .filter((line) => line.length > 0);

  if (lines.length < 3) {
    return false;
  }

  // The spec requires the version line first.
  if (lines[0] !== LFS_VERSION_LINE) {
    return false;
  }

  const hasOid = lines.some((line) => OID_LINE.test(line));
  const hasSize = lines.some((line) => SIZE_LINE.test(line));

  return hasOid && hasSize;
}
