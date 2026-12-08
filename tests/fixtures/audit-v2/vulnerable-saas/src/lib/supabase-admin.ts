import { createClient } from "@supabase/supabase-js";

// Vulnerability: this file creates a Supabase admin client using the service role key.
// Because this module is imported by a client component, P15-V2 should detect
// that the service role is reachable through the client import graph.
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
);

export async function listAllUsers() {
  return supabaseAdmin.from("users").select("*");
}

export async function deleteAnyUser(userId: string) {
  return supabaseAdmin.from("users").delete().eq("id", userId);
}

export async function promoteUserToAdmin(userId: string) {
  return supabaseAdmin
    .from("users")
    .update({
      role: "admin",
    })
    .eq("id", userId);
}