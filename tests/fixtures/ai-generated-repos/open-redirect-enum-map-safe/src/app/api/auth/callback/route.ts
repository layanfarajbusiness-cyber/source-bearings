import { redirect } from "next/navigation";

const routes = {
  dashboard: "/dashboard",
  billing: "/settings/billing",
} as const;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const next = url.searchParams.get("next") ?? "dashboard";
  const target = routes[next as keyof typeof routes] ?? "/dashboard";

  redirect(target);
}
