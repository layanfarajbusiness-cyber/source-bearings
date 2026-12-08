/**
 * The failure type every dashboard authentication path shares.
 *
 * It lives in its own module because both the Clerk path and the preview path
 * throw it, and the preview path is reached *from* the Clerk path's entry
 * point. Leaving the class where it was would make that a circular import.
 */
export class DashboardAuthError extends Error {
  constructor(readonly status: 401 | 403, readonly code: string, message: string) {
    super(message);
    this.name = 'DashboardAuthError';
  }
}
