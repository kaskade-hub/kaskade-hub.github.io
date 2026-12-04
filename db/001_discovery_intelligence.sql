-- Kaskade Intelligence Hub · Discovery Intelligence schema
-- Migration 001 · Postgres / Supabase · NOT APPLIED to any database yet.
-- Additive only: no existing tables are altered or dropped.

create extension if not exists pg_trgm;   -- fuzzy name matching for duplicate detection

create type claim_status   as enum ('verified_fact','inference','unknown');
create type confidence_lvl as enum ('high','medium','low');
create type cost_tier      as enum ('free','restricted','paid');
create type job_status     as enum ('draft','approved','running','completed','failed','cancelled');
create type company_status as enum ('new','saved','ai_queue','researched','promoted','merged','archived');
create type tier_code      as enum ('A','B','C','insufficient','disqualified');

-- Approved sources: one row per provider, including its licence terms
create table research_sources (
  id                uuid primary key default gen_random_uuid(),
  name              text not null unique,
  cost              cost_tier not null,
  auth_required     text not null,             -- description only; never the key itself
  rate_limit_note   text not null,
  usage_terms       text not null,             -- licensing and commercial-reuse restrictions
  terms_url         text,
  approved          boolean not null default false,
  approved_by       text,
  approved_at       timestamptz,
  created_at        timestamptz not null default now()
);

-- Adapter configuration and runtime state per source
create table source_connectors (
  id                 uuid primary key default gen_random_uuid(),
  source_id          uuid not null references research_sources(id),
  adapter_key        text not null unique,      -- e.g. 'sec-edgar', 'companies-house'
  enabled            boolean not null default false,
  secret_env_var     text,                      -- NAME of a server-side env var, e.g. 'COMPANIES_HOUSE_API_KEY'
  max_requests_day   integer not null default 0,
  min_interval_ms    integer not null default 1000,  -- our own throttle
  cache_ttl_hours    integer not null default 168,
  last_success_at    timestamptz,
  last_error_at      timestamptz,
  last_error         text
);

-- User-approved discovery runs; no unbounded crawling
create table discovery_jobs (
  id               uuid primary key default gen_random_uuid(),
  connector_id     uuid not null references source_connectors(id),
  criteria         jsonb not null,
  page_budget      integer not null default 50 check (page_budget between 1 and 500),
  status           job_status not null default 'draft',
  approved_by      text,
  approved_at      timestamptz,
  started_at       timestamptz,
  finished_at      timestamptz,
  results_count    integer not null default 0,
  error            text,
  created_by       text not null,
  created_at       timestamptz not null default now()
);

create table discovered_companies (
  id                 uuid primary key default gen_random_uuid(),
  legal_name         text not null,
  normalized_name    text generated always as (lower(regexp_replace(legal_name, '\m(inc|ltd|llc|plc|limited|corp|co)\.?\M|[^a-z0-9 ]', '', 'gi'))) stored,
  primary_domain     text,
  registry_id        text,                      -- CIK, Companies House number, etc.
  registry_source    text,
  country_code       char(2),
  industry           text,
  business_model     text,
  mcc_code           text,
  keywords           text[] not null default '{}',
  status             company_status not null default 'new',
  duplicate_of       uuid references discovered_companies(id),
  crm_account_id     text,                      -- link to an existing Strategic CRM record
  discovered_by_job  uuid references discovery_jobs(id),
  first_seen_at      timestamptz not null default now(),
  last_refreshed_at  timestamptz,
  retain_until       date                       -- retention control
);
create unique index uq_company_registry on discovered_companies(registry_source, registry_id) where registry_id is not null;
create unique index uq_company_domain   on discovered_companies(lower(primary_domain)) where primary_domain is not null and duplicate_of is null;
create index ix_company_name_trgm       on discovered_companies using gin (normalized_name gin_trgm_ops);

create table company_profiles (
  company_id          uuid primary key references discovered_companies(id) on delete cascade,
  description         text,
  products_services   text,
  locations           text[],
  eligibility_gate    text not null default 'pending' check (eligibility_gate in ('pass','pending','fail')),
  eligibility_reason  text,
  assigned_verifier   text,                     -- e.g. 'gloria'
  last_verified_at    timestamptz,
  last_verified_by    text,
  updated_at          timestamptz not null default now()
);

-- Every claim the system holds, with attribution
create table company_evidence (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references discovered_companies(id) on delete cascade,
  dimension     text,                           -- qualification dimension key, if any
  claim         text not null,
  status        claim_status not null,
  confidence    confidence_lvl not null,
  source_id     uuid references research_sources(id),
  source_url    text,
  retrieved_at  timestamptz not null,
  published_at  timestamptz,
  verified_by   text,
  verified_at   timestamptz,
  created_at    timestamptz not null default now(),
  check (status <> 'verified_fact' or source_url is not null)
);

create table company_signals (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references discovered_companies(id) on delete cascade,
  category        text not null check (category in ('international_expansion','new_market','acquisition_partnership','funding','payment_infrastructure_change','crypto_adoption','new_initiative')),
  published_at    date not null,
  source_url      text not null,
  summary         text not null,                -- our own words; never the article text
  kaskade_relevance text not null,
  verification    text not null default 'unverified' check (verification in ('verified','unverified','disputed')),
  retrieved_at    timestamptz not null default now(),
  unique (company_id, source_url)
);

create table technology_observations (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references discovered_companies(id) on delete cascade,
  page_url      text not null,
  observation   text not null,                  -- e.g. 'hosted card fields from gateway X'
  kind          text not null check (kind in ('payment_method','checkout_tech','crypto_mention','location','product')),
  robots_allowed boolean not null,
  retrieved_at  timestamptz not null
);

create table research_summaries (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references discovered_companies(id) on delete cascade,
  model           text not null,
  sections        jsonb not null,               -- [{field, text, status, evidence_ids[]}]
  input_evidence  uuid[] not null,
  requested_by    text not null,                -- only user-selected records are researched
  tokens_in       integer, tokens_out integer,
  created_at      timestamptz not null default now()
);

create table qualification_models (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  weights     jsonb not null,                   -- {"tx":25,"infra":20,"crypto":15,"legit":15,"dm":10,"sig":10,"contact":5}
  tier_a_min  integer not null default 75,
  tier_b_min  integer not null default 55,
  min_evidenced_pct integer not null default 60,
  active      boolean not null default false,
  created_at  timestamptz not null default now()
);

create table qualification_scores (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references discovered_companies(id) on delete cascade,
  model_id        uuid not null references qualification_models(id),
  dimension_scores jsonb not null,              -- {"tx":{"score":4,"confidence":"medium","evidence_ids":[...]}, "dm":{"score":null}}
  total_points    integer,
  evidenced_pct   integer not null,
  tier            tier_code not null,
  override_tier   tier_code,
  override_note   text,
  override_by     text,
  scored_at       timestamptz not null default now(),
  check (override_tier is null or (override_note is not null and length(override_note) >= 10))
);

create table saved_searches (
  id          uuid primary key default gen_random_uuid(),
  owner       text not null,
  name        text not null,
  criteria    jsonb not null,
  created_at  timestamptz not null default now()
);

-- Activity, errors and API usage in one append-only log
create table research_activity_logs (
  id            bigint generated always as identity primary key,
  occurred_at   timestamptz not null default now(),
  actor         text not null,                  -- user or 'system'
  action        text not null,                  -- 'api_request','cache_hit','throttled','error','promote','merge','override','approve_outreach'
  connector_id  uuid references source_connectors(id),
  company_id    uuid references discovered_companies(id),
  http_status   integer,
  cost_units    numeric(12,4) default 0,
  detail        jsonb
);
create index ix_logs_daily on research_activity_logs (connector_id, occurred_at);

-- Daily usage check used by every adapter before a request
create view connector_usage_today as
select c.adapter_key, c.max_requests_day,
       count(l.*) filter (where l.action = 'api_request') as requests_today
from source_connectors c
left join research_activity_logs l on l.connector_id = c.id and l.occurred_at >= date_trunc('day', now())
group by c.adapter_key, c.max_requests_day;

-- Possible duplicates for analyst review (merging stays a human action)
create view possible_duplicates as
select a.id as company_id, b.id as candidate_id, similarity(a.normalized_name, b.normalized_name) as name_similarity
from discovered_companies a join discovered_companies b on a.id < b.id
where a.duplicate_of is null and b.duplicate_of is null
  and (similarity(a.normalized_name, b.normalized_name) > 0.6 or lower(a.primary_domain) = lower(b.primary_domain));

-- Row-level security: enable now, add role policies in Phase 7
alter table discovered_companies   enable row level security;
alter table company_evidence       enable row level security;
alter table research_summaries     enable row level security;
alter table qualification_scores   enable row level security;
alter table research_activity_logs enable row level security;
