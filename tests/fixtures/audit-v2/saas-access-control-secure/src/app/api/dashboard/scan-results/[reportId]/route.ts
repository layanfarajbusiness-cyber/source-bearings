export async function GET(_request: Request, context: { params: { reportId: string } }) {
  try {
    const { userId } = await auth();
    const report = await getReportForUser({
      userId,
      reportId: context.params.reportId,
    });

    if (!report) {
      return Response.json({ error: "Report not found" }, { status: 404 });
    }

    return Response.json({ report: toSafeReport(report) });
  } catch (error) {
    console.error("Scan result route failed", error);
    return Response.json(
      { error: "Scan result is not available right now." },
      { status: 500 },
    );
  }
}
