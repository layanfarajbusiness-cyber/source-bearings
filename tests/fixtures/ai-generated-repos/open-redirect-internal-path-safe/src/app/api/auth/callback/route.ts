import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get("next") ?? "/dashboard";

  if (
    next.startsWith("/") &&
    !next.startsWith("//") &&
    !next.includes("\\") &&
    !/%2f|%5c/i.test(next) &&
    !/^[a-z][a-z0-9+.-]*:/i.test(next)
  ) {
    return NextResponse.redirect(next);
  }

  return NextResponse.redirect("/dashboard");
}
