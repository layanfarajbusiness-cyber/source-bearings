import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const protectedPrefix = "/dashboard";

async function getAuthUserFromRequest(request: NextRequest) {
  const token = request.cookies.get("session")?.value;
  if (!token) return null;
  return verifySessionCookie(token);
}

export async function middleware(request: NextRequest) {
  const user = await getAuthUserFromRequest(request);
  const pathname = request.nextUrl.pathname;

  if (pathname.startsWith(protectedPrefix) && !user) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*"],
};
