export async function GET(_request: Request, context: { params: { reportId: string } }) {
  try {
    const report = await loadReport(context.params.reportId);
    return Response.json(report);
  } catch (error) {
    return Response.json(
      {
        message: error.message,
        stack: error.stack,
      },
      { status: 500 },
    );
  }
}
