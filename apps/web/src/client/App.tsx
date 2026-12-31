import { useEffect, useState, type FormEvent } from "react";
import type { MarketCode, OAuthProviderId, SpendTier } from "../shared/domain";

interface ModelRouteView {
  task: string;
  publisher: string;
  modelId: string;
  location: string;
  creditSafeFirstParty: boolean;
  rationale: string;
}

interface MarketPackView {
  code: MarketCode;
  label: string;
  currency: string;
  retirementBenefitLabel: string;
  cvPaperFormat: string;
  providers: Array<{
    id: string;
    name: string;
    mode: string;
    status: string;
  }>;
}

interface AppConfigResponse {
  environment: string;
  appUrl: string;
  defaultMarket: MarketCode;
  markets: MarketPackView[];
  oauthProviders: OAuthProviderId[];
  aiRouting: Record<SpendTier, ModelRouteView[]>;
  vertexPartnerModelsEnabled: boolean;
}

type TabId = "overview" | "evaluate" | "markets" | "models";

const ALL_OAUTH_PROVIDERS: ReadonlyArray<{ id: OAuthProviderId; label: string }> = [
  { id: "google", label: "Continue with Google (Gmail)" },
  { id: "microsoft", label: "Continue with Microsoft" },
  { id: "apple", label: "Continue with Apple" },
  { id: "linkedin", label: "Continue with LinkedIn" },
  { id: "github", label: "Continue with GitHub" },
];

export function App() {
  const [tab, setTab] = useState<TabId>("overview");
  const [config, setConfig] = useState<AppConfigResponse | null>(null);
  const [selectedTier, setSelectedTier] = useState<SpendTier>("standard");
  const [market, setMarket] = useState<MarketCode>("NZ");
  const [sourceUrl, setSourceUrl] = useState("");
  const [rawPostingText, setRawPostingText] = useState("");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/config")
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: AppConfigResponse) => {
        if (!active) return;
        setConfig(data);
        setMarket(data.defaultMarket);
      })
      .catch(() => {
        if (active) setStatusMessage("Unable to load runtime configuration.");
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleOAuthSignIn(provider: OAuthProviderId, enabled: boolean) {
    if (!enabled) {
      setStatusMessage(
        `${provider} OAuth credentials are not yet configured in this environment. Set ${provider.toUpperCase()}_CLIENT_ID/SECRET via wrangler secret put.`,
      );
      return;
    }

    setStatusMessage(`Redirecting to ${provider} sign-in...`);
    const res = await fetch("/api/auth/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, callbackURL: window.location.origin }),
    });
    if (!res.ok) {
      setStatusMessage(`Sign-in initiation failed (${res.status}).`);
      return;
    }
    const data = (await res.json()) as { url?: string };
    if (data.url) {
      window.location.href = data.url;
    }
  }

  async function handleEvaluateSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!sourceUrl.trim() && rawPostingText.trim().length < 80) {
      setStatusMessage("Provide a job URL or paste at least 80 characters of the job description.");
      return;
    }

    setSubmitting(true);
    setStatusMessage("Submitting job posting to Otto evaluation pipeline...");
    try {
      const res = await fetch("/api/jobs/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceUrl: sourceUrl.trim() || undefined,
          rawPostingText: rawPostingText.trim() || undefined,
          market,
          spendTier: selectedTier,
        }),
      });
      const payload = (await res.json()) as {
        error?: string;
        applicationId?: string;
        workflowInstanceId?: string;
      };
      if (res.status === 401) {
        setStatusMessage("Sign in with Google, Microsoft, Apple, LinkedIn, or GitHub first to evaluate and track roles.");
      } else if (!res.ok) {
        setStatusMessage(payload.error ?? `Evaluation request failed (${res.status}).`);
      } else {
        setStatusMessage(
          `Queued durable evaluation workflow ${payload.workflowInstanceId ?? ""} for application ${payload.applicationId ?? ""}.`,
        );
      }
    } catch {
      setStatusMessage("Network error while calling /api/jobs/evaluate.");
    } finally {
      setSubmitting(false);
    }
  }

  const enabledProviders = new Set(config?.oauthProviders ?? []);

  return (
    <>
      <header className="site-header">
        <a href="#main-content" className="skip-link visually-hidden">
          Skip to main content
        </a>
        <div className="shell header-inner">
          <div className="brand-row">
            <span>Otto Career Ops</span>
            <span className="env-pill" data-env={config?.environment ?? "dev"}>
              {config?.environment ?? "dev"}
            </span>
          </div>
          <nav className="primary-nav" aria-label="Primary">
            <ul>
              {(
                [
                  ["overview", "Overview & Sign In"],
                  ["evaluate", "Evaluate Role"],
                  ["markets", "NZ & AU Markets"],
                  ["models", "Vertex AI Router"],
                ] as const
              ).map(([id, label]) => (
                <li key={id}>
                  <button
                    type="button"
                    className="nav-btn"
                    aria-current={tab === id ? "page" : undefined}
                    onClick={() => setTab(id)}
                  >
                    {label}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main-content" className="shell" tabIndex={-1}>
        <section className="hero">
          <h1>AI Job Search &amp; Career Ops — Built for NZ &amp; AU, Ready for Global</h1>
          <p className="muted">
            Paste a job posting to run deterministic prompt-injection sanitization, NZ/AU work-rights
            eligibility checks, A–H scoring with Evidence Confidence, and human-in-the-loop CV &amp;
            cover-letter drafting. Otto prepares every application; you review and press Submit.
          </p>
        </section>

        <div role="status" aria-live="polite" className={statusMessage ? "status-banner" : "visually-hidden"}>
          {statusMessage}
        </div>

        {tab === "overview" && (
          <div className="grid-2">
            <section className="card" aria-labelledby="signin-heading">
              <h2 id="signin-heading">Sign in with a verified profile</h2>
              <p className="muted">
                Verified email accounts across Google, Microsoft, Apple, LinkedIn, and GitHub link
                automatically. Your CV contact email stays separate from Apple Hide-My-Email relays.
              </p>
              <div className="oauth-grid">
                {ALL_OAUTH_PROVIDERS.map((p) => {
                  const isEnabled = enabledProviders.has(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      className={p.id === "google" ? "btn btn-primary" : "btn"}
                      aria-disabled={!isEnabled}
                      onClick={() => void handleOAuthSignIn(p.id, isEnabled)}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="card" aria-labelledby="capabilities-heading">
              <h2 id="capabilities-heading">Unified Otto + career-ops Capabilities</h2>
              <ul>
                <li>
                  <strong>A–H Evaluation &amp; Block G Legitimacy:</strong> Holistic 1–5 + 0–100
                  scorecard, Evidence Confidence tiers, repost/ghost-job flags, and Role Change Radar.
                </li>
                <li>
                  <strong>Dual CV Engine + Layout Guard:</strong> HTML/Playwright (8 ATS templates)
                  and LaTeX (<code>moderncv</code> / <code>cover.cls</code>) on private Sydney Cloud Run,
                  verified by <code>verify_pdf</code> (<code>--ascii-dates</code>) and Poppler{" "}
                  <code>verify_layout</code>.
                </li>
                <li>
                  <strong>2-Pass Drafter → Isolated Reviewer:</strong> Grounded against your D1
                  profile with zero fabrication, plus ATS form answers and outreach drafts.
                </li>
                <li>
                  <strong>Zero-CASA Email Tracking:</strong> Forward interview/rejection emails from
                  Gmail, Outlook, or iCloud to your personal{" "}
                  <code>track+&lt;token&gt;@otto.ninearmy.com</code> address.
                </li>
              </ul>
            </section>
          </div>
        )}

        {tab === "evaluate" && (
          <section className="card" aria-labelledby="eval-heading">
            <h2 id="eval-heading">Evaluate a Job Posting (Human-in-the-Loop)</h2>
            <form className="form-stack" onSubmit={(e) => void handleEvaluateSubmit(e)}>
              <fieldset>
                <legend>Target Market &amp; AI Spend Tier</legend>
                <div className="radio-row">
                  {(["NZ", "AU", "GLOBAL"] as const).map((code) => (
                    <label key={code} className="radio-option">
                      <input
                        type="radio"
                        name="market"
                        value={code}
                        checked={market === code}
                        onChange={() => setMarket(code)}
                      />
                      <span>{code}</span>
                    </label>
                  ))}
                </div>
                <div className="radio-row">
                  {(["economy", "standard", "premium"] as const).map((tier) => (
                    <label key={tier} className="radio-option">
                      <input
                        type="radio"
                        name="spendTier"
                        value={tier}
                        checked={selectedTier === tier}
                        onChange={() => setSelectedTier(tier)}
                      />
                      <span>{tier}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="field">
                <label htmlFor="posting-url">Posting URL (optional if pasting text)</label>
                <input
                  id="posting-url"
                  name="sourceUrl"
                  type="url"
                  inputMode="url"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://jobs.lever.co/company/role-id"
                />
              </div>

              <div className="field">
                <label htmlFor="posting-text">Job description text</label>
                <span id="posting-text-hint" className="muted">
                  Treated strictly as untrusted data and sanitized by deterministic posting_guard
                  before AI scoring.
                </span>
                <textarea
                  id="posting-text"
                  name="rawPostingText"
                  aria-describedby="posting-text-hint"
                  value={rawPostingText}
                  onChange={(e) => setRawPostingText(e.target.value)}
                  placeholder="Paste the full job description (including work-rights and location requirements)..."
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "Queueing evaluation..." : "Run Integrity Guard & Evaluate Fit"}
              </button>
            </form>
          </section>
        )}

        {tab === "markets" && (
          <section className="card" aria-labelledby="markets-heading">
            <h2 id="markets-heading">Active Market Packs (NZ &amp; AU Launch)</h2>
            <div className="grid-2">
              {(config?.markets ?? []).map((pack) => (
                <article key={pack.code} className="card">
                  <h3>
                    {pack.label} ({pack.code})
                  </h3>
                  <p className="muted">
                    Currency: {pack.currency} · {pack.retirementBenefitLabel} · {pack.cvPaperFormat}
                  </p>
                  <ul>
                    {pack.providers.map((prov) => (
                      <li key={prov.id}>
                        <strong>{prov.name}</strong> ({prov.status})
                      </li>
                    ))}
                  </ul>
                </article>
              ))}
            </div>
          </section>
        )}

        {tab === "models" && (
          <section className="card" aria-labelledby="models-heading">
            <h2 id="models-heading">Multi-Model Vertex AI Routing ({selectedTier} tier)</h2>
            <p className="muted">
              Routed via Cloudflare AI Gateway to GCP Gemini Platform (<code>aiplatform.googleapis.com</code>
              ) under your <strong>My Billing anz</strong> GCP credits. Partner models (Claude):{" "}
              <strong>{config?.vertexPartnerModelsEnabled ? "Enabled" : "Opt-in (verify credit SKU)"}</strong>.
            </p>
            <div className="radio-row">
              {(["economy", "standard", "premium"] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  className={selectedTier === tier ? "btn btn-primary" : "btn"}
                  onClick={() => setSelectedTier(tier)}
                >
                  {tier}
                </button>
              ))}
            </div>
            <div className="table-wrapper" tabIndex={0} role="region" aria-labelledby="routing-caption">
              <table>
                <caption id="routing-caption">Active task-to-model routing on GCP Vertex AI</caption>
                <thead>
                  <tr>
                    <th scope="col">Task</th>
                    <th scope="col">Model</th>
                    <th scope="col">Location</th>
                    <th scope="col">Credit Scope</th>
                    <th scope="col">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {(config?.aiRouting[selectedTier] ?? []).map((row) => (
                    <tr key={row.task}>
                      <th scope="row">{row.task}</th>
                      <td data-label="Model">
                        <code>
                          {row.publisher}/{row.modelId}
                        </code>
                      </td>
                      <td data-label="Location">{row.location}</td>
                      <td data-label="Credit Scope">
                        {row.creditSafeFirstParty ? "First-party GCP" : "Partner MaaS"}
                      </td>
                      <td data-label="Why">{row.rationale}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      <footer className="site-footer">
        <div className="shell">
          Otto Career Ops · Cloudflare Workers + D1 + R2 + GCP Cloud Run (Sydney) &amp; Vertex AI ·
          MIT-licensed core · Human-in-the-loop: Otto never auto-submits applications.
        </div>
      </footer>
    </>
  );
}
