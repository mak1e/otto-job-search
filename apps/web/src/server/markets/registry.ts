import type { GateVerdict, MarketCode, WorkRightsStatus } from "../../shared/domain";

export interface MarketProviderDescriptor {
  readonly id: string;
  readonly name: string;
  readonly markets: readonly MarketCode[];
  readonly mode: "official_api" | "public_ats_json" | "public_feed" | "browser_clip";
  readonly requiresApiKey: boolean;
  readonly status: "active" | "phase_2";
  readonly notes: string;
}

export interface MarketPack {
  readonly code: MarketCode;
  readonly label: string;
  readonly defaultLocale: "en-NZ" | "en-AU" | "en-US";
  readonly currency: "NZD" | "AUD" | "USD";
  readonly retirementBenefitLabel: string;
  readonly cvPaperFormat: "A4" | "Letter";
  readonly providers: readonly MarketProviderDescriptor[];
}

const NZ_AU_ATS_PROVIDERS: readonly MarketProviderDescriptor[] = [
  {
    id: "ats_registry_direct",
    name: "Direct Employer ATS Boards (33 Platforms incl. PageUp, Workday, Greenhouse, Lever, Ashby, Zoho AU)",
    markets: ["NZ", "AU", "GLOBAL"],
    mode: "public_ats_json",
    requiresApiKey: false,
    status: "active",
    notes: "Zero-token public JSON/feed discovery adapted from MIT/CC-BY-4.0 ATS registries.",
  },
  {
    id: "freehire_api",
    name: "Freehire Tech Aggregator API",
    markets: ["NZ", "AU", "GLOBAL"],
    mode: "official_api",
    requiresApiKey: false,
    status: "active",
    notes: "Structured public REST API covering ~50 ATS platforms; supports country=NZ/AU and remote.",
  },
  {
    id: "trademe_jobs",
    name: "Trade Me Jobs API",
    markets: ["NZ"],
    mode: "official_api",
    requiresApiKey: true,
    status: "phase_2",
    notes: "Official NZ REST API (requires Trade Me consumer key).",
  },
  {
    id: "adzuna_api",
    name: "Adzuna Jobs & Salary API",
    markets: ["NZ", "AU", "GLOBAL"],
    mode: "official_api",
    requiresApiKey: true,
    status: "phase_2",
    notes: "Official REST API across NZ, AU, and 18+ global markets with salary histograms.",
  },
  {
    id: "govt_feeds_anz",
    name: "jobs.govt.nz & APSJobs Public Sector Feeds",
    markets: ["NZ", "AU"],
    mode: "public_feed",
    requiresApiKey: false,
    status: "phase_2",
    notes: "High-compliance NZ & AU public-sector openings.",
  },
  {
    id: "browser_clip_extension",
    name: "Clip to Otto (SEEK NZ/AU, LinkedIn, Any Career Page)",
    markets: ["NZ", "AU", "GLOBAL"],
    mode: "browser_clip",
    requiresApiKey: false,
    status: "active",
    notes: "User-initiated capture from their own browser; avoids centralized SEEK/LinkedIn cloud scraping.",
  },
];

export const MARKET_PACKS: Record<MarketCode, MarketPack> = {
  NZ: {
    code: "NZ",
    label: "New Zealand",
    defaultLocale: "en-NZ",
    currency: "NZD",
    retirementBenefitLabel: "KiwiSaver (3%+)",
    cvPaperFormat: "A4",
    providers: NZ_AU_ATS_PROVIDERS.filter((p) => p.markets.includes("NZ")),
  },
  AU: {
    code: "AU",
    label: "Australia",
    defaultLocale: "en-AU",
    currency: "AUD",
    retirementBenefitLabel: "Superannuation (11.5–12%)",
    cvPaperFormat: "A4",
    providers: NZ_AU_ATS_PROVIDERS.filter((p) => p.markets.includes("AU")),
  },
  GLOBAL: {
    code: "GLOBAL",
    label: "Global & Remote",
    defaultLocale: "en-US",
    currency: "USD",
    retirementBenefitLabel: "Total Comp / Equity",
    cvPaperFormat: "A4",
    providers: NZ_AU_ATS_PROVIDERS.filter((p) => p.markets.includes("GLOBAL")),
  },
};

export const OFFICIAL_ATS_APEXES = [
  "greenhouse.io",
  "lever.co",
  "myworkdayjobs.com",
  "workday.com",
  "ashbyhq.com",
  "smartrecruiters.com",
  "workable.com",
  "pageuppeople.com",
  "bamboohr.com",
  "zohorecruit.com.au",
  "zohorecruit.com",
  "jobs.govt.nz",
  "apsjobs.gov.au",
] as const;

/**
 * Classifies a posting URL's host fail-closed (mirroring /apply Step 1 source host verification).
 */
export function classifySourceHost(rawUrl: string): {
  host: string;
  trustClass: "official_ats" | "portal" | "unverified";
} {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { host: parsed.hostname.toLowerCase(), trustClass: "unverified" };
  }
  const host = parsed.hostname.toLowerCase();

  for (const apex of OFFICIAL_ATS_APEXES) {
    if (host === apex || host.endsWith(`.${apex}`)) {
      return { host, trustClass: "official_ats" };
    }
  }

  const knownPortals = [
    "seek.co.nz",
    "seek.com.au",
    "trademe.co.nz",
    "linkedin.com",
    "freehire.me",
    "adzuna.co.nz",
    "adzuna.com.au",
  ];
  for (const portal of knownPortals) {
    if (host === portal || host.endsWith(`.${portal}`)) {
      return { host, trustClass: "portal" };
    }
  }

  return { host, trustClass: "unverified" };
}

/**
 * Deterministic pre-AI Eligibility Gate tuned for NZ & AU work rights
 * (mirrors 04-job-evaluation.md Eligibility Gate + career-ops Work-Auth blocker).
 */
export function evaluateAnzEligibilityGate(params: {
  postingText: string;
  market: MarketCode;
  workRights: WorkRightsStatus;
}): { verdict: GateVerdict; reason: string; quotedRequirement: string | null } {
  const { postingText, market, workRights } = params;

  const clearanceMatch = postingText.match(
    /([^\n.]{0,80}\b(?:nv1|nv2|pv|baseline clearance|security clearance|top secret|nzsis)\b[^\n.]{0,80})/i,
  );
  if (clearanceMatch) {
    const isCitizen =
      (market === "AU" && workRights === "au_citizen") ||
      (market === "NZ" && workRights === "nz_citizen");
    if (!isCitizen) {
      return {
        verdict: "FAIL",
        reason: `Posting requires security clearance, which normally requires ${market} citizenship.`,
        quotedRequirement: clearanceMatch[1]?.trim() ?? null,
      };
    }
  }

  const citizenOnlyMatch = postingText.match(
    /([^\n.]{0,80}\b(?:must be an? (?:australian|new zealand|nz|au) citizen|citizenship is required|citizens only)\b[^\n.]{0,80})/i,
  );
  if (citizenOnlyMatch) {
    const matchesCitizen =
      (market === "AU" && workRights === "au_citizen") ||
      (market === "NZ" && workRights === "nz_citizen");
    if (!matchesCitizen) {
      return {
        verdict: "FAIL",
        reason: "Posting explicitly requires citizenship.",
        quotedRequirement: citizenOnlyMatch[1]?.trim() ?? null,
      };
    }
  }

  const noSponsorMatch = postingText.match(
    /([^\n.]{0,80}\b(?:unable to sponsor|no visa sponsorship|cannot offer sponsorship|must already have (?:the )?right to work|unrestricted working rights)\b[^\n.]{0,80})/i,
  );
  if (noSponsorMatch) {
    if (workRights === "requires_sponsorship") {
      return {
        verdict: "FAIL",
        reason: "Posting states no visa sponsorship is available.",
        quotedRequirement: noSponsorMatch[1]?.trim() ?? null,
      };
    }
    if (workRights === "nz_aewv" || workRights === "au_482" || workRights === "au_485") {
      return {
        verdict: "FLAG",
        reason: "Posting asks for unrestricted working rights; verify your visa conditions before applying.",
        quotedRequirement: noSponsorMatch[1]?.trim() ?? null,
      };
    }
  }

  const sponsorWelcomeMatch = postingText.match(
    /([^\n.]{0,80}\b(?:visa sponsorship available|accredited employer|international applicants welcome|we sponsor)\b[^\n.]{0,80})/i,
  );
  if (sponsorWelcomeMatch) {
    return {
      verdict: "PASS",
      reason: "Posting explicitly welcomes visa holders / sponsorship.",
      quotedRequirement: sponsorWelcomeMatch[1]?.trim() ?? null,
    };
  }

  return {
    verdict: "PASS",
    reason: "No blocking citizenship or sponsorship exclusion detected in posting text.",
    quotedRequirement: null,
  };
}
