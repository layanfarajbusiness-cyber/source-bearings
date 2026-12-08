// Secure fixture:
// This is a server-only style data-access module.
// It contains no real Supabase dependency and no real key.
// It exists to prove that server-side privileged code is safe when it is NOT
// imported by client components.

export const supabaseServer = createServerClient({
  url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://localhost:54321",
  serviceRoleKey:
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? "fixture-only-not-a-real-key",
});

export async function getPostForOwner(input: {
  postId: string;
  ownerId: string;
}) {
  return supabaseServer
    .from("posts")
    .select("*")
    .eq("id", input.postId)
    .eq("owner_id", input.ownerId)
    .single();
}

export async function updatePostForOwner(input: {
  postId: string;
  ownerId: string;
  title: string;
  content: string;
  published: boolean;
}) {
  return supabaseServer
    .from("posts")
    .update({
      title: input.title,
      content: input.content,
      published: input.published,
    })
    .eq("id", input.postId)
    .eq("owner_id", input.ownerId);
}

export async function deletePostForOwner(input: {
  postId: string;
  ownerId: string;
}) {
  return supabaseServer
    .from("posts")
    .delete()
    .eq("id", input.postId)
    .eq("owner_id", input.ownerId);
}

function createServerClient(_input: { url: string; serviceRoleKey: string }) {
  return {
    from: (_table: string) => ({
      select: (_columns: string) => ({
        eq: (_column: string, _value: string) => ({
          eq: (_secondColumn: string, _secondValue: string) => ({
            single: async () => ({
              id: "post_123",
              title: "Secure post",
              owner_id: "user_123",
            }),
          }),
        }),
      }),
      update: (_data: unknown) => ({
        eq: (_column: string, _value: string) => ({
          eq: async (_secondColumn: string, _secondValue: string) => ({
            ok: true,
          }),
        }),
      }),
      delete: () => ({
        eq: (_column: string, _value: string) => ({
          eq: async (_secondColumn: string, _secondValue: string) => ({
            ok: true,
          }),
        }),
      }),
    }),
  };
}
