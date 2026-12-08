export default async function DashboardPage() {
  const invoices = await db.invoice.findMany();
  const subscriptions = await db.subscription.findMany();

  return <main>{invoices.length + subscriptions.length}</main>;
}
