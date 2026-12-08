export async function handleApiKeyScan(request, response, store) {
  await verifyApiKey({
    authorizationHeader: request.headers.authorization,
    store,
  });

  const parsed = JSON.parse(await readRequestBodyWithLimit(request));

  if (!hasUploadedFiles(parsed)) {
    sendError(
      response,
      400,
      "Cloud scans require uploaded file content. Server filesystem paths are not accepted.",
    );
    return;
  }

  const uploadedRoot = await materializeUploadedFiles(parsed.files);
  const result = await runCloudAnalysisOnServer({
    command: "audit",
    request: {
      project: { rootPath: process.cwd() },
      files: parsed.files,
    },
  });

  await cleanupUploadedRoot(uploadedRoot);
  return sendJson(response, 200, toPublicAnalysisResponse(result));
}
