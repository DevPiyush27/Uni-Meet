import { z } from "zod";

export const AppEnvSchema = z.enum(["dev", "staging", "prod"]);
export type AppEnv = z.infer<typeof AppEnvSchema>;

export const PublicMobileEnvSchema = z.object({
  EXPO_PUBLIC_ENV: AppEnvSchema.default("dev"),
  EXPO_PUBLIC_SUPABASE_URL: z.string().url(),
  EXPO_PUBLIC_SUPABASE_ANON_KEY: z.string().min(10),
  EXPO_PUBLIC_SENTRY_DSN: z.string().url().optional().or(z.literal("")),
  EXPO_PUBLIC_POSTHOG_KEY: z.string().optional().or(z.literal("")),
  EXPO_PUBLIC_POSTHOG_HOST: z.string().url().optional().or(z.literal("")),
});

export type PublicMobileEnv = z.infer<typeof PublicMobileEnvSchema>;

/**
 * Guards against accidentally bundling server-only secrets into mobile EXPO_PUBLIC_* keys.
 */
export function assertNoForbiddenPublicKeys(envObj: Record<string, string | undefined>): void {
  const forbiddenFragments = ["SERVICE_ROLE", "SECRET", "PRIVATE_KEY", "DB_PASSWORD", "SMTP_PASS"];
  for (const key of Object.keys(envObj)) {
    if (!key.startsWith("EXPO_PUBLIC_")) continue;
    const upper = key.toUpperCase();
    for (const frag of forbiddenFragments) {
      if (upper.includes(frag)) {
        throw new Error(`Forbidden secret-like EXPO_PUBLIC_ env key detected: ${key}`);
      }
    }
  }
}
