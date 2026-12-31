/**
 * Extends the Wrangler-generated `Env` (from `worker-configuration.d.ts`) with
 * runtime-only secrets managed via `wrangler secret put` / `.dev.vars` so secrets
 * never appear in `wrangler.jsonc`.
 */
export interface OttoSecrets {
  readonly BETTER_AUTH_SECRET?: string;
  readonly GOOGLE_CLIENT_ID?: string;
  readonly GOOGLE_CLIENT_SECRET?: string;
  readonly MICROSOFT_CLIENT_ID?: string;
  readonly MICROSOFT_CLIENT_SECRET?: string;
  readonly APPLE_CLIENT_ID?: string;
  readonly APPLE_CLIENT_SECRET?: string;
  readonly LINKEDIN_CLIENT_ID?: string;
  readonly LINKEDIN_CLIENT_SECRET?: string;
  readonly GITHUB_CLIENT_ID?: string;
  readonly GITHUB_CLIENT_SECRET?: string;
  readonly CF_AIG_TOKEN?: string;
  readonly TURNSTILE_SITE_KEY?: string;
  readonly TURNSTILE_SECRET_KEY?: string;
  readonly CLOUD_RUN_SHARED_TOKEN?: string;
  readonly ADZUNA_APP_ID?: string;
  readonly ADZUNA_APP_KEY?: string;
  readonly TRADEME_CONSUMER_KEY?: string;
  readonly TRADEME_CONSUMER_SECRET?: string;
}

export type OttoEnv = Env & OttoSecrets;

export function isTruthyFlag(value: string | undefined): boolean {
  return value?.toLowerCase() === "true";
}

