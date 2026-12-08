"use server";

import { auth } from "@clerk/nextjs/server";
import { z } from "zod";

const projectSchema = z.object({
  name: z.string().min(1),
});

export async function createProject(input: unknown) {
  const { userId } = auth();

  if (!userId) {
    throw new Error("Unauthorized");
  }

  const parsed = projectSchema.parse(input);

  return db.project.create({
    data: {
      name: parsed.name,
      userId,
    },
  });
}
