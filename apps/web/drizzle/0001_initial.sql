-- Migration 0001: Initial Otto multi-tenant D1 schema (Better Auth + Unified Job Search Platform)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  image TEXT,
  plan_tier TEXT NOT NULL DEFAULT 'free',
  inbound_email_token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY NOT NULL,
  expires_at INTEGER NOT NULL,
  token TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ip_address TEXT,
  user_agent TEXT,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY NOT NULL,
  account_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token TEXT,
  refresh_token TEXT,
  id_token TEXT,
  access_token_expires_at INTEGER,
  refresh_token_expires_at INTEGER,
  scope TEXT,
  password TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS accounts_user_idx ON accounts(user_id);

CREATE TABLE IF NOT EXISTS verifications (
  id TEXT PRIMARY KEY NOT NULL,
  identifier TEXT NOT NULL,
  value TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS candidate_profiles (
  user_id TEXT PRIMARY KEY NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  cv_contact_email TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT 'Auckland, New Zealand',
  primary_market TEXT NOT NULL DEFAULT 'NZ',
  locale TEXT NOT NULL DEFAULT 'en-NZ',
  work_rights TEXT NOT NULL DEFAULT 'nz_citizen',
  work_rights_note TEXT NOT NULL DEFAULT '',
  preferred_cv_engine TEXT NOT NULL DEFAULT 'html_playwright',
  preferred_template TEXT NOT NULL DEFAULT 'default',
  spend_tier TEXT NOT NULL DEFAULT 'standard',
  salary_currency TEXT NOT NULL DEFAULT 'NZD',
  salary_min_annual INTEGER,
  include_super_or_kiwisaver INTEGER NOT NULL DEFAULT 1,
  languages_json TEXT NOT NULL DEFAULT '[]',
  target_roles_json TEXT NOT NULL DEFAULT '[]',
  deal_breakers_json TEXT NOT NULL DEFAULT '[]',
  behavioral_summary TEXT NOT NULL DEFAULT '',
  voice_dna TEXT NOT NULL DEFAULT '',
  master_cv_markdown TEXT NOT NULL DEFAULT '',
  custom_house_rules TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS job_postings (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  canonical_key TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'NZ',
  portal_source TEXT NOT NULL DEFAULT 'manual',
  ats_vendor TEXT,
  company TEXT NOT NULL,
  title TEXT NOT NULL,
  location TEXT,
  source_url TEXT,
  host_trust_class TEXT NOT NULL DEFAULT 'unverified',
  posting_guard_verdict TEXT NOT NULL DEFAULT 'pending',
  posting_guard_counts_json TEXT NOT NULL DEFAULT '{}',
  cleaned_text_r2_key TEXT,
  baseline_hash TEXT,
  liveness_status TEXT NOT NULL DEFAULT 'unknown',
  repost_count INTEGER NOT NULL DEFAULT 0,
  posted_date TEXT,
  deadline_date TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS job_postings_user_key_uidx ON job_postings(user_id, canonical_key);
CREATE INDEX IF NOT EXISTS job_postings_user_market_idx ON job_postings(user_id, market);

CREATE TABLE IF NOT EXISTS job_evaluations (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  posting_id TEXT NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
  overall_score_100 INTEGER NOT NULL,
  holistic_score_5 REAL NOT NULL,
  recommendation TEXT NOT NULL,
  eligibility_verdict TEXT NOT NULL,
  language_verdict TEXT NOT NULL,
  evidence_tier TEXT NOT NULL,
  legitimacy_tier TEXT NOT NULL,
  scorecard_json TEXT NOT NULL,
  spend_tier TEXT NOT NULL,
  model_used TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS job_evaluations_user_posting_idx ON job_evaluations(user_id, posting_id);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  posting_id TEXT REFERENCES job_postings(id) ON DELETE SET NULL,
  evaluation_id TEXT REFERENCES job_evaluations(id) ON DELETE SET NULL,
  workflow_instance_id TEXT,
  company TEXT NOT NULL,
  role TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'NZ',
  status TEXT NOT NULL DEFAULT 'evaluated',
  fit_score_100 INTEGER,
  holistic_score_5 REAL,
  cv_engine TEXT NOT NULL DEFAULT 'html_playwright',
  cv_pdf_r2_key TEXT,
  cv_source_r2_key TEXT,
  cover_pdf_r2_key TEXT,
  cover_source_r2_key TEXT,
  form_answers_json TEXT,
  outreach_drafts_json TEXT,
  role_change_snapshots_json TEXT,
  offer_comp_json TEXT,
  next_followup_at INTEGER,
  applied_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS applications_user_status_idx ON applications(user_id, status);

CREATE TABLE IF NOT EXISTS company_research_cache (
  normalized_company TEXT PRIMARY KEY NOT NULL,
  company_name TEXT NOT NULL,
  market TEXT NOT NULL DEFAULT 'NZ',
  payload_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS story_bank (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  star_reflection_json TEXT NOT NULL,
  provenance_source TEXT NOT NULL DEFAULT 'user_verified',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS story_bank_user_idx ON story_bank(user_id);

CREATE TABLE IF NOT EXISTS usage_quotas (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_key TEXT NOT NULL,
  action TEXT NOT NULL,
  used_count INTEGER NOT NULL DEFAULT 0,
  estimated_tokens INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS usage_quotas_user_period_action_uidx
  ON usage_quotas(user_id, period_key, action);
