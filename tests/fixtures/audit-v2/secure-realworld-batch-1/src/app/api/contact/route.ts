import { enforceRateLimit } from "../../../lib/security/rate-limit";
import { contactSchema } from "../../../lib/validation/project";

export async function POST(req: Request) {
  await enforceRateLimit("contact");

  const input = contactSchema.parse(await req.json());

  try {
    await resend.emails.send({
      to: "support@example.com",
      subject: input.subject,
      html: input.message,
      reply_to: input.email,
    });

    return Response.json({ ok: true });
  } catch (error) {
    console.error("Contact email failed", { reason: "internal_send_error" });
    return Response.json({ error: "Unable to send message" }, { status: 500 });
  }
}
