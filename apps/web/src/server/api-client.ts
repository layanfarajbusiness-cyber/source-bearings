import 'server-only';

import type { ReadResult } from '@procli/contracts';

import { previewEnabled, previewRequestHeaders } from './preview';

/**
 * Server-side reader for the Source Bearings API.
 *
 * Every read resolves to a `ReadResult`: either data, or a named
 * unavailability carrying a safe error code and correlation reference. A failed
 * read is never collapsed into an empty success, because an empty list and an
 * unreadable list mean very different things to someone reading what their
 * application contains.
 */

/** Where the API lives. Unset in local development until the API is running. */
function apiBaseUrl(): string | undefined {
  return process.env.PROCLI_API_URL?.replace(/\/$/, '') || undefined;
}

/** Opt-in sample data for design and demo work. Always labelled in the UI. */
export function fixturesEnabled(): boolean {
  return process.env.PROCLI_WEB_FIXTURES === '1';
}

/**
 * Credentials for a server-to-API call, from whichever authenticator is in use.
 *
 * The preview branch is taken on configuration alone, never as a fallback from
 * a failed Clerk lookup, and it is checked first — the same rule the API's
 * authenticator follows, for the same reason. Clerk is imported lazily so a
 * preview deployment does not have to hold a publishable key just to render.
 */
async function verifiedSessionHeaders(): Promise<Record<string, string>> {
  if (previewEnabled()) return previewRequestHeaders();

  const { auth } = await import('@clerk/nextjs/server');
  const session = await auth();
  const token = await session.getToken();
  return session.userId && token ? { authorization: `Bearer ${token}` } : {};
}

export interface ApiReadOptions {
  /** Forwarded so the server can build the correct role projection. */
  headers?: Record<string, string>;
  /** Seconds to cache the response. */
  revalidate?: number;
  signal?: AbortSignal;
}

interface ApiErrorBody {
  code?: string;
  message?: string;
  correlationId?: string;
}

/**
 * Pulls the named failure out of whichever envelope the API used.
 *
 * The API answers errors as `{ error: { code, message, correlationId } }`. The
 * read path used to look only at the top level, so every failure collapsed to
 * `HTTP_401` / `HTTP_403` and the actual reason — SESSION_INVALID,
 * WORKSPACE_NOT_AVAILABLE, and the rest — was discarded before it reached the
 * screen. Those codes are the whole point of the failure shape: they are what
 * lets a page say which thing went wrong instead of one apologetic sentence,
 * and losing them turned a one-glance diagnosis into a guess.
 *
 * Both shapes are accepted, because a bare `{ code }` is still a valid answer
 * and this should not become a second thing that can silently mismatch.
 */
function namedError(body: unknown): ApiErrorBody {
  if (typeof body !== 'object' || body === null) return {};
  const envelope = body as { error?: ApiErrorBody };
  return envelope.error ?? (body as ApiErrorBody);
}

/** Performs a typed GET against the API, mapping every failure to a safe code. */
export async function apiGet<T>(path: string, options: ApiReadOptions = {}): Promise<ReadResult<T>> {
  const base = apiBaseUrl();

  if (!base) {
    return {
      status: 'UNAVAILABLE',
      code: 'API_NOT_CONFIGURED',
      message: 'The Source Bearings API is not configured for this environment.',
    };
  }

  try {
    const response = await fetch(`${base}${path}`, {
      headers: { accept: 'application/json', ...options.headers, ...(await verifiedSessionHeaders()) },
      next: { revalidate: options.revalidate ?? 15 },
      signal: options.signal,
    });

    if (!response.ok) {
      const error = namedError(await response.json().catch(() => ({})));
      return {
        status: 'UNAVAILABLE',
        code: error.code ?? `HTTP_${response.status}`,
        message: error.message ?? 'This section could not be loaded.',
        correlationId: error.correlationId ?? response.headers.get('x-correlation-id') ?? undefined,
      };
    }

    return { status: 'OK', data: (await response.json()) as T };
  } catch (error) {
    return {
      status: 'UNAVAILABLE',
      code: 'API_UNREACHABLE',
      message: 'The Source Bearings API could not be reached.',
      correlationId: error instanceof Error ? undefined : undefined,
    };
  }
}

export interface ApiSendOptions extends Omit<ApiReadOptions, 'revalidate'> {
  method: 'POST' | 'DELETE' | 'PATCH';
  body?: unknown;
}

/**
 * Performs a write against the API.
 *
 * Never cached and never revalidated: a write is not a read, and a cached
 * "connect this repository" would either be replayed or silently skipped. The
 * failure shape is the same `ReadResult` the reads use, so a page renders
 * a failed write with the same components — including the named code, which is
 * what lets "GitHub is rate-limiting" and "that repository is not shared with
 * the app" produce different advice instead of one apologetic sentence.
 */
export async function apiSend<T>(
  path: string,
  options: ApiSendOptions,
): Promise<ReadResult<T>> {
  const base = apiBaseUrl();

  if (!base) {
    return {
      status: 'UNAVAILABLE',
      code: 'API_NOT_CONFIGURED',
      message: 'The Source Bearings API is not configured for this environment.',
    };
  }

  try {
    const response = await fetch(`${base}${path}`, {
      method: options.method,
      headers: {
        accept: 'application/json',
        ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...options.headers,
        ...(await verifiedSessionHeaders()),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: options.signal,
    });

    if (!response.ok) {
      const error = namedError(await response.json().catch(() => ({})));

      return {
        status: 'UNAVAILABLE',
        code: error.code ?? `HTTP_${response.status}`,
        message: error.message ?? 'This action could not be completed.',
        correlationId: error.correlationId ?? response.headers.get('x-correlation-id') ?? undefined,
      };
    }

    // 204 carries no body, and `response.json()` on an empty one throws.
    if (response.status === 204) return { status: 'OK', data: undefined as T };

    return { status: 'OK', data: (await response.json()) as T };
  } catch {
    return {
      status: 'UNAVAILABLE',
      code: 'API_UNREACHABLE',
      message: 'The Source Bearings API could not be reached, so nothing was changed.',
    };
  }
}
