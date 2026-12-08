import { NextResponse } from "next/server";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const callbackUrl = url.searchParams.get("callbackUrl") ?? "/dashboard";
  const targetUrl = new URL(callbackUrl, request.url);

  if (targetUrl.origin === new URL(request.url).origin) {
    return NextResponse.redirect(targetUrl);
  }

  return NextResponse.redirect(new URL("/dashboard", request.url));
}
