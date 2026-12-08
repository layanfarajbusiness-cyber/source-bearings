"use client";

import { elevatedClient } from "../../../lib/supabase-admin";

export function AdminClient() {
  return <button onClick={() => elevatedClient.from("users").select("*")}>Load</button>;
}
