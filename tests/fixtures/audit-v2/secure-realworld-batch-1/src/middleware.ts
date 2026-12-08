import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getAuthUserFromRequest } from "./lib/auth/session";

export async function middleware(req: NextRequest) {
  const privatePath =
    req.nextUrl.pathname.startsWith("/dashboard") ||
    req.nextUrl.pathname.startsWith("/billing");

  if (!privatePath) {
    return NextResponse.next();
  }

  const user = await getAuthUserFromRequest(req);

  if (!user) {
    return NextResponse.redirect(new URL("/login", req.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/dashboard/:path*", "/billing/:path*"],
};
