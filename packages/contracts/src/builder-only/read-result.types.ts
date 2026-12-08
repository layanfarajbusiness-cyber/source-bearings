/**
 * Shapes shared by every Builder Only read.
 */

/**
 * Whether a count can be trusted. `PARTIAL` and `UNAVAILABLE` must never be
 * rendered as `0`: a failed or incomplete analysis is not a clean result.
 */
export type CountState = 'KNOWN' | 'PARTIAL' | 'UNAVAILABLE';

/**
 * Every read is either data or a named unavailability. A rejected or failed
 * read is never collapsed into an empty success.
 */
export type ReadResult<T> =
  | { status: 'OK'; data: T }
  | {
      status: 'UNAVAILABLE';
      /** Safe error code, shown with the correlation reference. */
      code: string;
      message: string;
      correlationId?: string;
      /** True when previously loaded data remains valid to display. */
      previousDataValid?: boolean;
    };
