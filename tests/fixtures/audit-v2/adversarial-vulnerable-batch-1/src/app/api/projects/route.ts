const save = async (payload: any) => {
  return prisma.project.create({
    data: {
      name: payload.projectName,
      description: payload.description,
    },
  });
};

export async function POST(request: Request) {
  const incoming = await request.json();
  const normalized = {
    projectName: incoming.name,
    description: incoming.description,
  };

  return Response.json(await save(normalized));
}
