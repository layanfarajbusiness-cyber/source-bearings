export async function GET() {
  try {
    const report = await loadPrivateReport();

    return Response.json(report);
  } catch (error) {
    return Response.json(
      {
        error,
      },
      {
        status: 500,
      },
    );
  }
}
