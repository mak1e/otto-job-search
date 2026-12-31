import { bindings, defineConfig, exports } from "cf/config";

type TargetMode = "dev" | "uat" | "live" | "local";

interface ModeSpec {
  readonly workerName: string;
  readonly environment: "dev" | "uat" | "live";
  readonly appUrl: string;
  readonly domains?: string[];
  readonly spendTierDefault: "economy" | "standard";
  readonly traceSampleRate: number;
  readonly d1Name: string;
  readonly d1Id: string;
  readonly r2Name: string;
  readonly workflowName: string;
  readonly cloudRunRenderUrl: string;
  readonly aiGatewayBaseUrl: string;
}

const MODE_SPECS: Record<TargetMode, ModeSpec> = {
  dev: {
    workerName: "otto-web-dev",
    environment: "dev",
    appUrl: "https://dev.otto.ninearmy.com",
    domains: ["dev.otto.ninearmy.com"],
    spendTierDefault: "economy",
    traceSampleRate: 0.1,
    d1Name: "otto-db-dev",
    d1Id: "cf7c03f6-d9a9-4f17-a068-a53bdd607c32",
    r2Name: "otto-files-dev",
    workflowName: "otto-apply-workflow-dev",
    cloudRunRenderUrl: "https://otto-render-dev-REPLACE_HASH-ts.a.run.app",
    aiGatewayBaseUrl: "https://gateway.ai.cloudflare.com/v1/0812e2747b45ce6cd834d09243af59b2/otto-gw-dev",
  },
  uat: {
    workerName: "otto-web-uat",
    environment: "uat",
    appUrl: "https://uat.otto.ninearmy.com",
    domains: ["uat.otto.ninearmy.com"],
    spendTierDefault: "standard",
    traceSampleRate: 0.1,
    d1Name: "otto-db-uat",
    d1Id: "db601fc2-1942-4925-894b-78d52ce6c0b4",
    r2Name: "otto-files-uat",
    workflowName: "otto-apply-workflow-uat",
    cloudRunRenderUrl: "https://otto-render-uat-REPLACE_HASH-ts.a.run.app",
    aiGatewayBaseUrl: "https://gateway.ai.cloudflare.com/v1/0812e2747b45ce6cd834d09243af59b2/otto-gw-uat",
  },
  live: {
    workerName: "otto-web-live",
    environment: "live",
    appUrl: "https://otto.ninearmy.com",
    domains: ["otto.ninearmy.com"],
    spendTierDefault: "standard",
    traceSampleRate: 0.05,
    d1Name: "otto-db-live",
    d1Id: "df7345f3-e47f-46d9-9592-ac397e692fbe",
    r2Name: "otto-files-live",
    workflowName: "otto-apply-workflow-live",
    cloudRunRenderUrl: "https://otto-render-live-REPLACE_HASH-ts.a.run.app",
    aiGatewayBaseUrl: "https://gateway.ai.cloudflare.com/v1/0812e2747b45ce6cd834d09243af59b2/otto-gw-live",
  },
  local: {
    workerName: "otto-web",
    environment: "dev",
    appUrl: "http://localhost:5173",
    spendTierDefault: "standard",
    traceSampleRate: 0.1,
    d1Name: "otto-db-dev",
    d1Id: "00000000-0000-0000-0000-000000000001",
    r2Name: "otto-files-dev",
    workflowName: "otto-apply-workflow-dev",
    cloudRunRenderUrl: "http://localhost:8080",
    aiGatewayBaseUrl: "",
  },
};

export default defineConfig((ctx) => {
  const mode: TargetMode =
    ctx.mode === "dev" || ctx.mode === "uat" || ctx.mode === "live" ? ctx.mode : "local";
  const spec = MODE_SPECS[mode];

  return {
    worker: {
      name: spec.workerName,
      compatibilityDate: "2026-12-28",
      compatibilityFlags: ["nodejs_compat"],
      entrypoint: "./src/server/index.ts",
      observability: {
        enabled: true,
        logs: {
          enabled: true,
          headSamplingRate: 1,
        },
        traces: {
          enabled: true,
          headSamplingRate: spec.traceSampleRate,
        },
      },
      assets: {
        notFoundHandling: "single-page-application",
        runWorkerFirst: ["/api/*", "/auth/*"],
      },
      ...(spec.domains ? { domains: spec.domains } : {}),
      env: {
        ENVIRONMENT: bindings.text(spec.environment),
        APP_URL: bindings.text(spec.appUrl),
        DEFAULT_MARKET: bindings.text("NZ"),
        SUPPORTED_MARKETS: bindings.text("NZ,AU"),
        GCP_PROJECT_ID: bindings.text("otto-platform-nz"),
        GCP_LOCATION: bindings.text("global"),
        GCP_EMBED_LOCATION: bindings.text("australia-southeast1"),
        SPEND_TIER_DEFAULT: bindings.text(spec.spendTierDefault),
        ENABLE_VERTEX_PARTNER_MODELS: bindings.text("false"),
        CLOUD_RUN_RENDER_URL: bindings.text(spec.cloudRunRenderUrl),
        AI_GATEWAY_BASE_URL: bindings.text(spec.aiGatewayBaseUrl),
        DB: bindings.d1({
          name: spec.d1Name,
          id: spec.d1Id,
        }),
        FILES: bindings.r2({
          name: spec.r2Name,
        }),
        APPLY_WORKFLOW: bindings.workflow({
          name: spec.workflowName,
          worker: spec.workerName,
          exportName: "ApplyWorkflow",
        }),
        ASSETS: bindings.assets(),
      },
      exports: {
        ApplyWorkflow: exports.workflow({
          name: spec.workflowName,
        }),
      },
    },
  };
});
