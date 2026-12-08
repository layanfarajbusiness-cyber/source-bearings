export default async function DashboardPage() {
  const rows = await db.project.findMany();
  return <main>{rows.length} projects</main>;
}
