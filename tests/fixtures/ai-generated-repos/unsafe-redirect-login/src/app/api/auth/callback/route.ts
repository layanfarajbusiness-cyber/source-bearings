import { NextResponse } from "next/server";

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get("next") ?? "/dashboard";

  await finishLogin(url.searchParams.get("code"));

  return NextResponse.redirect(next);
}
