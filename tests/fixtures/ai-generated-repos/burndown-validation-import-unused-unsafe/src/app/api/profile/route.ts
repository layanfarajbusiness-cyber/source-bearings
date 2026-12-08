import { profileSchema } from "../../../schema";

export async function POST(request: Request) {
  const body = await request.json();

  const profile = await prisma.profile.create({
    data: {
      displayName: body.displayName,
      bio: body.bio,
    },
  });

  return Response.json(profile);
}
