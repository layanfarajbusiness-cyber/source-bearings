export async function POST(req: Request) {
  const body = await req.json();

  try {
    await resend.emails.send({
      to: body.email,
      subject: body.subject,
      html: body.message,
    });

    console.log("contact payload", body, process.env.RESEND_API_KEY);

    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error });
  }
}
