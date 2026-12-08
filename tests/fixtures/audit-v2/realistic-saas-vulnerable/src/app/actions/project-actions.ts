"use server";

export async function createProject(input: { name: string }) {
  return db.project.create({
    data: {
      name: input.name,
    },
  });
}
