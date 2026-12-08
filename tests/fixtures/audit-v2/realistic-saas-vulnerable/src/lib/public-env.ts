export const publicStripeSecret = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;
export const publicSupabaseServiceRole =
  process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;

export function getPublicSecretConfig() {
  return {
    stripeSecret: publicStripeSecret,
    serviceRole: publicSupabaseServiceRole,
  };
}
