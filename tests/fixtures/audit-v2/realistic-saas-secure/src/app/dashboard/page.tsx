import { auth } from "@clerk/nextjs/server";
import { redirect } from "next/navigation";

export default async function DashboardPage() {
  const { userId } = auth();

  if (!userId) {
    redirect("/sign-in");
  }

  const invoices = await db.invoice.findMany({
    where: { userId },
  });

  const subscriptions = await db.subscription.findMany({
    where: { userId },
  });

  return <main>{invoices.length + subscriptions.length}</main>;
}
