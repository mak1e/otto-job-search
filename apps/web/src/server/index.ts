import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as schema from "../db/schema";
import { createApp } from "./app";
import type { OttoEnv } from "./env";

export { ApplyWorkflow } from "./workflows/apply-workflow";

const app = createApp();

export default {
  async fetch(request: Request, env: OttoEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
      return app.fetch(request, env, ctx);
    }
    return env.ASSETS.fetch(request);
  },

  /**
   * Cloudflare Email Routing handler for `track+<token>@otto.ninearmy.com`.
   * Lets Gmail, Microsoft Outlook, and Apple iCloud users forward interview/rejection
   * emails into their tracker without needing restricted OAuth scopes or Google CASA audits.
   */
  async email(message: ForwardableEmailMessage, env: OttoEnv): Promise<void> {
    const match = message.to.match(/^track\+([a-f0-9]{16,64})@/i);
    const token = match?.[1];
    if (!token) {
      message.setReject("Invalid Otto tracking address.");
      return;
    }

    const db = drizzle(env.DB, { schema });
    const rows = await db
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(eq(schema.users.inboundEmailToken, token))
      .limit(1);

    if (!rows[0]) {
      message.setReject("Unknown Otto tracking token.");
      return;
    }

    // Store raw MIME bounded snippet in R2 for user-approved reply-watch classification (never auto-mutates tracker)
    const r2Key = `users/${rows[0].id}/inbound-email/${crypto.randomUUID()}.eml`;
    await env.FILES.put(r2Key, message.raw, {
      customMetadata: {
        from: message.from,
        subject: message.headers.get("subject") ?? "",
        receivedAt: new Date().toISOString(),
      },
    });

    console.log(
      JSON.stringify({
        message: "inbound_status_email_archived",
        userId: rows[0].id,
        r2Key,
      }),
    );
  },
} satisfies ExportedHandler<OttoEnv>;
