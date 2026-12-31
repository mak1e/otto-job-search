import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import type { OAuthProviderId } from "../shared/domain";
import type { OttoEnv } from "./env";

function randomTokenHex(bytes: number): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function listEnabledOAuthProviders(env: OttoEnv): OAuthProviderId[] {
  const providers: OAuthProviderId[] = [];
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) providers.push("google");
  if (env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) providers.push("microsoft");
  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) providers.push("apple");
  if (env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET) providers.push("linkedin");
  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) providers.push("github");
  return providers;
}

/**
 * Instantiates Better Auth per request (zero module-level mutable state per
 * Cloudflare Workers isolate safety rules) backed by Cloudflare D1 + Drizzle ORM.
 */
export function createAuth(env: OttoEnv) {
  const db = drizzle(env.DB, { schema });
  const isHttps = env.APP_URL.startsWith("https://");

  const socialProviders: Record<string, Record<string, unknown>> = {};

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) {
    socialProviders.google = {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      // Minimal frictionless login scope; email status tracking uses Cloudflare Email Routing
      // instead of restricted gmail.readonly scopes (avoids Google CASA audit cost).
      scope: ["openid", "email", "profile"],
    };
  }

  if (env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET) {
    socialProviders.microsoft = {
      clientId: env.MICROSOFT_CLIENT_ID,
      clientSecret: env.MICROSOFT_CLIENT_SECRET,
      tenantId: "common",
    };
  }

  if (env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET) {
    socialProviders.apple = {
      clientId: env.APPLE_CLIENT_ID,
      clientSecret: env.APPLE_CLIENT_SECRET,
    };
  }

  if (env.LINKEDIN_CLIENT_ID && env.LINKEDIN_CLIENT_SECRET) {
    socialProviders.linkedin = {
      clientId: env.LINKEDIN_CLIENT_ID,
      clientSecret: env.LINKEDIN_CLIENT_SECRET,
    };
  }

  if (env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET) {
    socialProviders.github = {
      clientId: env.GITHUB_CLIENT_ID,
      clientSecret: env.GITHUB_CLIENT_SECRET,
    };
  }

  return betterAuth({
    baseURL: env.APP_URL,
    secret: env.BETTER_AUTH_SECRET || "dev-only-insecure-secret-replace-in-prod-32chars",
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema: {
        user: schema.users,
        session: schema.sessions,
        account: schema.accounts,
        verification: schema.verifications,
      },
    }),
    user: {
      additionalFields: {
        planTier: {
          type: "string",
          defaultValue: "free",
          input: false,
        },
        inboundEmailToken: {
          type: "string",
          defaultValue: () => randomTokenHex(12),
          input: false,
        },
      },
    },
    account: {
      accountLinking: {
        enabled: true,
        // Safely merge multiple verified social profiles (Google + Microsoft + LinkedIn + Apple)
        // sharing the same verified email without creating duplicate accounts.
        trustedProviders: ["google", "microsoft", "apple", "linkedin", "github"],
      },
    },
    advanced: {
      useSecureCookies: isHttps,
      // Explicitly omit crossSubDomainCookies so dev.otto / uat.otto cookies never bleed into otto.ninearmy.com.
      crossSubDomainCookies: { enabled: false },
    },
    trustedOrigins: [
      env.APP_URL,
      "https://dev.otto.ninearmy.com",
      "https://uat.otto.ninearmy.com",
      "https://otto.ninearmy.com",
    ],
    socialProviders,
  });
}
