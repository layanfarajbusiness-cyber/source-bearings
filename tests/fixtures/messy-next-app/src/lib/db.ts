export const db: any = {
  user: {
    create: async (input: any) => input.data,
    findMany: async () => []
  }
};

export function getUsersFromDatabase(): any[] {
  return [];
}
