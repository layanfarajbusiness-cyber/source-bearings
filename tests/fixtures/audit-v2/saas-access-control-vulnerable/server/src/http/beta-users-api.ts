export async function handleBetaUserRequest(request, response, store) {
  const received = request.headers["x-procli-admin-secret"];
  const expected = process.env.PROCLI_ADMIN_SECRET;

  if (received !== expected) {
    return sendError(response, 401, "Unauthorized beta onboarding request.");
  }

  await verifyApiKey({
    authorizationHeader: request.headers.authorization,
    store,
  });

  return createBetaUserWithApiKey({
    email: "new-user@example.com",
    store,
  });
}
