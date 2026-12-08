import { verifyOnboardingAdminSecret } from "../auth/verify-admin-secret";

export async function handleBetaUserRequest(request, response, store) {
  verifyOnboardingAdminSecret(request.headers["x-procli-onboarding-secret"]);

  return createBetaUserWithApiKey({
    email: "new-user@example.com",
    store,
  });
}
