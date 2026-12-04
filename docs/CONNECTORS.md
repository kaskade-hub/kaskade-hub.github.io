# Connector architecture & API integration notes

Each source gets its own adapter implementing `SourceAdapter` (see `src/connectors/adapter.ts`). Adapters run **server-side only**, read keys from environment variables, and go through one shared pipeline:

```
request → daily-cap check → cache lookup → throttle → robots/terms check → fetch → normalise → dedupe → store evidence + log
```

Nothing below is enabled yet. **Re-check every provider's current terms and limits before enabling an adapter (Phase 3/4).** The limits marked "our cap" are throttles we set ourselves.

| Source | Cost | Auth | Rate limit | Usage restrictions |
|---|---|---|---|---|
| SEC EDGAR (`data.sec.gov`, full-text search) | Free | No key. A declared `User-Agent` with contact email is required | SEC fair-access policy: max 10 requests/second | US government public data. Filings can contain third-party material. |
| UK Companies House API | Free | API key (HTTP Basic), env var `COMPANIES_HOUSE_API_KEY` | 600 requests per 5 minutes | Open Government Licence. Officer data is personal data under UK GDPR: store the minimum needed. |
| Wikidata SPARQL | Free | No key; descriptive `User-Agent` per Wikimedia policy | 60-second query timeout; our cap of 1 query every 2 seconds | CC0. Coverage of private merchants is patchy. |
| GDELT DOC/Events API | Free | None | No published SLA; our cap of 1 request every 5 seconds | Metadata is open with attribution. Articles stay the publishers' copyright: store URL + our own summary only. |
| Public merchant websites | Free | None | Our cap: 1 request per 10 seconds per domain; page budget per job | Each site's terms apply. robots.txt is honoured. No logins, CAPTCHAs, paywalls or anti-bot bypass. No LinkedIn. No personal contact harvesting. |
| OpenCorporates (example "other approved source") | Restricted / paid | API key | Plan-based | Commercial reuse needs a licence. Leave disabled until one is approved. |
| Claude API | Paid | `ANTHROPIC_API_KEY` env var | Our cap: 25 research runs/day (configurable) | Only on user-selected records; input is cached, cited evidence only. |

## Environment variables (server-side only)

```
SEC_USER_AGENT="Kaskade Research ops@your-domain.example"
COMPANIES_HOUSE_API_KEY=
ANTHROPIC_API_KEY=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
RESEARCH_DAILY_AI_CAP=25
```

Never commit these. Never expose them to the browser bundle.

## Cost controls

1. Free official sources first; restricted or paid sources stay disabled until approved.
2. A cache TTL per connector (`source_connectors.cache_ttl_hours`).
3. Deduplication by registry ID, domain and fuzzy name before any AI run.
4. AI runs only on user-selected records or approved jobs, capped daily.
5. Every request, cache hit, throttle and error goes to `research_activity_logs`, which feeds the Cost & Usage view.
