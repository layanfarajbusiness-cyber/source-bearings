"use client";

import { supabaseAdmin } from "../lib/supabase-admin";

export function AdminPanel() {
  async function loadAllUsers() {
    // Vulnerability 1: client component imports a Supabase admin/service-role client.
    // P15-V2 should detect client boundary -> supabase-admin.ts.
    const users = await supabaseAdmin.from("users").select("*");

    return users;
  }

  async function deleteUser(userId: string) {
    // Vulnerability 2: privileged action initiated from client-reachable admin client.
    // This is intentionally unsafe fixture code.
    await supabaseAdmin.from("users").delete().eq("id", userId);
  }

  async function promoteUser(userId: string) {
    // Vulnerability 3: role mutation from browser-reachable code.
    await supabaseAdmin
      .from("users")
      .update({
        role: "admin",
      })
      .eq("id", userId);
  }

  return (
    <section>
      <h1>Admin Panel</h1>

      <button type="button" onClick={() => void loadAllUsers()}>
        Load all users
      </button>

      <button type="button" onClick={() => void promoteUser("user_123")}>
        Promote user
      </button>

      <button type="button" onClick={() => void deleteUser("user_123")}>
        Delete user
      </button>
    </section>
  );
}