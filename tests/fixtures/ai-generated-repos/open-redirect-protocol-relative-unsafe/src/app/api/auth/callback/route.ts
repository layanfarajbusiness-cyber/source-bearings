import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get("next") ?? "/dashboard";

  if (next.startsWith("/")) {
    return NextResponse.redirect(next);
  }

  return NextResponse.redirect("/dashboard");
}
