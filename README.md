# Kaskade Intelligence Hub — discovery prototype

**Live demo:** https://kaskade-hub.github.io/

A frontend prototype of Kaskade's strategic merchant acquisition system: a Strategic CRM plus the new **Discovery Intelligence** research engine. Every merchant, person, signal, URL and figure is **fictional demonstration data**. No external service is connected and no email is ever sent.

## What's inside

| Path | Contents |
|---|---|
| `index.html` | The app: Strategic CRM (overview, accounts, profiles, pipeline, outreach approval) plus Discovery Intelligence (discovery, sources, website research, signals, AI research, qualification model, cost & usage) |
| `docs/PHASE1-AUDIT.md` | Repository audit, limitations, phase-by-phase plan with affected files |
| `db/001_discovery_intelligence.sql` | Postgres/Supabase migration for the 12 discovery tables, plus qualification models, views and RLS (not applied) |
| `docs/CONNECTORS.md` | Connector registry: cost, auth, rate limits, usage restrictions, env vars, cost controls |
| `src/connectors/adapter.ts` | TypeScript adapter contracts (interfaces only) |

## Run locally

Open `index.html` in a browser, or serve this folder:

```
npx serve .
```

## Status

- Phase 1: repository audit and data architecture — done
- Phase 2: Discovery Intelligence UI with demonstration data — done
- Strategic Merchant Discovery upgrade, Track A (prototype): Hub Overview with roadmap, Discovery Engine (10 filters, research history), Web Intelligence, AI Research Agent (commands, hypotheses, token and cost tracking, caching), Decision Maker Finder (role map, Sales Navigator manual verification), Whale Scoring (per-score evidence, missing info, adjustments with audit trail, editable criteria), discovered-company intelligence profiles with Generate Merchant Briefing, Salesforce Handoff (field map, duplicate check, approval-gated CSV export), Developer Mode — done. See `docs/PHASE0-AUDIT-UPGRADE.md`
- Track B (private repo, Supabase, live connectors, Claude API): awaiting approval and Kaskade's inputs

Demo interactions (stage changes, merges, promotions, notes, overrides) last only until the page is reloaded. Saved searches are kept in your browser.

## Team sync (private Google Sheet)

`backend/Code.gs` is a Google Apps Script web app that stores questionnaire answers, Gloria's validations and imported leads in a private Google Sheet, so the team sees each other's changes within seconds. Setup steps are at the top of the file and in the Hub under Questionnaire → Team sync. No keys or data are stored in this repository: the Web app URL and team access code are entered in each person's browser.
