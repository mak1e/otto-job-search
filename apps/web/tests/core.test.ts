import { describe, expect, it } from "vitest";
import {
  buildVertexGatewayUrl,
  describeRoutingMatrix,
  resolveModelRoute,
} from "../src/server/ai/model-router";
import {
  classifySourceHost,
  evaluateAnzEligibilityGate,
  MARKET_PACKS,
} from "../src/server/markets/registry";
import { evaluateR2StorageBudget, R2_FREE_TIER_GUARD } from "../src/server/quotas";
import { CandidateProfileInputSchema, EvaluateJobRequestSchema } from "../src/shared/domain";

describe("Vertex AI Multi-Model Router", () => {
  const baseConfig = {
    gcpProjectId: "otto-platform-nz",
    defaultLocation: "global",
    embedLocation: "australia-southeast1",
    aiGatewayBaseUrl: "https://gateway.ai.cloudflare.com/v1/acc123/otto-gw-dev",
    enableVertexPartnerModels: false,
  };

  it("routes default tasks strictly to current first-party Gemini models (never deprecated 2.5/2.0/1.5)", () => {
    const matrix = describeRoutingMatrix(baseConfig);
    for (const tier of ["economy", "standard", "premium"] as const) {
      for (const route of matrix[tier]) {
        expect(route.creditSafeFirstParty).toBe(true);
        expect(route.modelId).not.toMatch(/gemini-(1\.5|2\.0|2\.5)/);
      }
    }
  });

  it("uses Sydney (australia-southeast1) for embeddings and Decision 2 for batch ranking", () => {
    const embed = resolveModelRoute({
      task: "embed_document",
      spendTier: "standard",
      config: baseConfig,
    });
    expect(embed.modelId).toBe("gemini-embedding-2");
    expect(embed.location).toBe("australia-southeast1");

    const gate = resolveModelRoute({
      task: "gate_and_rank",
      spendTier: "standard",
      config: baseConfig,
    });
    expect(gate.modelId).toBe("gemini-decision-2");
    expect(gate.apiSurface).toBe("decisions");
  });

  it("enables cross-family Claude reviewer on Vertex Model Garden only when partner flag is enabled", () => {
    const firstParty = resolveModelRoute({
      task: "review_critique",
      spendTier: "standard",
      config: baseConfig,
    });
    expect(firstParty.publisher).toBe("google");
    expect(firstParty.modelId).toBe("gemini-4-neon");

    const partner = resolveModelRoute({
      task: "review_critique",
      spendTier: "standard",
      config: { ...baseConfig, enableVertexPartnerModels: true },
    });
    expect(partner.publisher).toBe("anthropic");
    expect(partner.modelId).toBe("claude-sonnet-5-6");
    expect(partner.creditSafeFirstParty).toBe(false);

    const url = buildVertexGatewayUrl({ config: { ...baseConfig, enableVertexPartnerModels: true }, route: partner });
    expect(url).toBe(
      "https://gateway.ai.cloudflare.com/v1/acc123/otto-gw-dev/google-vertex-ai/v1/projects/otto-platform-nz/locations/global/publishers/anthropic/models/claude-sonnet-5-6:rawPredict",
    );
  });
});

describe("NZ & AU Market Packs and Eligibility Gate", () => {
  it("classifies official ATS hosts fail-closed and rejects look-alike spoofing", () => {
    expect(classifySourceHost("https://careers.pageuppeople.com/1045/cw/en/listing").trustClass).toBe(
      "official_ats",
    );
    expect(classifySourceHost("https://job-boards.greenhouse.io/xero").trustClass).toBe(
      "official_ats",
    );
    expect(classifySourceHost("https://www.seek.co.nz/job/123456").trustClass).toBe("portal");
    expect(classifySourceHost("https://evil-greenhouse.io/job/1").trustClass).toBe("unverified");
    expect(classifySourceHost("https://greenhouse.io.evil.com/job/1").trustClass).toBe("unverified");
  });

  it("flags/fails NZ & AU security clearance and sponsorship restrictions accurately", () => {
    const nv1 = evaluateAnzEligibilityGate({
      postingText: "Applicants must hold an Australian NV1 security clearance.",
      market: "AU",
      workRights: "nz_citizen",
    });
    expect(nv1.verdict).toBe("FAIL");

    const nv1AuCitizen = evaluateAnzEligibilityGate({
      postingText: "Applicants must hold an Australian NV1 security clearance.",
      market: "AU",
      workRights: "au_citizen",
    });
    expect(nv1AuCitizen.verdict).toBe("PASS");

    const aewvFlag = evaluateAnzEligibilityGate({
      postingText: "You must already have unrestricted working rights in New Zealand.",
      market: "NZ",
      workRights: "nz_aewv",
    });
    expect(aewvFlag.verdict).toBe("FLAG");

    const noSponsorFail = evaluateAnzEligibilityGate({
      postingText: "Sorry, we are unable to sponsor visas for this role.",
      market: "NZ",
      workRights: "requires_sponsorship",
    });
    expect(noSponsorFail.verdict).toBe("FAIL");
  });

  it("ships NZ and AU market packs with A4 and local retirement benefits", () => {
    expect(MARKET_PACKS.NZ.currency).toBe("NZD");
    expect(MARKET_PACKS.AU.currency).toBe("AUD");
    expect(MARKET_PACKS.NZ.cvPaperFormat).toBe("A4");
    expect(MARKET_PACKS.AU.retirementBenefitLabel).toContain("Superannuation");
  });
});

describe("Domain Schema Validation", () => {
  it("requires either sourceUrl or >= 80 chars of rawPostingText", () => {
    expect(EvaluateJobRequestSchema.safeParse({ market: "NZ" }).success).toBe(false);
    expect(
      EvaluateJobRequestSchema.safeParse({
        market: "NZ",
        sourceUrl: "https://jobs.lever.co/acme/123",
      }).success,
    ).toBe(true);
  });

  it("validates NZ/AU candidate profile input", () => {
    const parsed = CandidateProfileInputSchema.parse({
      displayName: "Aroha Patel",
      cvContactEmail: "aroha@example.co.nz",
      location: "Wellington, New Zealand",
      primaryMarket: "NZ",
      workRights: "nz_citizen",
    });
    expect(parsed.locale).toBe("en-NZ");
    expect(parsed.salaryCurrency).toBe("NZD");
  });
});

describe("R2 Free-Tier Storage Guard", () => {
  it("allows normal CV/cover uploads under 6 GB without warning and warns between 6 GB and 8 GB", () => {
    const ok = evaluateR2StorageBudget({
      totalStoredBytes: 100 * 1024 * 1024,
      userStoredBytes: 1 * 1024 * 1024,
      incomingBytes: 250 * 1024,
      planTier: "free",
    });
    expect(ok.allowed).toBe(true);
    if (ok.allowed) expect(ok.warn).toBe(false);

    const warn = evaluateR2StorageBudget({
      totalStoredBytes: R2_FREE_TIER_GUARD.warnTotalBytes,
      userStoredBytes: 0,
      incomingBytes: 250 * 1024,
      planTier: "free",
    });
    expect(warn.allowed).toBe(true);
    if (warn.allowed) expect(warn.warn).toBe(true);
  });

  it("blocks uploads that would cross the 8 GB free-tier ceiling, per-user cap, or 5 MB object cap", () => {
    expect(
      evaluateR2StorageBudget({
        totalStoredBytes: R2_FREE_TIER_GUARD.maxTotalBytes,
        userStoredBytes: 0,
        incomingBytes: 1024,
        planTier: "admin",
      }),
    ).toEqual({ allowed: false, reason: "r2_free_tier_ceiling" });

    expect(
      evaluateR2StorageBudget({
        totalStoredBytes: 0,
        userStoredBytes: R2_FREE_TIER_GUARD.maxUserBytesByTier.free,
        incomingBytes: 1024,
        planTier: "free",
      }),
    ).toEqual({ allowed: false, reason: "user_quota_exceeded" });

    expect(
      evaluateR2StorageBudget({
        totalStoredBytes: 0,
        userStoredBytes: 0,
        incomingBytes: R2_FREE_TIER_GUARD.maxSingleObjectBytes + 1,
        planTier: "pro",
      }),
    ).toEqual({ allowed: false, reason: "object_too_large" });
  });
});
