import { z } from "zod";

export const MarketCodeSchema = z.enum(["NZ", "AU", "GLOBAL"]);
export type MarketCode = z.infer<typeof MarketCodeSchema>;

export const WorkRightsStatusSchema = z.enum([
  "nz_citizen",
  "au_citizen",
  "nz_permanent_resident",
  "au_permanent_resident",
  "scv_444",
  "nz_aewv",
  "nz_open_work_visa",
  "au_482",
  "au_485",
  "requires_sponsorship",
]);
export type WorkRightsStatus = z.infer<typeof WorkRightsStatusSchema>;

export const SpendTierSchema = z.enum(["economy", "standard", "premium"]);
export type SpendTier = z.infer<typeof SpendTierSchema>;

export const CvEngineSchema = z.enum(["html_playwright", "latex_moderncv"]);
export type CvEngine = z.infer<typeof CvEngineSchema>;

export const GateVerdictSchema = z.enum(["PASS", "FLAG", "FAIL"]);
export type GateVerdict = z.infer<typeof GateVerdictSchema>;

export const EvidenceTierSchema = z.enum(["high", "medium", "low"]);
export type EvidenceTier = z.infer<typeof EvidenceTierSchema>;

export const LegitimacyTierSchema = z.enum([
  "high_confidence",
  "proceed_with_caution",
  "suspicious",
]);
export type LegitimacyTier = z.infer<typeof LegitimacyTierSchema>;

export const ApplicationStatusSchema = z.enum([
  "evaluated",
  "drafted",
  "applied",
  "responded",
  "interview",
  "offer",
  "hired",
  "rejected",
  "withdrawn",
  "ghosted",
  "discarded",
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

export const LanguageEntrySchema = z.object({
  language: z.string().min(1).max(60),
  level: z.string().min(1).max(60),
});

export const CandidateProfileInputSchema = z.object({
  displayName: z.string().min(1).max(120),
  cvContactEmail: z.string().email().max(200),
  location: z.string().min(1).max(160),
  primaryMarket: MarketCodeSchema.default("NZ"),
  locale: z.enum(["en-NZ", "en-AU", "en-GB", "en-US"]).default("en-NZ"),
  workRights: WorkRightsStatusSchema.default("nz_citizen"),
  workRightsNote: z.string().max(400).default(""),
  preferredCvEngine: CvEngineSchema.default("html_playwright"),
  preferredTemplate: z.string().min(1).max(64).default("default"),
  spendTier: SpendTierSchema.default("standard"),
  salaryCurrency: z.enum(["NZD", "AUD", "USD", "EUR", "GBP"]).default("NZD"),
  salaryMinAnnual: z.number().int().min(0).max(2_000_000).nullable().default(null),
  includeSuperOrKiwiSaver: z.boolean().default(true),
  languages: z.array(LanguageEntrySchema).default([{ language: "English", level: "Native" }]),
  targetRoles: z.array(z.string().min(1).max(120)).default([]),
  dealBreakers: z.array(z.string().min(1).max(200)).default([]),
  behavioralSummary: z.string().max(4_000).default(""),
  voiceDna: z.string().max(4_000).default(""),
  masterCvMarkdown: z.string().max(80_000).default(""),
  customHouseRules: z.string().max(8_000).default(""),
});
export type CandidateProfileInput = z.infer<typeof CandidateProfileInputSchema>;

export const EvaluateJobRequestSchema = z
  .object({
    sourceUrl: z.string().url().max(2_000).optional(),
    rawPostingText: z.string().min(80).max(80_000).optional(),
    market: MarketCodeSchema.default("NZ"),
    spendTier: SpendTierSchema.optional(),
    focusedSections: z
      .array(
        z.enum([
          "summary",
          "strategy",
          "research",
          "customization",
          "interview",
          "application",
          "keywords",
        ]),
      )
      .optional(),
  })
  .refine((v) => Boolean(v.sourceUrl || v.rawPostingText), {
    message: "Provide either sourceUrl or rawPostingText (min 80 chars).",
  });
export type EvaluateJobRequest = z.infer<typeof EvaluateJobRequestSchema>;

export const EvaluationScorecardSchema = z.object({
  overallScore100: z.number().int().min(0).max(100),
  holisticScore5: z.number().min(1).max(5),
  recommendation: z.enum(["strong_apply", "apply", "consider", "skip"]),
  dimensions: z.object({
    technical: z.number().int().min(0).max(100),
    experience: z.number().int().min(0).max(100),
    behavioral: z.number().int().min(0).max(100),
    careerAlignment: z.number().int().min(0).max(100),
  }),
  eligibilityGate: z.object({
    verdict: GateVerdictSchema,
    reason: z.string(),
    quotedRequirement: z.string().nullable(),
  }),
  languageGate: z.object({
    verdict: GateVerdictSchema,
    note: z.string().nullable(),
  }),
  evidenceConfidence: z.object({
    tier: EvidenceTierSchema,
    checksNeeded: z.array(z.string()).max(3),
  }),
  legitimacyBlockG: z.object({
    tier: LegitimacyTierSchema,
    signals: z.array(z.string()).max(6),
  }),
  strengths: z.array(z.string()).min(1).max(5),
  gaps: z.array(z.string()).max(5),
});
export type EvaluationScorecard = z.infer<typeof EvaluationScorecardSchema>;

export type OAuthProviderId = "google" | "microsoft" | "apple" | "linkedin" | "github";

export type QuotaAction = "rank_batch" | "evaluate_job" | "apply_kit" | "chat_turn";
