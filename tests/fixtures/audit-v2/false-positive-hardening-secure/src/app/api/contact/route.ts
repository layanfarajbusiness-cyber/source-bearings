import { parseContactInput } from "../../../lib/validation/contact";
import { enforceRateLimit } from "../../../lib/security/rate-limit";

export async function POST(req: Request) {
  await enforceRateLimit("contact");

  try {
    const input = parseContactInput(await req.json());

    await resend.emails.send({
      to: "support@example.com",
      subject: input.subject,
      html: input.message,
      reply_to: input.email,
    });

    return Response.json({ ok: true });
  } catch (error) {
    console.error("Contact request failed", error);

    return Response.json(
      { error: "Unable to process contact request" },
      { status: 400 },
    );
  }
}
