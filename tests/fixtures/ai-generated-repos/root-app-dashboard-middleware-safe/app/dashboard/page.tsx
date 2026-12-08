export default async function DashboardPage() {
  const invoices = await db.invoice.findMany();

  return <main>{invoices.length} invoices</main>;
}
