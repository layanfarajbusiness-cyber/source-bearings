import { NextResponse } from "next/server";

export async function POST(request: Request) {
  const body = await request.json();

  // Intentionally vulnerable fixture:
  // admin action trusts client-provided role without server-side authorization.
  if (body.role === "admin") {
    return NextResponse.json({
      ok: true,
      secret: process.env.SUPABASE_SERVICE_ROLE_KEY,
    });
  }

  return NextResponse.json({ ok: false }, { status: 403 });
}
