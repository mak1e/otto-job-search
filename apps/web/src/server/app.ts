import { and, desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import * as schema from "../db/schema";
import {
  ApplicationStatusSchema,
  CandidateProfileInputSchema,
  EvaluateJobRequestSchema,
  MarketCodeSchema,
  type MarketCode,
  type SpendTier,
} from "../shared/domain";
import { describeRoutingMatrix } from "./ai/model-router";
import { createAuth, listEnabledOAuthProviders } from "./auth";
import { isTruthyFlag, type OttoEnv } from "./env";
import {
  classifySourceHost,
  evaluateAnzEligibilityGate,
  MARKET_PACKS,
} from "./markets/registry";
import { consumeQuota, getQuotaSnapshot, type PlanTier } from "./quotas";

export interface AuthedUser {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly planTier: PlanTier;
  readonly inboundEmailToken: string;
}

type AppVariables = {
  user: AuthedUser | null;
};

export function createApp() {
  const app = new Hono<{ Bindings: OttoEnv; Variables: AppVariables }>();

  app.onError((err, c) => {
    console.error(
      JSON.stringify({
        message: "unhandled_api_error",
        path: c.req.path,
        method: c.req.method,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return c.json({ error: "Internal server error" }, 500);
  });

  // Public health check for CI/CD smoke tests across dev, uat, and live
  app.get("/api/health", (c) => {
    return c.json({
      ok: true,
      service: "otto-web",
      environment: c.env.ENVIRONMENT,
      defaultMarket: c.env.DEFAULT_MARKET,
      timestamp: new Date().toISOString(),
    });
  });

  // Public bootstrap configuration for the frontend
  app.get("/api/config", (c) => {
    const supportedMarkets = c.env.SUPPORTED_MARKETS.split(",")
      .map((m) => m.trim())
      .filter((m): m is MarketCode => MarketCodeSchema.safeParse(m).success);

    const routerConfig = {
      defaultLocation: c.env.GCP_LOCATION,
      embedLocation: c.env.GCP_EMBED_LOCATION,
      enableVertexPartnerModels: isTruthyFlag(c.env.ENABLE_VERTEX_PARTNER_MODELS),
    };

    return c.json({
      environment: c.env.ENVIRONMENT,
      appUrl: c.env.APP_URL,
      defaultMarket: c.env.DEFAULT_MARKET,
      markets: supportedMarkets.map((code) => MARKET_PACKS[code]),
      oauthProviders: listEnabledOAuthProviders(c.env),
      turnstileSiteKey: c.env.TURNSTILE_SITE_KEY || null,
      aiRouting: describeRoutingMatrix(routerConfig),
      vertexPartnerModelsEnabled: routerConfig.enableVertexPartnerModels,
    });
  });

  // Better Auth routes (/api/auth/*)
  app.all("/api/auth/*", async (c) => {
    const auth = createAuth(c.env);
    return auth.handler(c.req.raw);
  });

  // Session extraction middleware for protected /api/me/* and /api/jobs/* endpoints
  app.use("/api/*", async (c, next) => {
    if (
      c.req.path === "/api/health" ||
      c.req.path === "/api/config" ||
      c.req.path.startsWith("/api/auth/")
    ) {
      await next();
      return;
    }

    const auth = createAuth(c.env);
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session?.user) {
      return c.json({ error: "Authentication required" }, 401);
    }

    const userRecord = session.user as Record<string, unknown>;
    const rawTier = userRecord.planTier;
    const planTier: PlanTier =
      rawTier === "pro" || rawTier === "admin" ? rawTier : "free";

    c.set("user", {
      id: session.user.id,
      email: session.user.email,
      name: session.user.name,
      planTier,
      inboundEmailToken:
        typeof userRecord.inboundEmailToken === "string" ? userRecord.inboundEmailToken : "",
    });

    await next();
  });

  // Current user + daily AI quota ledger + inbound email tracking address
  app.get("/api/me/quotas", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const db = drizzle(c.env.DB, { schema });
    const quotas = await getQuotaSnapshot({
      db,
      userId: user.id,
      planTier: user.planTier,
    });

    return c.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        planTier: user.planTier,
        inboundTrackingAddress: user.inboundEmailToken
          ? `track+${user.inboundEmailToken}@otto.ninearmy.com`
          : null,
      },
      quotas,
    });
  });

  // Candidate profile GET/PUT (multi-tenant D1, NZ/AU work rights, CV contact email separate from Apple relay)
  app.get("/api/me/profile", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const db = drizzle(c.env.DB, { schema });
    const rows = await db
      .select()
      .from(schema.candidateProfiles)
      .where(eq(schema.candidateProfiles.userId, user.id))
      .limit(1);

    return c.json({ profile: rows[0] ?? null });
  });

  app.put("/api/me/profile", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const body: unknown = await c.req.json();
    const parsed = CandidateProfileInputSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid profile payload", issues: parsed.error.issues }, 400);
    }

    const input = parsed.data;
    const db = drizzle(c.env.DB, { schema });
    const now = new Date();

    const record = {
      userId: user.id,
      displayName: input.displayName,
      cvContactEmail: input.cvContactEmail,
      location: input.location,
      primaryMarket: input.primaryMarket,
      locale: input.locale,
      workRights: input.workRights,
      workRightsNote: input.workRightsNote,
      preferredCvEngine: input.preferredCvEngine,
      preferredTemplate: input.preferredTemplate,
      spendTier: input.spendTier,
      salaryCurrency: input.salaryCurrency,
      salaryMinAnnual: input.salaryMinAnnual,
      includeSuperOrKiwiSaver: input.includeSuperOrKiwiSaver,
      languagesJson: JSON.stringify(input.languages),
      targetRolesJson: JSON.stringify(input.targetRoles),
      dealBreakersJson: JSON.stringify(input.dealBreakers),
      behavioralSummary: input.behavioralSummary,
      voiceDna: input.voiceDna,
      masterCvMarkdown: input.masterCvMarkdown,
      customHouseRules: input.customHouseRules,
      updatedAt: now,
    };

    await db
      .insert(schema.candidateProfiles)
      .values(record)
      .onConflictDoUpdate({
        target: schema.candidateProfiles.userId,
        set: record,
      });

    return c.json({ ok: true, profile: record });
  });

  // Evaluate a pasted job posting or URL (pre-checks quota, host trust, NZ/AU work-rights gate, starts durable Workflow)
  app.post("/api/jobs/evaluate", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const body: unknown = await c.req.json();
    const parsed = EvaluateJobRequestSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "Invalid job evaluation request", issues: parsed.error.issues }, 400);
    }

    const db = drizzle(c.env.DB, { schema });
    const quota = await consumeQuota({
      db,
      userId: user.id,
      planTier: user.planTier,
      action: "evaluate_job",
    });

    if (!quota.allowed) {
      return c.json(
        { error: `Daily evaluation quota reached (${quota.limit}/day for ${user.planTier} tier).` },
        429,
      );
    }

    const req = parsed.data;
    const hostInfo = req.sourceUrl
      ? classifySourceHost(req.sourceUrl)
      : { host: "pasted-text", trustClass: "unverified" as const };

    const profileRows = await db
      .select()
      .from(schema.candidateProfiles)
      .where(eq(schema.candidateProfiles.userId, user.id))
      .limit(1);
    const profile = profileRows[0];

    const eligibilityPreview = evaluateAnzEligibilityGate({
      postingText: req.rawPostingText ?? "",
      market: req.market,
      workRights: (profile?.workRights as Parameters<typeof evaluateAnzEligibilityGate>[0]["workRights"]) ?? "nz_citizen",
    });

    const now = new Date();
    const postingId = crypto.randomUUID();
    const applicationId = crypto.randomUUID();
    const canonicalKey = `manual-${postingId.slice(0, 12)}`;

    await db.insert(schema.jobPostings).values({
      id: postingId,
      userId: user.id,
      canonicalKey,
      market: req.market,
      portalSource: req.sourceUrl ? hostInfo.host : "manual_paste",
      company: "Pending Extraction",
      title: "Pending Extraction",
      sourceUrl: req.sourceUrl ?? null,
      hostTrustClass: hostInfo.trustClass,
      postingGuardVerdict: "queued",
      livenessStatus: req.sourceUrl ? "unknown" : "live",
      createdAt: now,
      updatedAt: now,
    });

    const spendTier = (req.spendTier ?? profile?.spendTier ?? c.env.SPEND_TIER_DEFAULT) as SpendTier;
    const cvEngine = (profile?.preferredCvEngine ?? "html_playwright") as
      | "html_playwright"
      | "latex_moderncv";

    const workflowInstance = await c.env.APPLY_WORKFLOW.create({
      params: {
        applicationId,
        userId: user.id,
        postingId,
        company: "Pending Extraction",
        role: "Pending Extraction",
        market: req.market,
        rawPostingText: req.rawPostingText ?? "",
        spendTier,
        cvEngine,
      },
    });

    await db.insert(schema.applications).values({
      id: applicationId,
      userId: user.id,
      postingId,
      workflowInstanceId: workflowInstance.id,
      company: "Pending Extraction",
      role: "Pending Extraction",
      market: req.market,
      status: "evaluated",
      cvEngine,
      createdAt: now,
      updatedAt: now,
    });

    return c.json(
      {
        applicationId,
        postingId,
        workflowInstanceId: workflowInstance.id,
        hostVerification: hostInfo,
        eligibilityPreview,
        quotaRemaining: quota.remaining,
      },
      202,
    );
  });

  // Pipeline list + status update (strictly scoped by authenticated userId)
  app.get("/api/applications", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const db = drizzle(c.env.DB, { schema });
    const rows = await db
      .select()
      .from(schema.applications)
      .where(eq(schema.applications.userId, user.id))
      .orderBy(desc(schema.applications.updatedAt))
      .limit(100);

    return c.json({ applications: rows });
  });

  app.patch("/api/applications/:id/status", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const body: unknown = await c.req.json();
    const statusParsed = ApplicationStatusSchema.safeParse(
      typeof body === "object" && body !== null ? (body as Record<string, unknown>).status : null,
    );
    if (!statusParsed.success) {
      return c.json({ error: "Invalid application status" }, 400);
    }

    const db = drizzle(c.env.DB, { schema });
    const id = c.req.param("id");
    await db
      .update(schema.applications)
      .set({ status: statusParsed.data, updatedAt: new Date() })
      .where(and(eq(schema.applications.id, id), eq(schema.applications.userId, user.id)));

    return c.json({ ok: true, id, status: statusParsed.data });
  });

  // Human-in-the-loop approval signal to resume ApplyWorkflow drafting step
  app.post("/api/applications/:id/approve", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const body = (await c.req.json()) as Record<string, unknown>;
    const approved = Boolean(body.approved);
    const db = drizzle(c.env.DB, { schema });

    const rows = await db
      .select()
      .from(schema.applications)
      .where(
        and(
          eq(schema.applications.id, c.req.param("id")),
          eq(schema.applications.userId, user.id),
        ),
      )
      .limit(1);

    const appRow = rows[0];
    if (!appRow?.workflowInstanceId) {
      return c.json({ error: "Application workflow not found" }, 404);
    }

    const instance = await c.env.APPLY_WORKFLOW.get(appRow.workflowInstanceId);
    await instance.sendEvent({
      type: "apply-approval",
      payload: { approved },
    });

    return c.json({ ok: true, approved, workflowInstanceId: appRow.workflowInstanceId });
  });

  // Privacy Act 2020 (NZ) & Australian Privacy Principles: self-service full account/data deletion
  app.delete("/api/me/account", async (c) => {
    const user = c.get("user");
    if (!user) return c.json({ error: "Unauthorized" }, 401);

    const db = drizzle(c.env.DB, { schema });
    // Delete R2 objects under users/{userId}/ before cascading D1 user deletion
    const prefix = `users/${user.id}/`;
    const listed = await c.env.FILES.list({ prefix });
    if (listed.objects.length > 0) {
      await c.env.FILES.delete(listed.objects.map((o) => o.key));
    }

    await db.delete(schema.users).where(eq(schema.users.id, user.id));
    return c.json({ ok: true, deleted: true });
  });

  return app;
}
