import { z } from "zod";

const contactSchema = z.object({
  email: z.string().email(),
  subject: z.string().min(1).max(120),
  message: z.string().min(1).max(2000),
});

export function parseContactInput(value: unknown) {
  return contactSchema.parse(value);
}
