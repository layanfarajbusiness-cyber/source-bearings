export default async function DashboardPage() {
  const projects = await db.project.findMany({
    orderBy: { updatedAt: "desc" },
  });

  return (
    <main>
      <h1>Dashboard</h1>
      <pre>{JSON.stringify(projects)}</pre>
    </main>
  );
}
