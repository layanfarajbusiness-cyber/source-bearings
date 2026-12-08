"use client";

import { supabaseAdmin } from "../lib/supabase-admin";

export function AdminPanel() {
  async function loadUsers() {
    return supabaseAdmin.from("users").select("*");
  }

  return <button onClick={loadUsers}>Load users</button>;
}
