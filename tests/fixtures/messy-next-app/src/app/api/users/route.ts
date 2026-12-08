import { db } from "@/lib/db";

export async function POST(request: Request) {
  const body = await request.json();

  const user = await db.user.create({
    data: {
      name: body.name,
      email: body.email,
      role: body.role
    }
  });

  return Response.json(user);
}

export async function GET() {
  const users = await db.user.findMany();
  return Response.json(users);
}
