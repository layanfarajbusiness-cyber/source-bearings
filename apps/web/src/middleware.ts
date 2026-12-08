import { NextResponse, type NextRequest } from 'next/server';
import { clerkMiddleware, createRouteMatcher } from '@clerk/nextjs/server';

import { demoMode } from './demo-mode';
import { PREVIEW_SESSION_COOKIE } from '@procli/contracts';

const PUBLIC_ROUTES = ['/', '/sign-in(.*)', '/sign-up(.*)', '/health', '/ready'];

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES);

/*
 * Preview mode replaces Clerk's middleware rather than wrapping it.
 *
 * The branch is resolved from an environment variable that Next inlines at
 * build time, so a preview build never loads Clerk's middleware at all — which
 * is what lets the deployment run without a publishable key.
 *
 * **This redirect is not the security boundary.** Middleware runs in the edge
 * runtime, where the Node crypto used to verify the session digest is not
 * available, so it can only check that a cookie is present. The real check is
 * `previewSessionActive()` in `server/preview.ts`, which every server-side API
 * call goes through: a forged cookie gets past this redirect and then reaches
 * an API that refuses it, so the pages render their ordinary "could not be
 * loaded" state with no data behind them. Treat this purely as the thing that
 * sends a signed-out browser somewhere useful.
 */
const PREVIEW = process.env.PROCLI_PREVIEW_MODE === '1';

function previewMiddleware(request: NextRequest): NextResponse {
  if (isPublicRoute(request)) return NextResponse.next();
  if (request.cookies.get(PREVIEW_SESSION_COOKIE)?.value) return NextResponse.next();

  const signIn = new URL('/sign-in', request.url);
  return NextResponse.redirect(signIn);
}

const workspaceMiddleware = PREVIEW
  ? previewMiddleware
  : clerkMiddleware(async (auth, request) => {
      if (!isPublicRoute(request)) await auth.protect({ unauthenticatedUrl: '/sign-in' });
    });

export default function middleware(...args: Parameters<typeof workspaceMiddleware>) {
  const [request] = args;
  if (!demoMode()) return workspaceMiddleware(...args);
  const pathname = request.nextUrl.pathname;
  if ((pathname === '/' || pathname === '/demo') && (request.method === 'GET' || request.method === 'HEAD')) {
    return NextResponse.next();
  }
  return new NextResponse(null, { status: 404 });
}

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
    '/(understand|settings|onboarding)(.*)',
    '/__clerk/(.*)',
  ],
};
