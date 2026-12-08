/**
 * Archive ingestion guards.
 *
 * Everything here exists because a repository archive is attacker-controlled
 * input. Anyone who can get a repository connected can put anything they like
 * inside it, and a zip file is a format with several ways to lie about what it
 * contains.
 *
 * The guards are pure functions over entry metadata rather than a wrapper
 * around a zip library, for two reasons: they can be tested exhaustively
 * without building malicious archives on disk, and the same rules apply to any
 * archive format the system later accepts.
 *
 * Four attacks, four guards:
 *
 *  1. **The declared size is a lie.** A zip's central directory carries an
 *     uncompressed size that the *writer* chose. Checking it and then
 *     decompressing anyway means the check protected nothing — the classic zip
 *     bomb declares a few kilobytes and expands to gigabytes. So the declared
 *     size is a first filter only, and the bytes actually produced are checked
 *     again afterwards.
 *
 *  2. **The path escapes.** `../../etc/passwd`, an absolute path, or a Windows
 *     drive letter. Procli reads archives into memory rather than onto disk, so
 *     this is not immediately a write primitive — but the path travels into
 *     projections, exports and acceptance packs, where a path that appears to
 *     be somewhere it is not is a way to mislead a reviewer about what was
 *     inspected.
 *
 *  3. **The entry is not a file.** A symlink entry pointing at `/etc/passwd`
 *     turns any later extract-to-disk into an arbitrary read.
 *
 *  4. **There are simply too many.** Millions of tiny entries exhaust the
 *     process without any single one being large.
 */

/** Uncompressed bytes one entry may contribute. */
export const MAX_ENTRY_BYTES = 512 * 1024;

/** Uncompressed bytes the whole archive may contribute. */
export const MAX_TOTAL_BYTES = 64 * 1024 * 1024;

/** Entries an archive may contain before it is refused outright. */
export const MAX_ENTRY_COUNT = 200_000;

/**
 * Highest tolerated uncompressed:compressed ratio for a single entry.
 *
 * Ordinary source compresses somewhere under 10:1. A deliberate bomb is many
 * thousands to one, so 200 leaves a wide margin for genuinely repetitive files
 * — a large lockfile or a generated SQL dump — while still catching the attack.
 */
export const MAX_COMPRESSION_RATIO = 200;

export type ArchiveRejection =
  | 'path_traversal'
  | 'absolute_path'
  | 'path_too_long'
  | 'not_a_regular_file'
  | 'entry_too_large'
  | 'compression_ratio'
  | 'total_size'
  | 'entry_count';

/** Longest path accepted. Beyond this the path is not a real source file. */
const MAX_PATH_LENGTH = 1024;

/**
 * Whether a path stays inside the archive root.
 *
 * Checked on the normalized POSIX form after backslashes are folded, because a
 * zip written on Windows can carry `..\\..\\` and a check that only knows about
 * forward slashes would pass it through.
 */
export function isSafeArchivePath(rawPath: string): { safe: boolean; reason?: ArchiveRejection } {
  if (rawPath.length === 0 || rawPath.length > MAX_PATH_LENGTH) {
    return { safe: false, reason: 'path_too_long' };
  }

  // A NUL truncates the path in anything that later hands it to a C API, so the
  // part after it would be invisible to this check.
  if (rawPath.includes('\0')) return { safe: false, reason: 'path_traversal' };

  const normalized = rawPath.replace(/\\/g, '/');

  if (normalized.startsWith('/')) return { safe: false, reason: 'absolute_path' };
  // A drive letter or a UNC path is absolute on Windows even without a leading
  // slash.
  if (/^[a-zA-Z]:/.test(normalized)) return { safe: false, reason: 'absolute_path' };

  const segments = normalized.split('/');
  if (segments.some((segment) => segment === '..')) {
    return { safe: false, reason: 'path_traversal' };
  }

  return { safe: true };
}

export interface ArchiveEntryFacts {
  readonly path: string;
  /** Size the archive claims. Attacker-controlled; a first filter only. */
  readonly declaredBytes: number;
  /** Bytes on the wire for this entry, when the format reports it. */
  readonly compressedBytes?: number;
  readonly isDirectory: boolean;
  /**
   * Whether the entry is something other than a regular file.
   *
   * Symlinks are the case that matters: an entry that is a link to
   * `/etc/passwd` turns any later extract-to-disk into an arbitrary read.
   */
  readonly isSymlink?: boolean;
}

export interface EntryVerdict {
  readonly accepted: boolean;
  readonly reason?: ArchiveRejection;
}

/**
 * Checks one entry before it is decompressed.
 *
 * Cheap, so it runs on every entry. It cannot be the only check — see
 * `checkProducedBytes`, which runs after decompression on the bytes that were
 * actually produced.
 */
export function checkArchiveEntry(entry: ArchiveEntryFacts): EntryVerdict {
  if (entry.isSymlink) return { accepted: false, reason: 'not_a_regular_file' };

  const path = isSafeArchivePath(entry.path);
  if (!path.safe) return { accepted: false, reason: path.reason };

  if (entry.isDirectory) return { accepted: false };

  if (entry.declaredBytes > MAX_ENTRY_BYTES) {
    return { accepted: false, reason: 'entry_too_large' };
  }

  // A ratio check catches the bomb that declares an honest, enormous size —
  // the size filter above catches that one too, but only because our per-entry
  // cap is small. The ratio is what makes the guard independent of that cap.
  if (
    entry.compressedBytes !== undefined &&
    entry.compressedBytes > 0 &&
    entry.declaredBytes / entry.compressedBytes > MAX_COMPRESSION_RATIO
  ) {
    return { accepted: false, reason: 'compression_ratio' };
  }

  return { accepted: true };
}

/**
 * Checks the bytes decompression actually produced.
 *
 * This is the guard that matters, because it is the only one operating on a
 * number the archive did not choose. An entry that declared 4 KB and produced
 * 400 MB is stopped here, and only here.
 */
export function checkProducedBytes(input: {
  readonly producedBytes: number;
  readonly declaredBytes: number;
  readonly totalSoFar: number;
}): EntryVerdict {
  if (input.producedBytes > MAX_ENTRY_BYTES) {
    return { accepted: false, reason: 'entry_too_large' };
  }

  if (input.totalSoFar + input.producedBytes > MAX_TOTAL_BYTES) {
    return { accepted: false, reason: 'total_size' };
  }

  return { accepted: true };
}

/** Refuses an archive with an implausible number of entries before iterating. */
export function checkArchiveEntryCount(count: number): EntryVerdict {
  return count > MAX_ENTRY_COUNT
    ? { accepted: false, reason: 'entry_count' }
    : { accepted: true };
}

/**
 * A running tally of why entries were refused.
 *
 * Kept so a snapshot can say *what it could not read* rather than silently
 * presenting a partial tree as complete — the same honesty rule the extraction
 * pipeline follows.
 */
export class ArchiveRejectionLog {
  private readonly counts = new Map<ArchiveRejection, number>();

  record(reason: ArchiveRejection | undefined): void {
    if (!reason) return;
    this.counts.set(reason, (this.counts.get(reason) ?? 0) + 1);
  }

  get total(): number {
    let sum = 0;
    for (const count of this.counts.values()) sum += count;
    return sum;
  }

  /** Reasons and counts, stable-ordered so a snapshot digest is deterministic. */
  summary(): Readonly<Record<string, number>> {
    return Object.fromEntries([...this.counts.entries()].sort(([a], [b]) => a.localeCompare(b)));
  }
}
