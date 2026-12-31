import type { SpendTier } from "../../shared/domain";

export type AiTaskKind =
  | "extract_posting"
  | "gate_and_rank"
  | "embed_document"
  | "draft_application"
  | "review_critique"
  | "visual_pdf_audit"
  | "interactive_chat";

export type VertexPublisher = "google" | "anthropic";

export interface ModelRoute {
  readonly task: AiTaskKind;
  readonly publisher: VertexPublisher;
  readonly modelId: string;
  readonly location: string;
  readonly apiSurface: "generateContent" | "decisions" | "embeddings" | "rawPredict";
  readonly creditSafeFirstParty: boolean;
  readonly rationale: string;
}

export interface ModelRouterConfig {
  readonly gcpProjectId: string;
  readonly defaultLocation: string;
  readonly embedLocation: string;
  readonly aiGatewayBaseUrl: string;
  readonly cfAigToken?: string;
  readonly enableVertexPartnerModels: boolean;
}

/**
 * Resolves the right-sized model on GCP Gemini Platform (formerly Vertex AI)
 * for each workflow stage and spend tier.
 *
 * All default routes use first-party Google models (covered by eligible GCP credits)
 * and never use legacy deprecated Gemini 2.5/2.0/1.5 IDs.
 * Partner models (Anthropic Claude on Model Garden) are opt-in via
 * `enableVertexPartnerModels` only after confirming billing credit SKU eligibility.
 */
export function resolveModelRoute(params: {
  task: AiTaskKind;
  spendTier: SpendTier;
  config: Pick<
    ModelRouterConfig,
    "defaultLocation" | "embedLocation" | "enableVertexPartnerModels"
  >;
}): ModelRoute {
  const { task, spendTier, config } = params;

  switch (task) {
    case "extract_posting":
      return {
        task,
        publisher: "google",
        modelId: "gemini-3.5-flash-lite",
        location: config.defaultLocation,
        apiSurface: "generateContent",
        creditSafeFirstParty: true,
        rationale: "High-throughput structured extraction at lowest token cost ($0.30/1M in).",
      };

    case "gate_and_rank":
      return {
        task,
        publisher: "google",
        modelId: "gemini-decision-2",
        location: config.defaultLocation,
        apiSurface: "decisions",
        creditSafeFirstParty: true,
        rationale: "Calibrated pass/fail/flag gates & rubric scoring with 0 output tokens ($0.10/1M in).",
      };

    case "embed_document":
      return {
        task,
        publisher: "google",
        modelId: "gemini-embedding-2",
        location: config.embedLocation,
        apiSurface: "embeddings",
        creditSafeFirstParty: true,
        rationale: "Regional Sydney (australia-southeast1) shared vector space for profiles & postings.",
      };

    case "draft_application":
      return {
        task,
        publisher: "google",
        modelId: spendTier === "premium" ? "gemini-4-neon" : "gemini-helium",
        location: config.defaultLocation,
        apiSurface: "generateContent",
        creditSafeFirstParty: true,
        rationale:
          spendTier === "premium"
            ? "Frontier reasoning for complex senior/executive CVs & cover letters."
            : "Fast, token-efficient workhorse with context caching for CV/cover drafting.",
      };

    case "review_critique":
      if (config.enableVertexPartnerModels && spendTier !== "economy") {
        return {
          task,
          publisher: "anthropic",
          modelId: spendTier === "premium" ? "claude-opus-5-6" : "claude-sonnet-5-6",
          location: "global",
          apiSurface: "rawPredict",
          creditSafeFirstParty: false,
          rationale:
            "Cross-family independent critique via Vertex Model Garden (requires verified partner SKU billing).",
        };
      }
      return {
        task,
        publisher: "google",
        modelId: spendTier === "economy" ? "gemini-helium" : "gemini-4-neon",
        location: config.defaultLocation,
        apiSurface: "generateContent",
        creditSafeFirstParty: true,
        rationale: "Fresh-context independent reviewer + factual grounding audit on first-party GCP credits.",
      };

    case "visual_pdf_audit":
      return {
        task,
        publisher: "google",
        modelId: "gemini-helium",
        location: config.defaultLocation,
        apiSurface: "generateContent",
        creditSafeFirstParty: true,
        rationale: "Native multimodal inspection of rendered CV/cover-letter PNG pages.",
      };

    case "interactive_chat":
      return {
        task,
        publisher: "google",
        modelId: spendTier === "economy" ? "gemini-3.5-flash-lite" : "gemini-helium",
        location: config.defaultLocation,
        apiSurface: "generateContent",
        creditSafeFirstParty: true,
        rationale: "Low-latency streaming for /setup interviews and /interview mock practice.",
      };

    default: {
      const _exhaustive: never = task;
      throw new Error(`Unhandled AI task: ${String(_exhaustive)}`);
    }
  }
}

/**
 * Builds the Cloudflare AI Gateway -> Google Vertex AI URL so Workers never hold
 * raw GCP service account private keys (BYOK credentials stay encrypted in AI Gateway).
 */
export function buildVertexGatewayUrl(params: {
  config: ModelRouterConfig;
  route: ModelRoute;
}): string {
  const { config, route } = params;
  const base = config.aiGatewayBaseUrl.replace(/\/+$/, "");
  const suffix =
    route.apiSurface === "rawPredict"
      ? `${route.modelId}:rawPredict`
      : route.apiSurface === "embeddings"
        ? `${route.modelId}:predict`
        : `${route.modelId}:generateContent`;

  return `${base}/google-vertex-ai/v1/projects/${config.gcpProjectId}/locations/${route.location}/publishers/${route.publisher}/models/${suffix}`;
}

export async function invokeVertexJson<T>(params: {
  config: ModelRouterConfig;
  route: ModelRoute;
  systemInstruction: string;
  userPrompt: string;
  parse: (raw: unknown) => T;
}): Promise<{ data: T; route: ModelRoute; cached: boolean }> {
  const { config, route, systemInstruction, userPrompt, parse } = params;

  if (!config.aiGatewayBaseUrl || !config.cfAigToken) {
    throw new Error(
      "AI Gateway is not configured (set AI_GATEWAY_BASE_URL and CF_AIG_TOKEN secret).",
    );
  }

  const url = buildVertexGatewayUrl({ config, route });

  const body =
    route.publisher === "anthropic"
      ? {
          anthropic_version: "vertex-2023-10-16",
          max_tokens: 4096,
          system: systemInstruction,
          messages: [{ role: "user", content: userPrompt }],
        }
      : {
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: "user", parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
          },
        };

  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "cf-aig-authorization": `Bearer ${config.cfAigToken}`,
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Vertex AI Gateway error (${response.status}): ${detail.slice(0, 400)}`);
  }

  const cached = response.headers.get("cf-aig-cache-status") === "HIT";
  const payload = (await response.json()) as Record<string, unknown>;

  let textOutput: string | undefined;
  if (route.publisher === "anthropic") {
    const content = payload.content;
    if (Array.isArray(content) && content[0] && typeof content[0] === "object") {
      const first = content[0] as Record<string, unknown>;
      if (typeof first.text === "string") textOutput = first.text;
    }
  } else {
    const candidates = payload.candidates;
    if (Array.isArray(candidates) && candidates[0] && typeof candidates[0] === "object") {
      const cand = candidates[0] as Record<string, unknown>;
      const content = cand.content as Record<string, unknown> | undefined;
      const parts = content?.parts;
      if (Array.isArray(parts) && parts[0] && typeof parts[0] === "object") {
        const first = parts[0] as Record<string, unknown>;
        if (typeof first.text === "string") textOutput = first.text;
      }
    }
  }

  if (!textOutput) {
    throw new Error("Vertex AI returned no text content.");
  }

  const jsonStart = textOutput.indexOf("{");
  const jsonEnd = textOutput.lastIndexOf("}");
  if (jsonStart === -1 || jsonEnd === -1) {
    throw new Error("Model response did not contain a JSON object.");
  }

  const parsed: unknown = JSON.parse(textOutput.slice(jsonStart, jsonEnd + 1));
  return { data: parse(parsed), route, cached };
}

export function describeRoutingMatrix(
  config: Pick<
    ModelRouterConfig,
    "defaultLocation" | "embedLocation" | "enableVertexPartnerModels"
  >,
): Record<SpendTier, ModelRoute[]> {
  const tasks: AiTaskKind[] = [
    "extract_posting",
    "gate_and_rank",
    "embed_document",
    "draft_application",
    "review_critique",
    "visual_pdf_audit",
    "interactive_chat",
  ];
  const tiers: SpendTier[] = ["economy", "standard", "premium"];
  return {
    economy: tasks.map((task) => resolveModelRoute({ task, spendTier: "economy", config })),
    standard: tasks.map((task) => resolveModelRoute({ task, spendTier: "standard", config })),
    premium: tasks.map((task) => resolveModelRoute({ task, spendTier: "premium", config })),
  } satisfies Record<(typeof tiers)[number], ModelRoute[]>;
}
