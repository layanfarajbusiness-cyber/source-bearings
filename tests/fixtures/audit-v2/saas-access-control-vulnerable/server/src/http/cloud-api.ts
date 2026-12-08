export async function handleApiKeyScan(request, response, store) {
  await verifyApiKey({
    authorizationHeader: request.headers.authorization,
    store,
  });

  const body = JSON.parse(await readRequestBodyWithLimit(request));
  const rootPath = body.project.rootPath;

  const result = await runCloudAnalysisOnServer({
    command: "audit",
    request: {
      project: { rootPath },
      files: [],
    },
  });

  return sendJson(response, 200, result);
}
