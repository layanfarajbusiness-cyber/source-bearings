"use client";

type AdminPanelProps = {
  currentUserRole: "user" | "admin";
};

export function AdminPanel({ currentUserRole }: AdminPanelProps) {
  // Secure pattern:
  // - No Supabase admin/service-role client is imported into the browser.
  // - No server secret is reachable from this client component.
  // - The UI only calls safe server endpoints.
  // - Real authorization must still happen server-side inside those endpoints.

  if (currentUserRole !== "admin") {
    return (
      <section>
        <h1>Access restricted</h1>
        <p>You do not have permission to view this panel.</p>
      </section>
    );
  }

  async function loadUsers() {
    const response = await fetch("/api/admin/users", {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
    });

    if (!response.ok) {
      throw new Error("Failed to load users");
    }

    return response.json();
  }

  async function promoteUser(userId: string) {
    const response = await fetch("/api/admin/users/promote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        userId,
      }),
    });

    if (!response.ok) {
      throw new Error("Failed to promote user");
    }

    return response.json();
  }

  return (
    <section>
      <h1>Admin Panel</h1>

      <button type="button" onClick={() => void loadUsers()}>
        Load users
      </button>

      <button type="button" onClick={() => void promoteUser("user_123")}>
        Promote user
      </button>
    </section>
  );
}