/**
 * Environment definitions and data-residency guardrails.
 * Keep dev, staging, and prod strictly isolated across separate Supabase projects.
 */
export type AppEnvironment = "dev" | "staging" | "prod";

export interface EnvironmentSpec {
  readonly env: AppEnvironment;
  readonly expectedSupabaseRegion: "local" | "ap-south-1";
  readonly allowsTestSeed: boolean;
  readonly requiresPaidSupabasePlan: boolean;
}

export const ENVIRONMENTS: Record<AppEnvironment, EnvironmentSpec> = {
  dev: {
    env: "dev",
    expectedSupabaseRegion: "local",
    allowsTestSeed: true,
    requiresPaidSupabasePlan: false,
  },
  staging: {
    env: "staging",
    expectedSupabaseRegion: "ap-south-1",
    allowsTestSeed: false,
    requiresPaidSupabasePlan: true,
  },
  prod: {
    env: "prod",
    expectedSupabaseRegion: "ap-south-1",
    allowsTestSeed: false,
    requiresPaidSupabasePlan: true,
  },
} as const;
