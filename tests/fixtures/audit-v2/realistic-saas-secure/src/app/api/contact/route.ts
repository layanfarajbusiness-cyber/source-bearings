import { z } from "zod";

const contactSchema = z.object({
  email: z.string().email(),
  subject: z.string().min(1).max(120),
  message: z.string().min(1).max(2000),
});

export async function POST(req: Request) {
  const allowed = await checkRateLimit(req);

  if (!allowed) {
    return Response.json({ error: "Too many requests" }, { status: 429 });
  }

  try {
    const body = await req.json();
    const input = contactSchema.parse(body);

    await resend.emails.send({
      to: input.email,
      subject: input.subject,
      html: input.message,
    });

    return Response.json({ ok: true });
  } catch {
    return Response.json({ error: "Unable to send message" }, { status: 400 });
  }
}
