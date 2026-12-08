import { NextResponse } from "next/server";

const allowedHosts = ["app.example.com", "dashboard.example.com"];

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get("next") ?? "/dashboard";
  const redirectUrl = new URL(next, req.url);

  if (allowedHosts.includes(redirectUrl.hostname)) {
    return NextResponse.redirect(redirectUrl.toString());
  }

  return NextResponse.redirect("/dashboard");
}
