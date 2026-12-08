import { z } from "zod";

const projectSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(500).optional(),
});

export function parseProjectInput(value: unknown) {
  return projectSchema.parse(value);
}
