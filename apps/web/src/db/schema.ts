import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// --- Better Auth core tables (SQLite / Cloudflare D1) ---

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  planTier: text("plan_tier").notNull().default("free"), // free | pro | admin
  inboundEmailToken: text("inbound_email_token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
});

export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(), // google | microsoft | apple | linkedin | github
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

export const verifications = sqliteTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp" }),
  updatedAt: integer("updated_at", { mode: "timestamp" }),
});

// --- Otto multi-tenant candidate profile & unified career-ops / ai-job-search tables ---

export const candidateProfiles = sqliteTable("candidate_profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  displayName: text("display_name").notNull(),
  // Kept separate from users.email to handle Apple Hide-My-Email relay addresses.
  cvContactEmail: text("cv_contact_email").notNull(),
  location: text("location").notNull().default("Auckland, New Zealand"),
  primaryMarket: text("primary_market").notNull().default("NZ"),
  locale: text("locale").notNull().default("en-NZ"),
  workRights: text("work_rights").notNull().default("nz_citizen"),
  workRightsNote: text("work_rights_note").notNull().default(""),
  preferredCvEngine: text("preferred_cv_engine").notNull().default("html_playwright"),
  preferredTemplate: text("preferred_template").notNull().default("default"),
  spendTier: text("spend_tier").notNull().default("standard"),
  salaryCurrency: text("salary_currency").notNull().default("NZD"),
  salaryMinAnnual: integer("salary_min_annual"),
  includeSuperOrKiwiSaver: integer("include_super_or_kiwisaver", { mode: "boolean" })
    .notNull()
    .default(true),
  languagesJson: text("languages_json").notNull().default("[]"),
  targetRolesJson: text("target_roles_json").notNull().default("[]"),
  dealBreakersJson: text("deal_breakers_json").notNull().default("[]"),
  behavioralSummary: text("behavioral_summary").notNull().default(""),
  voiceDna: text("voice_dna").notNull().default(""),
  masterCvMarkdown: text("master_cv_markdown").notNull().default(""),
  customHouseRules: text("custom_house_rules").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
});

export const jobPostings = sqliteTable(
  "job_postings",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canonicalKey: text("canonical_key").notNull(),
    market: text("market").notNull().default("NZ"),
    portalSource: text("portal_source").notNull().default("manual"),
    atsVendor: text("ats_vendor"),
    company: text("company").notNull(),
    title: text("title").notNull(),
    location: text("location"),
    sourceUrl: text("source_url"),
    hostTrustClass: text("host_trust_class").notNull().default("unverified"), // portal | official_ats | unverified
    postingGuardVerdict: text("posting_guard_verdict").notNull().default("pending"),
    postingGuardCountsJson: text("posting_guard_counts_json").notNull().default("{}"),
    cleanedTextR2Key: text("cleaned_text_r2_key"),
    baselineHash: text("baseline_hash"),
    livenessStatus: text("liveness_status").notNull().default("unknown"), // live | expired | unreachable | unknown
    repostCount: integer("repost_count").notNull().default(0),
    postedDate: text("posted_date"),
    deadlineDate: text("deadline_date"),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("job_postings_user_key_uidx").on(t.userId, t.canonicalKey),
    index("job_postings_user_market_idx").on(t.userId, t.market),
  ],
);

export const jobEvaluations = sqliteTable(
  "job_evaluations",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postingId: text("posting_id")
      .notNull()
      .references(() => jobPostings.id, { onDelete: "cascade" }),
    overallScore100: integer("overall_score_100").notNull(),
    holisticScore5: real("holistic_score_5").notNull(),
    recommendation: text("recommendation").notNull(),
    eligibilityVerdict: text("eligibility_verdict").notNull(),
    languageVerdict: text("language_verdict").notNull(),
    evidenceTier: text("evidence_tier").notNull(),
    legitimacyTier: text("legitimacy_tier").notNull(),
    scorecardJson: text("scorecard_json").notNull(),
    spendTier: text("spend_tier").notNull(),
    modelUsed: text("model_used").notNull(),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("job_evaluations_user_posting_idx").on(t.userId, t.postingId)],
);

export const applications = sqliteTable(
  "applications",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    postingId: text("posting_id").references(() => jobPostings.id, { onDelete: "set null" }),
    evaluationId: text("evaluation_id").references(() => jobEvaluations.id, { onDelete: "set null" }),
    workflowInstanceId: text("workflow_instance_id"),
    company: text("company").notNull(),
    role: text("role").notNull(),
    market: text("market").notNull().default("NZ"),
    status: text("status").notNull().default("evaluated"),
    fitScore100: integer("fit_score_100"),
    holisticScore5: real("holistic_score_5"),
    cvEngine: text("cv_engine").notNull().default("html_playwright"),
    cvPdfR2Key: text("cv_pdf_r2_key"),
    cvSourceR2Key: text("cv_source_r2_key"),
    coverPdfR2Key: text("cover_pdf_r2_key"),
    coverSourceR2Key: text("cover_source_r2_key"),
    formAnswersJson: text("form_answers_json"),
    outreachDraftsJson: text("outreach_drafts_json"),
    roleChangeSnapshotsJson: text("role_change_snapshots_json"),
    offerCompJson: text("offer_comp_json"),
    nextFollowupAt: integer("next_followup_at", { mode: "timestamp" }),
    appliedAt: integer("applied_at", { mode: "timestamp" }),
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("applications_user_status_idx").on(t.userId, t.status)],
);

export const companyResearchCache = sqliteTable("company_research_cache", {
  normalizedCompany: text("normalized_company").primaryKey(),
  companyName: text("company_name").notNull(),
  market: text("market").notNull().default("NZ"),
  payloadJson: text("payload_json").notNull(),
  fetchedAt: integer("fetched_at", { mode: "timestamp" }).notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
});

export const storyBank = sqliteTable(
  "story_bank",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    tagsJson: text("tags_json").notNull().default("[]"),
    starReflectionJson: text("star_reflection_json").notNull(),
    provenanceSource: text("provenance_source").notNull().default("user_verified"), // cv | project | user_verified
    createdAt: integer("created_at", { mode: "timestamp" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [index("story_bank_user_idx").on(t.userId)],
);

export const usageQuotas = sqliteTable(
  "usage_quotas",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    periodKey: text("period_key").notNull(), // e.g. 2026-12-28 (daily) or 2026-12 (monthly)
    action: text("action").notNull(), // rank_batch | evaluate_job | apply_kit | chat_turn
    usedCount: integer("used_count").notNull().default(0),
    estimatedTokens: integer("estimated_tokens").notNull().default(0),
    updatedAt: integer("updated_at", { mode: "timestamp" }).notNull(),
  },
  (t) => [uniqueIndex("usage_quotas_user_period_action_uidx").on(t.userId, t.periodKey, t.action)],
);
