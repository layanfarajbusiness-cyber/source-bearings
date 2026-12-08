const profileSchema = z.object({
  displayName: z.string().min(1),
  bio: z.string().max(200),
});

export async function POST(request: Request) {
  await requireAuth();
  const body = await request.json();
  const parsed = profileSchema.parse(body);

  const profile = await prisma.profile.create({
    data: parsed,
  });

  return Response.json(profile);
}
