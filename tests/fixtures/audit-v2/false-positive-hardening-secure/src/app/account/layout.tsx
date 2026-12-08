import { requireAuth } from "../../lib/auth/session";

export default async function AccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await requireAuth();

  return <section>{children}</section>;
}
