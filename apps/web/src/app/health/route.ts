export function GET(): Response {
  return Response.json({ status: 'ok', service: 'procli-web' }, { status: 200 });
}
