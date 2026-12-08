async function getUsers() {
  return db.user.findMany();
}

export default async function AdminUsersPage() {
  const users = await getUsers();

  return (
    <main>
      <h1>Admin users</h1>
      <pre>{JSON.stringify(users)}</pre>
    </main>
  );
}
