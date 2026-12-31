#!/usr/bin/env bash
# Otto Platform — One-time GCP Project, Billing ("My Billing anz"), Artifact Registry,
# Least-Privilege Service Accounts, and Keyless GitHub Actions WIF Bootstrap Script.
#
# Review every command before running; requires billing/IAM permissions on your GCP account.
set -euo pipefail

export CLOUDSDK_CORE_INTERACTIVE_UX_STYLE=OFF

PROJECT_ID="${PROJECT_ID:-otto-platform-nz}"
PROJECT_NAME="${PROJECT_NAME:-Otto Career Ops NZ}"
BILLING_ACCOUNT="${BILLING_ACCOUNT:-016ED7-8336BC-0D0D43}" # "My Billing anz" (NZD)
REGION="${REGION:-australia-southeast1}"
AR_REPO="${AR_REPO:-otto-images}"
GITHUB_REPO="${GITHUB_REPO:-mak1e/otto-job-search}"

BILLING_PROJECT_ARGS=()
if [[ -n "${CLOUDSDK_AUTH_ACCESS_TOKEN:-}${CLOUDSDK_AUTH_ACCESS_TOKEN_FILE:-}" ]]; then
  BILLING_PROJECT_ARGS=(--billing-project="${PROJECT_ID}")
fi

echo "==> 1. Ensure dedicated Standard GCP project (${PROJECT_ID})"
if gcloud projects describe "${PROJECT_ID}" --format="value(projectId)" --quiet >/dev/null 2>&1; then
  echo "    Project ${PROJECT_ID} already exists; skipping create."
else
  gcloud projects create "${PROJECT_ID}" \
    --name="${PROJECT_NAME}" \
    --quiet
fi

echo "==> 2. Link project to 'My Billing anz' (${BILLING_ACCOUNT})"
# Note: 'My Billing anz' has a 5-project billing quota by default. If GCP returns a
# billing-quota error, unlink an unused project first or request a quota increase.
CURRENT_BILLING=$(gcloud billing projects describe "${PROJECT_ID}" --format="value(billingAccountName)" --quiet 2>/dev/null || true)
if [[ "${CURRENT_BILLING}" == "billingAccounts/${BILLING_ACCOUNT}" ]]; then
  echo "    Project ${PROJECT_ID} is already linked to ${BILLING_ACCOUNT}."
else
  gcloud billing projects link "${PROJECT_ID}" \
    --billing-account="${BILLING_ACCOUNT}" \
    --quiet
fi

echo "==> 3. Enable required APIs (Vertex AI / Gemini Platform, Cloud Run, Artifact Registry, Secret Manager, IAM)"
gcloud services enable \
  aiplatform.googleapis.com \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  billingbudgets.googleapis.com \
  --project="${PROJECT_ID}" \
  --quiet

echo "==> 4. Ensure regional Docker Artifact Registry in ${REGION} (Sydney)"
if gcloud artifacts repositories describe "${AR_REPO}" \
  --project="${PROJECT_ID}" \
  --location="${REGION}" \
  "${BILLING_PROJECT_ARGS[@]}" \
  --format="value(name)" \
  --quiet >/dev/null 2>&1; then
  echo "    Artifact Registry ${AR_REPO} already exists."
else
  gcloud artifacts repositories create "${AR_REPO}" \
    --project="${PROJECT_ID}" \
    --location="${REGION}" \
    --repository-format=docker \
    --description="Otto render & posting-guard Cloud Run container images" \
    "${BILLING_PROJECT_ARGS[@]}" \
    --quiet
fi

echo "==> 5. Ensure dedicated least-privilege Service Accounts (never reuse default Compute SA)"
ensure_sa() {
  local sa_id="$1"
  local display_name="$2"
  if gcloud iam service-accounts describe "${sa_id}@${PROJECT_ID}.iam.gserviceaccount.com" \
    --project="${PROJECT_ID}" \
    "${BILLING_PROJECT_ARGS[@]}" \
    --format="value(email)" \
    --quiet >/dev/null 2>&1; then
    echo "    Service account ${sa_id} already exists."
  else
    gcloud iam service-accounts create "${sa_id}" \
      --project="${PROJECT_ID}" \
      --display-name="${display_name}" \
      "${BILLING_PROJECT_ARGS[@]}" \
      --quiet
  fi
}

ensure_sa "otto-render-runtime" "Otto Cloud Run Render Worker Runtime"
ensure_sa "otto-ai-gateway" "Otto Cloudflare AI Gateway Vertex Caller"
ensure_sa "otto-ci-deployer" "Otto GitHub Actions WIF Deployer"

echo "==> 6. Bind least-privilege IAM roles"
# Runtime SA: read secrets only
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:otto-render-runtime@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor" \
  --quiet

# AI Gateway SA: Vertex AI inference only
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:otto-ai-gateway@${PROJECT_ID}.iam.gserviceaccount.com" \
  --role="roles/aiplatform.user" \
  --quiet

# CI Deployer SA: push images, deploy Cloud Run, act as runtime SA
for role in roles/run.admin roles/artifactregistry.writer roles/iam.serviceAccountUser; do
  gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
    --member="serviceAccount:otto-ci-deployer@${PROJECT_ID}.iam.gserviceaccount.com" \
    --role="${role}" \
    --quiet
done

echo "==> 7. Configure keyless GitHub Actions Workload Identity Federation (WIF)"
PROJECT_NUMBER=$(gcloud projects describe "${PROJECT_ID}" --format="value(projectNumber)" --quiet)

if ! gcloud iam workload-identity-pools describe github-actions \
  --project="${PROJECT_ID}" \
  --location="global" \
  "${BILLING_PROJECT_ARGS[@]}" \
  --format="value(name)" \
  --quiet >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create github-actions \
    --project="${PROJECT_ID}" \
    --location="global" \
    --display-name="GitHub Actions Pool" \
    "${BILLING_PROJECT_ARGS[@]}" \
    --quiet
fi

if ! gcloud iam workload-identity-pools providers describe github-oidc \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="github-actions" \
  "${BILLING_PROJECT_ARGS[@]}" \
  --format="value(name)" \
  --quiet >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers create-oidc github-oidc \
    --project="${PROJECT_ID}" \
    --location="global" \
    --workload-identity-pool="github-actions" \
    --display-name="GitHub OIDC Provider" \
    --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository == '${GITHUB_REPO}'" \
    "${BILLING_PROJECT_ARGS[@]}" \
    --quiet
fi

gcloud iam service-accounts add-iam-policy-binding \
  "otto-ci-deployer@${PROJECT_ID}.iam.gserviceaccount.com" \
  --project="${PROJECT_ID}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-actions/attribute.repository/${GITHUB_REPO}" \
  "${BILLING_PROJECT_ARGS[@]}" \
  --quiet

echo ""
echo "Bootstrap complete!"
echo "GitHub Secret GCP_WIF_PROVIDER:"
echo "  projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-actions/providers/github-oidc"
echo "GitHub Secret GCP_DEPLOY_SA_EMAIL:"
echo "  otto-ci-deployer@${PROJECT_ID}.iam.gserviceaccount.com"
echo ""
echo "Next steps:"
echo "  1. Create Secret Manager entries otto-worker-token-{dev,uat,live} and mirror into Cloudflare Worker secrets (cf)."
echo "  2. Set up a GCP Billing Budget Alert on ${BILLING_ACCOUNT} at 50%/80%/95% of your credits."
echo "  3. Configure Cloudflare AI Gateway BYOK provider 'Google Vertex AI' using otto-ai-gateway."
