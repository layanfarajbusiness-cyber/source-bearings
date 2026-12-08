export const profileSchema = z.object({
  displayName: z.string().min(1),
  bio: z.string().max(200),
});
