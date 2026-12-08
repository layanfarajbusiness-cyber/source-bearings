const publicSecretName = "NEXT_PUBLIC_STRIPE_SECRET_KEY";
const publicServiceRoleName = "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY";

export const leakedStripeSecret = process.env[publicSecretName];
export const leakedServiceRole = process.env[publicServiceRoleName];

export function getBrowserVisibleSecrets() {
  return {
    stripe: leakedStripeSecret,
    serviceRole: leakedServiceRole,
  };
}

export const directPublicSecret = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;
