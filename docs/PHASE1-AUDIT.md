# Kaskade Intelligence Hub — Phase 1: Repository Audit & Implementation Plan

Status: Phase 1 complete, Phase 2 (UI with demonstration data) delivered. Phases 3–7 are not started and need approval.

## 1. Audit of the existing application

| Area | Finding |
|---|---|
| Framework | No framework. One self-contained `index.html` (HTML, CSS and vanilla JavaScript). No build step. |
| Hosting | Static GitHub Pages, at `/kaskade/` in the `naekitakadoportfolio.github.io` repository. |
| Routing | Hash routing (`#overview`, `#m3` for a merchant profile). One `route()` function and one `RENDER` map. |
| Database | None. Data lives in in-memory arrays (`M` for CRM merchants, `SIG`, `DC` for discovered companies). Changes reset on reload. Saved searches use `localStorage`. |
| Authentication | None. The page is public but marked `noindex` and holds only fictional data. |
| Design system | Midnight Financial Intelligence. CSS custom properties (`--bg`, `--card`, `--em`, `--tq`, `--gold` …), Inter with tabular numerals, a 12-column bento grid, and badges (`tier`, `vtag`, `aitag`, `utag`, `dtag`). |
| CRM data model | Merchant: name, industry, footprint, volume band (`lo`/`hi`, or null for Unknown), basis, 7 dimension scores of `[0–5, confidence]`, stage index, decision maker, evidence `[text, source, V/AI/U]`, history, notes, approval flag. |
| Bento dashboard and navigation | Sidebar driven by `NAV`, with groups. It collapses to icons under 1100px and becomes a drawer under 700px. |
| API integrations | None. No external calls of any kind. |
| Reusable components | Tier, confidence and score badges; track bars; the `.card` and `.bento` spans; the stacked mobile table; the `setStage()` approval guard; `esc()` for safe rendering. |

### Architectural limitations (reported before major changes)

1. **No persistence.** A real research engine needs a database. Recommendation: Supabase (Postgres) — see `db/001_discovery_intelligence.sql`.
2. **No server.** API keys can't be stored safely in a static page, and SEC EDGAR, Companies House and GDELT shouldn't be called from a browser. Connectors must run server-side (Supabase Edge Functions or a small Node service).
3. **Single file.** It's fine for a demo but will get hard to maintain. Phase 2b should port it to React + TypeScript (Vite), reusing the same design tokens and component patterns.
4. **Two scoring models.** The CRM uses the original seven dimensions (with an eligibility dimension). Discovery uses the new configurable 25/20/15/15/10/10/5 model, with eligibility as a pass/fail gate. On promotion, Discovery maps its scores onto the CRM model. They should be unified into one `qualification_models` configuration once Max confirms the weights.

## 2. What Phase 2 changed (non-destructive)

- `kaskade/index.html`: added a **Discovery Intelligence** nav group and 8 views (`#discovery`, `#dsearch`, `#sources`, `#webres`, `#dsignals`, `#airesearch`, `#qualify`, `#usage`). All existing CRM views and behaviour are unchanged.
- Promoting a company appends a new CRM record. Merging appends history to an existing record. Nothing is overwritten or deleted.
- New files: this audit, the migration, the connector docs, `src/connectors/adapter.ts` (interfaces only) and `README.md`.

## 3. Phase plan — files and structures affected

| Phase | Files affected | Database structures | Needs approval for |
|---|---|---|---|
| 3. SEC EDGAR + Companies House | `src/connectors/sec-edgar.ts`, `src/connectors/companies-house.ts`, `supabase/functions/discover/` | Writes to `discovered_companies`, `company_evidence`, `research_activity_logs`; reads `source_connectors` | A Companies House API key; a declared User-Agent contact email for SEC |
| 4. Website research + signals | `src/connectors/website.ts`, `src/connectors/gdelt.ts`, `src/connectors/wikidata.ts`, `src/lib/robots.ts`, `src/lib/throttle.ts` | `technology_observations`, `company_signals`, `company_evidence` | The per-domain page budget; the list of approved sources |
| 5. AI research + qualification | `supabase/functions/research/`, `src/lib/prompts.ts`, `src/lib/scoring.ts` | `research_summaries`, `qualification_scores` | A Claude API key and the daily run cap |
| 6. CRM integration | `src/lib/crm-sync.ts`, Salesforce field map | Links `company_profiles.crm_account_id` | Salesforce sandbox and admin credentials from Kaskade |
| 7. Testing, security, docs | `tests/`, rate-limit and RLS policies | RLS policies, retention jobs | A security review before any production deploy |

## 4. Guardrails carried into every phase

- No transaction volumes, payment relationships, financial figures, compliance status or contact details are fabricated. A missing value is stored as `NULL` with an `unknown` status.
- Every claim is stored as a `verified_fact`, `inference` or `unknown`, with a source URL and retrieval time.
- AI runs only on records a user selected or on an approved discovery job, after deduplication and against cached evidence.
- No outreach is sent automatically. Promotion into an outreach workflow needs a named human approval.
- No LinkedIn scraping, no bypassing logins, CAPTCHAs or paywalls, and robots.txt is always honoured.
- Nothing is deployed to production without approval.
