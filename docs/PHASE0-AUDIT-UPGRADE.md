# Kaskade Intelligence Hub — Strategic Merchant Discovery Upgrade
## Phase 0: Audit and Implementation Plan (for approval)

Audited: `kaskade/` in `naekitakadoportfolio.github.io` at commit `8d99c62`. Live at https://naekitakadoportfolio.github.io/kaskade/
Track A was approved and shipped on 2026-12-04: bugs B1–B6 fixed, the six modules added, and all CRM views kept. Track B still needs approval.

---

## 1. What exists today

| Area | Current state |
|---|---|
| Frontend | A single `index.html` (711 lines): HTML, CSS and vanilla JS. No framework or build step. |
| Backend | None. A static GitHub Pages site. |
| Database | None. In-memory arrays: `M` (CRM merchants, 8), `DC` (discovered companies, 9), `DSIG`, `SRC`. Saved searches go to `localStorage`. Everything else resets on reload. |
| Authentication | None. The page is public, `noindex`, fictional data only. |
| Routing | Hash routes through `route()` and the `RENDER` map. 18 views, plus `#m{n}` merchant profiles. |
| Design system | Midnight Financial Intelligence tokens, Inter, a 12-column bento grid, and evidence badges (`vtag`, `aitag`, `utag`, `dtag dF/dI/dU`). |
| API integrations | None. Claude, website research and all connectors are simulated. |
| Designed but not applied | `db/001_discovery_intelligence.sql` (12 tables), `src/connectors/adapter.ts` (interfaces only). |

### Features that already exist (not to be rebuilt)

- **Strategic CRM** (system of record in the prototype): overview bento, account intelligence, strategic accounts, CRM merchant profiles, decision-makers table, outreach studio with approval gate, pipeline with an approval guard, market signals, reports, settings.
- **Discovery Intelligence**: discovery overview, merchant search (name, industry, country, model, merchant category, keywords) with saved searches, duplicate flag and merge, promote with two-click approval, assign to Gloria, a connector registry table, simulated website research, signal feed, a per-company AI research view (fact / inference / unknown), configurable weights with "Insufficient information" and overrides, and cost & usage.

### Reusable components

Tier, confidence and score badges · track and meter bars · `.card` / `.bento` / `.kv` / `.rc` layouts · stacked mobile tables · `setStage()` approval guard · `promote()` and `crmPrep()` · `dqual()` scoring · `esc()` output escaping · `toast()`.

---

## 2. Test results (automated browser run, 2026-12-04)

- All 18 views and merchant profiles route correctly. **No script errors.**
- No horizontal overflow at 1024px or 390px.
- The pipeline approval guard works: an account can't move to Contacted without an approved outreach.

### Bugs found

| # | Bug | Severity |
|---|---|---|
| B1 | The signal feed filter shows two buttons both labelled "New" (New market launch and New business initiative). | Low |
| B2 | Keyboard Enter doesn't open discovery rows (`data-ai` rows have a tabindex but no key handler). | Medium (accessibility) |
| B3 | Overrides keep only the latest entry. Earlier overrides are lost, so there is no audit trail. | Medium (the spec requires one) |
| B4 | "Today" is hard-coded to 2026-12-04. After today the 7/30/90-day filters drift and demo dates look stale. | Medium |
| B5 | Website research retrieval times come from a placeholder formula, not a recorded time. | Low |
| B6 | Every overview signal shows the same icon regardless of category. | Low |
| B7 | Two scoring models: the CRM uses the original 7 dimensions (with eligibility), Discovery uses 25/20/15/15/10/10/5 (with contactability). Promotion maps between them. | Design debt |

### Incomplete functionality

- No persistence, so nothing survives a reload.
- No live connectors. GitHub Pages can't hold keys or run server-side requests.
- Discovered companies have a research file, but no dedicated intelligence profile like CRM merchants have.

---

## 3. Gap analysis against the upgrade spec

| Spec phase | Already there | Missing |
|---|---|---|
| 1 Discovery engine | Search on 6 fields, saved searches, connector registry, simulated website research | Filters: company size, crypto adoption, international expansion, public announcements. Research history. Per connector: last successful sync, records retrieved, errors. Website extraction of business model, expansion and announcements. |
| 2 AI research assistant | Per-company AI view, daily run cap, cache reuse, fact / inference / unknown | A command-style assistant with the example commands. A separate **hypothesis** category. Token tracking and cost estimates. |
| 3 Decision-maker intelligence | CRM decision-maker table | Role map (Founder → Payment Ops Director). Source, verification date and confidence per person. **Sales Navigator manual verification workflow.** |
| 4 Whale qualification | Configurable weights, 5 classifications, overrides | Per-score explanation, evidence, source URLs, missing info. Tier names (Strategic whale, Potential whale, Nurture). Override audit trail (B3). Editable criteria text. A size-doesn't-equal-score rule. |
| 5 Merchant intelligence profile | CRM profile for CRM records | A dedicated profile for every discovered company with all 15 sections. **Generate Merchant Briefing** button. |
| 6 Salesforce handoff | Promote to CRM, duplicate merge | CSV export, Salesforce field mapping, lead source attribution, evidence links in export. API-ready layer. |
| 7 Developer Mode | Cost & usage view (requests vs caps, errors) | Token usage, estimated costs, research job history, database usage, cached records, free-vs-paid summary. |
| 8 Design | Midnight system, bento | Overview cards: strategic accounts, recent merchant briefings, research cost dashboard. |

Your screenshot's six modules map onto the spec, so I propose them as the Hub's navigation: **Discovery Engine** (Phase 1) · **Web Intelligence** (website research) · **AI Research Agent** (Phase 2) · **Decision Maker Finder** (Phase 3) · **Whale Scoring** (Phase 4) · **Salesforce Handoff** (Phase 6). The overview gets that card as a "Development roadmap" panel, with each module's real status.

---

## 4. Proposed file changes

### Track A — prototype (static, no cost, can ship before a call)

| File | Change |
|---|---|
| `kaskade/index.html` | Fix B1–B6. Regroup Discovery navigation into the 6 modules. Add the size, crypto, expansion and announcement filters. Add research history. Add connector sync stats. Add the AI assistant command panel with a hypothesis tag and token/cost meter. Add the Decision Maker Finder with the Sales Navigator manual-entry form. Add per-score explanation, sources and missing info. Add an override audit trail. Add discovered-company intelligence profiles and Generate Merchant Briefing. Add Salesforce Handoff (field map, duplicate check, CSV export). Add Developer Mode. Add the overview cards and roadmap. All additive; CRM views untouched. |
| `kaskade/docs/SALESFORCE-MAPPING.md` | New: field map, lead source values, duplicate rules. |
| `kaskade/README.md` | Update the status and feature list. |

The CSV download works on GitHub Pages. It's blocked only inside the claude.ai artifact preview.

### Track B — production foundation (architectural, needs your approval and costs nothing until keys are added)

| Path | Purpose |
|---|---|
| New private repo `kaskade-intelligence-hub` | Vite + React + TypeScript app ported from the prototype's design tokens and components. Kaskade's real data must not live in your public portfolio repo. |
| `supabase/migrations/001_*.sql`, `002_*.sql` | Schema (below). |
| `supabase/functions/discover`, `research`, `briefing`, `export` | Server-side connectors and Claude calls. Keys from env vars only. |
| `src/connectors/*.ts` | One adapter each: SEC EDGAR, Companies House, Wikidata, GDELT, website. |
| `.env.example` | Variable names only, no values. |
| `tests/` | Scoring, dedupe, robots/throttle, and the approval guard. |

---

## 5. Proposed database changes — migration 002 (additive; 001 unchanged)

```sql
alter type claim_status add value 'hypothesis';
alter table discovered_companies add column size_band text, add column size_source_url text;  -- e.g. '1,000–5,000 employees'

create table connector_sync_runs (id uuid pk, connector_id fk, started_at, finished_at, status, records_retrieved int, error text);
create table decision_makers (
  id uuid pk, company_id fk, role_category text check (role_category in ('founder','ceo','cfo','coo','chief_payments_officer','head_of_payments','head_of_treasury','vp_finance','payment_ops_director')),
  full_name text,                -- null unless reliably sourced
  title text, profile_url text, source_url text,
  verification_method text check (verification_method in ('public_source','sales_navigator_manual','user_provided')),
  verified_at timestamptz, confidence confidence_lvl);
create table sales_nav_verifications (id uuid pk, decision_maker_id fk, linkedin_url text, confirmed_title text,
  company_relationship text, mutual_connection_notes text, introduction_path text, research_notes text, recorded_by text, recorded_at timestamptz);
  -- entered by hand; nothing is harvested from LinkedIn
create table score_adjustments (id uuid pk, score_id fk, dimension text, old_value int, new_value int, reason text not null, adjusted_by text, adjusted_at timestamptz);  -- audit trail
alter table qualification_models add column criteria jsonb;   -- editable criteria text once Max confirms the ideal merchant profile
create table merchant_briefings (id uuid pk, company_id fk, summary_id fk, body jsonb, model text, generated_by text, generated_at timestamptz);
create table ai_usage (id bigint pk, occurred_at, feature text, company_id fk, model text, tokens_in int, tokens_out int, est_cost_usd numeric(10,4), cache_hit bool);
create table salesforce_field_map (hub_field text pk, sf_object text, sf_field text, transform text);
create table crm_exports (id uuid pk, exported_by, exported_at, company_ids uuid[], format text, duplicate_check jsonb);
```

Estimated costs are calculated from per-token prices held in config, checked against Anthropic's published pricing at build time and never hard-coded.

---

## 6. Order and approvals

1. ✅ Phase 0 audit (this document)
2. Track A prototype upgrade (≈ 1 session, no cost)
3. Track B repo + migrations (needs approval: new private repo, Supabase project on the free tier)
4. Connectors (needs approval: Companies House key, SEC User-Agent email)
5. Website research → 6. Evidence and dedupe → 7. AI assistant (needs approval: Claude API key and daily cap)
8. Qualification → 9. Decision makers → 10. Salesforce export → 11. Testing, security, docs

No production deploy and no paid API usage without explicit approval.
