# Kaskade Hub: production acceptance report

- **Production URL:** https://kaskade-hub.github.io/ (Pipeline is the default page)
- **Frontend commit:** see the latest commit on `main` (this report was written at `8179155` plus this file)
- **Backend:** Google Apps Script project "Kaskade Hub sync", web app deployment version 16, owned by the administrator's Google account. Scheduled triggers run the saved project code ("Head").
- **Production data store:** private Google Sheet "Kaskade Hub — Team data", tabs `Store` (records), `Activity` (audit log), `Runs` (job log), `Inbound`.
- **Test date:** 7 December 2026, about 13:00–13:25 Asia/Taipei.

Status key:
- **PASS:** run against production and passed.
- **FAIL:** run and failed.
- **PENDING VERIFICATION:** can't be proven yet.
- **BLOCKED:** needs someone else.

## 1. Demo removed from production

| Requirement | Status | Evidence |
|---|---|---|
| Pipeline is the default landing page | PASS | Fresh browser opens `#pipe` |
| Fictional records removed from production views and navigation | PASS | Production navigation shows only Pipeline, Applications, Questionnaires & sign-in, plus Max's contacts and Email settings for the administrator. Old demo routes redirect to Pipeline. No sample merchant names appear |
| Demo isolated and cannot write to production | PASS | Demo only at `?demo=1`, labelled "DEMO ENVIRONMENT". Every backend call is blocked in demo mode. Test: 0 network calls to the backend |
| Counters, lists, profiles and exports use production records only | PASS | All are computed from the private sheet's records. Demo arrays are filtered out unless `?demo=1` |
| Honest empty state | PASS | "No production records yet… Nothing on this page is sample data" when signed out |
| Settings page shows only production settings | PASS | Prototype cards (scoring weights, "pending inputs", "fictional" boundaries) are hidden in production. Only Email remains |

## 2. Production data persistence (tested on the live backend)

| Requirement | Status | Evidence |
|---|---|---|
| Discovery records saved to production | PASS | 513 lead records in the Store, every key and id unique (checked after the id repair below) |
| Website research updates the correct record | PASS | e.g. Skycity Entertainment Group: "Website describes itself as…" labelled CREDIBLE INDICATION, URL https://skycity.co.nz/, date 2026-12-07 |
| Evidence, source URLs and timestamps persist | PASS | As above. Registry records carry a Companies House URL and date |
| Stage changes persist across logout and login | PASS | Test record moved by Gloria was read back by Max in a separate session, and the reverse |
| Gloria's call notes persist | PASS | Notes and decision-maker read back by Max |
| Max's approval persists | PASS | Read back by Gloria: stage Outreach Approved, approval Approved |
| Audit log names the correct user and action | PASS | "Nae (admin) … new → Research Qualified", "Gloria (gloria) … → Gloria Validated", "Max (max) … → Outreach Approved", "Max (max) push cfg:exportlog" |
| Excel export contains production records | PASS | "All leads" export: 513 rows × 29 columns. "Approved for outreach": the one approved test record |
| Refreshing the page doesn't lose data | PASS | After clearing the browser copy and reloading, the Hub rebuilt all 513 records from the sheet |
| Repeated discovery doesn't create duplicates | PASS | A second run added 0 records: it found 9 excluded and 7 duplicates and skipped them |
| Test record isolated and removed | PASS | "ZZ ACCEPTANCE TEST - delete me" (id 9990000001) was retired by the administrator after testing, and no longer appears |

### Defects found during production testing and fixed

1. **Duplicate ids.** The first discovery code could give two different companies the same id. 193 Store rows shared ids. Fixed with a unique id generator. A one-off repair gave those 193 rows new keys, and nothing was deleted. Afterwards: 513 keys and 513 ids are all unique, and 512 company names are unique (the 2 "Test" applications Nae submitted earlier share a name).
2. **Automatic stage changes credited to whoever was signed in.** When Max's session opened Pipeline, the Hub recorded 93+ automatic "Discovered → Potential Fit" changes under Max's name. Fixed: only the administrator's session now records automatic stage changes. The earlier audit rows remain, credited to Max.
3. **Retired in-browser sweep still running.** The old browser-side search ran once from Max's session at about 13:18 and added 30 real companies (for example BETFRED LIMITED and WILLIAM HILL LIMITED, ids 9990000002–9990000031). Their audit rows say "Max", but nobody added them by hand. The sweep is now removed; the server jobs replace it. The 30 records are real public-source companies and were kept.
4. **Lost first discovery run.** The first run saved leads only at the end, so an Apps Script time-out lost them. Leads are now saved first, and website research is a separate, resumable job.

## 3. Background jobs

| Requirement | Status | Evidence |
|---|---|---|
| Daily discovery trigger exists and is enabled | PASS (exists) | Triggers page: `dailyDiscovery`, time-based, Head |
| Hourly website research trigger exists and is enabled | PASS (exists) | Triggers page: `hourlyResearch`, time-based, Head |
| Daily discovery has run unattended | **PENDING VERIFICATION** | First scheduled run is about 6 AM. Earlier rows labelled "Daily schedule" (04:42 Taipei) were runs started from the editor, not the trigger. Runs are now labelled "Editor run" unless a trigger started them |
| Hourly research has run unattended | **PASS** | Triggers page: last run 7 Dec 2026 13:35:43 (Asia/Taipei). Runs log: trigger "Hourly research", 8 sites tried, 7 researched, 1 unreachable, 13 seconds, no browser open |
| Correct spreadsheet and deployment | PASS | Script property SHEET_ID points to the production sheet. Triggers run the saved code |
| Job logging | PASS | `Runs` tab: start time, trigger, source, status, found, added, excluded, duplicates, error, seconds |
| A failing website doesn't stop the queue | PASS | Each site is marked before it's fetched and saved after. A failure (e.g. Allwyn Greece, HTTP 403) is recorded as UNKNOWN evidence and the batch continues |
| Re-running is safe | PASS | Discovery de-duplicates by name and domain. Research skips records already attempted |
| Quotas and runtime limits | PASS (by design) | Research stops at 240 s, under the 6-minute Apps Script limit. 8 sites an hour by schedule, at most 15 by hand. Searches are capped at 300 a day |
| Manual fallback | PASS | "Run discovery now" and "Research next 10 websites" in Pipeline (Max or administrator) |

**Known limitation:** Apps Script can't set a timeout on a single web request, so a very slow website can use a whole run. That's why research is about 8 sites an hour. At release, 6 of about 170 sites with a website had been researched, and the rest wait in the backlog.

## 4. Security and access rotation

| Requirement | Status | Evidence |
|---|---|---|
| Three new high-entropy codes (admin, Gloria, Max) | PASS | 64 hex characters each, made from two random UUIDs. Stored server-side only as SHA-256 hashes |
| Codes not in frontend, commits, logs or reports | PASS | Written only to the private sheet tab "Access codes - delete after copying". The execution log only names that tab |
| Old personal codes revoked | PASS | All three previous codes return "unauthorised" |
| Legacy shared team code revoked | PASS | Returns "unauthorised". The backend no longer accepts any shared code |
| Gloria can't use administrator functions | PASS | Blocked on the server: email settings, imports config, deleting, running discovery or research, approving outreach, recording Max's approval, editing Max's answers |
| Max can run discovery and approve or reject | PASS | Approval saved. Discovery and research are allowed for the max role |
| Max can't use administrator-only settings | PASS | `cfg:email` refused for max. He also can't change Gloria's outcome |
| Signed-out visitors can't read records | PASS | `pull` without a code returns "unauthorised" |
| Role checks can't be bypassed by calling the backend directly | PASS | All the checks above were made by calling the backend directly, not through the interface |
| Data-changing operations validated on the server | PASS | Stage transitions, approvals, questionnaire opening, settings, deletes |
| No private or confidential data in public files | PASS (string scan) | No keys, codes, sheet ID, pricing or Sumsub details in the repository |

**Code delivery:** the new codes are in the private sheet tab **"Access codes - delete after copying"** in "Kaskade Hub — Team data", which only the administrator can open. Copy each code to its owner through a private channel, then delete the tab.

## 5. Merchant workflow (isolated test record on production)

| Step | Status |
|---|---|
| Open profile, see evidence, eligibility, score and confidence | PASS (browser test). Production test record seen in Max's queue |
| Assign to Gloria | PASS |
| Save Gloria's outcome | PASS |
| Max reviews and approves | PASS |
| Export the approved list | PASS |
| Audit identities | PASS |
| No automatic outreach | PASS. Nothing in the system sends to merchants. Questionnaire links are copied by hand, only after Max opens the questionnaire |
| Unknown volume stays UNKNOWN; no "hot" lead without verified volume and validation | PASS. All 513 exported rows show volume_evidence UNKNOWN |

## 6. Production labels

| Requirement | Status |
|---|---|
| Separate counters: discovered, unique, websites researched, research backlog, research qualified, Gloria validated, Max approved, activated | PASS |
| Current-stage counts for every stage, including Nurture, Rejected and Insufficient Information | PASS |
| Last successful discovery, last successful research, background-job health, connector failures (24 h) | PASS. Shows "PENDING VERIFICATION" until a triggered run is logged |

## Remaining limitations

- **Unattended runs are not proven yet** (see section 3 and the addendum).
- **Website research is slow** (about 8 sites an hour), so most records stay "Potential Fit" until researched.
- **Companies House "gaming" results are noisy:** the search uses software-industry codes.
- **Licences named on websites aren't checked** with the regulator.
- **No merchant has a confirmed volume yet**, so there are no hot leads.

## Action needed from Max

1. Use only the new personal code that Nae sends you privately.
2. Approve or edit the merchant questionnaire wording, then enter the reply-to email and privacy contact and approve it in Pipeline → Merchant questionnaire.
3. Approve the scoring model (the 25/20/20/15/10/10 weights). Until then, scores stay labelled preliminary.
4. Send his historical contact exports (CSV or Excel). No passwords.
5. Confirm with compliance: the OFAC list, and whether merchants that aren't US-registered but serve US customers are acceptable.

## Action needed from Gloria

1. Sign in with her new personal code (Questionnaires & sign-in → Team sync).
2. Work Pipeline → Research qualified (and Potential fit while research catches up): Start Gloria review, then record the call. Volume must be marked merchant-confirmed or source-verified, otherwise it stays UNKNOWN.
3. Send validated merchants to Max.

## Addendum: verification at 13:52 (Asia/Taipei)

- **Hourly website research ran on its own: PASS.** Started by the trigger at 13:35:43. It researched 7 sites and recorded 1 as unreachable. Researched records went from 7 to 14.
- **Daily discovery: PENDING VERIFICATION.** It has not fired yet; the first scheduled run is about 6 AM. Fallback until then: "Run discovery now" in Pipeline.
- **Timestamps:** Runs log rows written before version 14 show times shifted by the sheet's time-zone setting (for example, the 13:35 run is listed as 21:35Z the previous day). From version 14 the log stores exact timestamps.
- **Browser clean-up:** the test sessions' stored codes and sign-in were removed from the browser used for testing.

## Patch: audit trail and research efficiency (7 Dec 2026, 14:00–14:15 Taipei, backend version 16)

### 1. Correcting who did what in the audit log

Nothing was deleted or rewritten. The original actor stays in column B of `Activity`. The correction goes in new columns E–G (`corrected_actor`, `correction_time`, `correction_reason`), and each correction run adds a summary row (action `audit-correction`).

| Correction | Rows | Status |
|---|---|---|
| Automatic stage changes, relabelled **SYSTEM / AUTOMATED PROCESS** | 287 stage rows + 3 save rows = 290 | PASS |
| Rows from the retired in-browser search, relabelled **LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED** | 30 stage rows + 4 save rows (one is the `cfg:sweep` marker) | PASS |
| Lead records created by that search: given a `provenance` note; ids, dates and source data kept | 31 records | PASS |
| Acceptance-test actions made under the Max and Gloria test logins, relabelled **ACCEPTANCE TEST / ADMINISTRATOR TEST SESSION** | 17 rows | PASS |
| Max or Gloria rows still credited to them | 0. Neither has performed any action yet | PASS |
| New automatic stage changes logged as SYSTEM, not as the signed-in person | Server labels them "SYSTEM / AUTOMATED PROCESS (sent from …'s session)" | PASS (backend test) |

The earlier figure of 93 automatic changes was a count taken partway through. The full count across all of Max's test sessions was 287.

### 2. Website research throughput

**Cause:**
- Apps Script can't set a timeout on a single web request, and sites were fetched one after another, so one slow site held up the whole run.
- The robots.txt check doubled the requests per site.
- A hung site could leave a run stuck until Apps Script's 6-minute limit.

**Changes:**
- Sites are fetched in batches with `fetchAll`. At most `RESEARCH_BATCH` sites are fetched at once (default 5), one request per site.
- Each run stops starting new batches after `RESEARCH_BUDGET_S` seconds (default 150) and handles at most `RESEARCH_PER_RUN` sites (default 30). All three are Script properties.
- Each site gets a separate outcome:
  - `evidence`
  - `no-evidence` (reachable, nothing relevant)
  - `blocked` (robots.txt, 401/403 or a bot check, never bypassed)
  - `unreachable` (DNS failure, 404/410, or 3 failed tries)
  - `temp-fail` (429/5xx/timeout, retried after 1 h, 4 h, then 24 h)
- Reachable sites are re-checked after `RECHECK_DAYS` (default 30). If the page hasn't changed (same hash), only the last-checked date is updated.
- Website evidence is replaced, never stacked. It stays on the same record id.
- Tier A (iGaming and Forex) records go first. Only valid official-site domains are fetched.
- **Note:** there is still no per-request timeout, because Apps Script doesn't offer one. The time budget limits the damage instead.

**Production result:** one run researched **30 sites in 40 seconds**. Before, it was about 8 an hour, and one run spent 360 seconds on a single site. The breakdown: 17 with evidence, 3 with no evidence, 4 blocked, 5 unreachable, 1 to retry. Across all records now: 32 evidence, 5 no evidence, 8 blocked, 7 unreachable, 3 waiting to retry, 6 from the earlier version.

**Quota note:** a consumer Google account allows about 90 minutes a day of trigger runtime. Hourly runs of at most about 2.5 minutes stay inside that.

### 3. Discovery quality: categories

- **Companies House "gaming"** now searches only SIC 58210 (games publishing). It no longer includes 62012 (general software).
- **Every lead now has** `category`, `categoryConfidence` and `categoryBasis`.
  - The category comes from SIC codes, Wikidata industry, or website evidence.
  - A gambling licence named on the website upgrades a record to "Gaming operator" with High confidence.
  - Platform or white-label terms on the website mark it "Software vendor".
- **An industry code never makes a software company a gaming merchant.** "General IT / software" scores 0 for industry fit.
- **Categories can be reviewed:** Gloria or the administrator can confirm or change one in the merchant profile. The review is saved with who and when.
- **Production backfill** of 512 leads:
  - Gaming operator: 196
  - Forex / securities dealer: 111
  - Game developer / publisher: 81
  - General IT / software: 97
  - Esports: 17
  - Software vendor: 6
  - Other / unclear: 4
- The 97 general-software companies were kept, but they're no longer treated as gaming merchants.

### 4. Daily discovery job

**PENDING VERIFICATION.** The `dailyDiscovery` trigger exists, but at the time of this patch it hasn't fired. Its "last run" is empty. The check to run after it fires is: the trigger executed, records were saved, the Runs log shows a completed run labelled "Daily schedule", duplicates were detected, and any failures were logged. This section will be updated only after that has really happened.

### Tests for this patch

- **Backend:** 23 new tests run against an in-memory copy of the sheet, all passing. They cover the research outcomes, the retry schedule, caching of unchanged pages, Tier A first, categories by SIC code, website upgrades, audit relabelling (including that Max's real actions aren't relabelled and that running it twice changes nothing), and SYSTEM labelling for new automatic changes.
- **Existing suites:** 36 backend checks, 24 browser end-to-end checks and 9 production-isolation checks still pass.
- **On production:** the audit correction, category backfill and a 30-site research run, with results as above.

## Payment Opportunity Intelligence v1 (7 Dec 2026, about 14:45 Taipei, backend version 18)

**How it works:**
- The classification is rule-based and makes no AI calls.
- Its only source is what each merchant's own website says, plus the record's category. Website statements are labelled CREDIBLE INDICATION, deductions INFERENCE, and contradictions CONFLICTING INFORMATION. Nothing from a website is labelled VERIFIED FACT.
- Every finding keeps its URL and date, and the record keeps the exact reason for its class.
- Payment signals are an added field in the existing website parser. Unchanged pages are still skipped. Records researched before this release are re-read once to collect the new signals.
- **Classes:**
  - **A:** the site states it accepts crypto.
  - **B:** buy/sell or cash-out crypto language.
  - **C:** a platform or B2B company. A lone "white label" mention on an operator's site does not count.
  - **D:** two or more of: several payment providers, payment friction, cross-border or multi-currency, recurring payments.
  - **E:** relevant category without an established use case, including sites not yet researched.
  - **F:** nothing found, or not a priority merchant type.
- **Preliminary payment-opportunity score (out of 100):** product compatibility 25, payment need 25, business fit 15, platform potential 15, geography and compliance 10, decision-maker 10.
- **Volume** is a separate, mandatory field and stays UNKNOWN until confirmed. **HOT** requires volume of at least USD 100,000 a month (merchant-confirmed or source-verified) plus Gloria's validation of the payment need, and it never bypasses eligibility.

**Isolated tests:** 13 backend checks, all passing. They cover each class A–F, conflicting evidence, the URL/date/label on every finding, that inference is never labelled fact, caching, bulk classification without web requests, and the white-label rule. 4 of 5 browser checks pass:
- The Payment opportunity tab and filters work.
- The profile shows the class, reason, evidence, UNKNOWN volume and "Not sales-qualified".
- No page errors.
- The fifth check, expecting no HOT records, failed because the test data already held one merchant validated in an earlier test (volume confirmed at USD 250,000 plus Gloria's validation). The HOT count was correct; the test's expectation was wrong.

**Production result (512 merchants):**

| Class | Count |
|---|---|
| A. Direct crypto payment | 2 (Sirplay: "Crypto Casino"; Tradona Markets: "Payments Using Cryptocurrency") |
| B. Fiat-to-crypto | 0 |
| C. Platform integration | 0 |
| D. Payment infrastructure | 0 |
| E. Needs validation | 409 (59 researched with no specific use case, 350 not yet researched, of which 236 have no website on record) |
| F. No demonstrated fit | 101 (97 of them General IT / software) |
| Monthly volume UNKNOWN | 512 of 512 |
| HOT | 0 |

Only 61 merchants have been re-read for payment signals so far. The hourly job (30 sites a run) keeps working through the rest, so the A–D counts are expected to change. None of these classes is sales-qualified until Gloria validates the merchant.

## Intelligence V2 + Kaskade visual system (7 Dec 2026)
- Rollback: Store tab copied to "Store backup 2026-12-07-07-07" before deploy; previous code at commit ff7c24f / backend v18.
- Backend v19 deployed (commit e4d1deb). Harness: test 36, test2 23, test3 13, test4 7, all passing.
- Platform partner: needs developer docs, B2B wording or a stated merchant network. Platform words alone keep the record a merchant (tested). Partner stages from Partner Discussion onward are Max/admin only (tested on the server).
- Website recovery: assigned only when the page shows the Companies House number (tested); a name-only match goes to the Website review queue and is not assigned (tested). Runs after each hourly research batch, 15 per run.
- E sub-status: E1 research pending, E2 insufficient evidence, E3 manual investigation.
- Visual: deep navy base, teal only for actions and positive statuses, official Kaskade logo, Geist font, tabular numerals. Renamed Kaskade Merchant Intelligence.
- NOT YET VERIFIED: the first unattended recovery run on production. The full browser e2e suite did not finish in this session (it hung on the harness server); a demo page load showed no JS errors.

## V2 production hardening (7 Dec 2026, 15:34 Taipei)
**Production now:** backend web app version 20 (code commit e95dc9c), frontend = main at the merge of branch `v2-hardening`.
**Rollback:** data backups "Store backup 2026-12-07-07-07" and "Store backup 2026-12-07-07-30" (private sheet). Code: redeploy version 19 (V2) or 18 (pre-V2) under Manage deployments; frontend `git revert` the merge or reset to e4d1deb / ff7c24f.

### Test results (actually executed)
| Suite | Where | Passed | Failed | Blocked |
|---|---|---|---|---|
| Server harness test/test2/test3/test4 | Node harness running Code.gs | 36 / 23 / 13 / 15 | 0 | 0 |
| Browser e2e (import, scoring, Gloria, Max, export) | staging: branch frontend + harness backend | 24 | 0 | 0 |
| Browser prod (default page, Gloria nav, demo isolation) | staging | 9 | 0 | 0 |
| Browser opp | staging | 5 | 0 | 0 |
| Browser v2 (website review, permissions, partners, dashboard, workspaces, persistence, audit, export, sign-out) | staging | 27 | 0 | 0 |

Staging is the local copy of the branch's page talking to the real Code.gs running in a Node harness with mocked Google services. It is not a second Apps Script deployment.

Bugs found by these tests and fixed (no tests weakened):
- Gloria's and Max's sessions briefly ran as "admin" before the server confirmed their role, so automatic stage changes were sent from Gloria's session. The role is now "pending" until verified.
- Sign-out left a copy of production records on the device. It now removes them.
- The website Confirm button could fail silently. It now shows the server's answer.
- The partner-stage list could stop the Pipeline page from loading on the first visit.
- One test changed for a legitimate reason: the export now has 43 columns (29 original + 14 V2).

### Security / integrity
- Website confirm/reject is only possible through the server `website` action. Max/admin only. Gloria gets a server error (tested directly). Push cannot change website fields unless you are admin (tested for Gloria and Max).
- Audit row per decision: actor, time, previous website, proposed website, decision, reason.
- The same website can't be assigned to two leads. The previous value is kept in domainHistory.
- Automatic research/recovery does not overwrite a human website decision (tested).
- No outreach is sent automatically. There is no sending code path for merchants.

### Website recovery on live data
- Controlled production batch of 5 (editor run, 15:30): 0 assigned, 1 sent to review (Cake Network, 2 name-only candidates), 4 none found. Verified on the sheet: 512 leads intact, 0 duplicate ids, 0 duplicate domains.
- Unattended recovery is OFF (`RECOVERY_UNATTENDED` not set). Turn it on with `enableUnattendedRecovery` in the editor.
- Low hit rate: many sites refuse Google's servers (e.g. bet365 returned nothing), so most leads will end as "none found" or need manual review.

### Scheduled jobs
- Hourly research: last unattended run verified 7 Dec 13:35.
- Daily discovery 06:00: still PENDING until it actually runs; a check is scheduled for 8 Dec 07:30.

## Max's clarifications: suppression + public API (7 Dec 2026, 17:24)
**Production now:** backend version 21 (commit b861670). **Rollback:** data backup "Store backup 2026-12-07-09-23"; redeploy version 20; frontend revert this merge.

### Historical contact suppression
- **Status: NOT YET IMPORTED.** Max's files have not been received, so no existing contact has been screened. The Hub shows this on the Pipeline page, every profile and every export row.
- Every imported historical record is suppressed on the server. Status comes from the file only when it is clear (customer / active / lost / do-not-contact lists, or a status column saying rejected etc.). Otherwise STATUS UNKNOWN. The original row and notes are kept unchanged.
- New prospects are matched against them by email, company email domain (free-mail domains ignored), phone, website domain and company name, and are suppressed on an exact match. A similar name or the same contact person gives "NEEDS MANUAL REVIEW" and the record stays suppressed.
- Suppressed records cannot move to Outreach Approved / Contacted / Interested / Sales Qualified, even by admin. A push cannot clear suppression.
- Release: Max or admin only, reason required, with history and an audit row. Gloria gets a server error.
- After an import, the page runs `screen` (Max/admin) to re-check all existing records. It never removes a suppression.
- Nothing sends outreach. There is no merchant-sending code.

### Integration types
DIRECT MERCHANT INTEGRATION (default: Kaskade's API is public, so no approval is needed; feasibility, not interest) · PLATFORM INTEGRATION CANDIDATE (software/platform with its own API docs, no evidence of serving many merchants) · FORMAL PLATFORM PARTNER (evidence of serving multiple merchants; separate pipeline unchanged) · ACTIVATED MERCHANT (stage Activated, never a platform). API docs alone no longer make a company a partner or class C.
Eligibility rules, including the $100,000/month requirement, are unchanged.

### Tests (executed)
Server: test 36, test2 23, test3 13, test4 15, test5 21 (new) passed, 0 failed. Browser on staging: e2e 25, prod 9, opp 5, v2 27, sup 14 (new) passed, 0 failed, 0 blocked.
Spec-driven test updates: e2e now expects a historical contact to be blocked from outreach until Max releases it, and 51 export columns. One v2 test label was renamed.
Production smoke test: release/screen without a code returns "unauthorised".

### Limitations
- Matching quality depends on Max's files. A different email and different company name with no shared domain or phone will not match.
- Existing 512 records: no historical files yet, so none are suppressed.
- Unattended website recovery is still OFF (not changed).

### Scheduled jobs: daily discovery VERIFIED (check run 8 Dec 2026, 07:30 Taipei)
- **PASS.** Apps Script Executions: `dailyDiscovery`, Time-Driven, started 8 Dec 06:32:49 Taipei, 48.6 s, Completed (deployment Head).
- Runs tab: 6 "Daily schedule" rows (22:32:53–22:33:09 UTC = 06:32–06:33 Taipei), all OK:

| Source | Preset | Found | Added | Excluded | Duplicates |
|---|---|---|---|---|---|
| Wikidata | igaming | 100 | 17 | 17 | 66 |
| Companies House | igaming | 100 | 0 | 0 | 100 |
| Wikidata | forex | 19 | 0 | 5 | 14 |
| Companies House | forex | 100 | 0 | 0 | 100 |
| Wikidata | gaming | 110 | 0 | 37 | 73 |
| Companies House | gaming | 100 | 98 | 0 | 2 |
| **Total** | | **529** | **115** | **59** | **355** |

  These were followed by a "Daily schedule · research" batch (10 sites, OK).
- Latest hourly research: 8 Dec 06:35 Taipei, OK (5 sites). It has run every hour without failure since 7 Dec.
- Store: 627 leads (512 + 115 new), 0 duplicate ids.
## V3 Phase 0 + Phase 1 — STAGING ONLY (7 Dec 2026, 22:20 Taipei). Production NOT changed.
Production stays on backend v21 / frontend deea9cf. Branch `v3-phase0-1` (commit 1194002).

### Phase 0: staging
- Staging Apps Script project "Kaskade Hub sync — STAGING" (separate project, own script properties, own access codes, no scheduled jobs except the self-removing import worker). Web app version 3.
- Staging sheet "Kaskade Hub — STAGING data (test only)", a copy of production taken 7 Dec 21:35. The copied access-code tab and backup tabs were deleted from the copy, and new staging-only codes were issued.
- Staging page: naekitakadoportfolio.github.io/kaskade-staging/ (noindex). It shows a STAGING banner.
- Guards (code):
  - The server refuses to open the production sheet when ENV=staging.
  - Staging never sends email; it logs instead.
  - Every response carries `env`.
  - The page checks the backend's environment before sending any code. Tested live: the staging page pointed at the production URL showed "Blocked … Nothing was sent", and only the public `qstatus` probe went out.
- Production untouched (verified): Store 568 rows and Activity 375 rows before and after; no import, contact or synthetic entries.

### Phase 1: what was built (staging)
- Contacts: separate `contact:` records linked to a company, each with its own person-level suppression. Company single-contact fields are unchanged. A contact migration preview/apply (admin) exists; it is idempotent and has not been applied on production.
- Matching (each match carries a level, a confidence and a reason):

| Level | Confidence | Rule |
|---|---|---|
| Exact | ≥95 | Same email, phone or registrable website domain |
| Probable | 75–90 | Corporate email domain = historical website/email domain, or identical normalised name |
| Uncertain | 40–70 | Similar name, parent/subsidiary containment, same name in another country, or the same person at another company |

  Uncertain matches stay suppressed but are flagged for manual review; they are never merged. Free-mail and shared hosting domains are excluded. Generic words and words used across many names are ignored.
- Server-side import:
  - Flow: stage (chunked, retry-safe) → preview with a row-level report → commit → screened.
  - A time-driven worker continues and screens on its own and removes itself when done.
  - Company and contact IDs are deterministic, so a retried row cannot create a duplicate.
  - Original rows are kept in an "Import rows" tab, and each record keeps `original`.
- Outreach: suppression is re-checked at outreach approval and at a new "record outreach action" step (nothing is sent). A human release is respected; only a new match re-suppresses.
- Screening: shown as NOT YET IMPORTED, then IN PROGRESS, then COMPLETE. COMPLETE only after a real (non-synthetic) file has been screened and Max or admin signs it off. Synthetic data never counts.

### Tests (executed)
- Server harness: test 36, test2 23, test3 13, test4 15, test5 21, test6 42 (Phase 1), test7 2 (env guard): all pass.
- Browser (local staging harness): e2e 27, prod 9, opp 5, v2 27, sup 14, imp 13: all pass.
- On the REAL staging Apps Script:
  - Server refused Gloria (import, release, website, screen, sign-off, delete) and Max (contact migration). Unauthenticated calls were refused.
  - 6 concurrent overlapping uploads staged each row once (LockService).
  - Preview found the invalid and repeat rows.
  - A 260-row commit with the browser aborted after 3 s was completed and screened by the time-driven worker over about 12 minutes. After optimisation, 200 rows took about 2 minutes.
- Spec-driven test changes: the e2e import steps now go through preview → commit; the sup screening label now reads IN PROGRESS.

### Limitations / open
- Staging runs on the newer Apps Script runtime; production uses the legacy runtime. The code is written for both.
- Name matching is deliberately cautious: re-ordered or near-identical names go to review.
- Max's real files are needed to tune matching; screening is not complete.
- Rollback: nothing deployed to production. Delete the staging project, sheet and page to remove Phase 0.

## 8–9 Dec 2026: Phase 1 production deploy, Source Validation (98 CH gaming leads), Phase 2 preview (staging)
### Phase 1 production deployment (code only)
- Backup: "Store backup 2026-12-08-15-42" (prod sheet, taken before deploy). Rollback: redeploy version 21 (Manage deployments) and revert main to c0ea00d.
- Backend v22 (Phase 1 + Source Validation), then v23 (f04ab63 → 97a01e2: tighter platform rule). Frontend main 9fef7c4 → 97a01e2.
- Endpoint check: production returns env=production. Unauthenticated pull/import/release/contact-migration/validation-status all return "unauthorised". The production page refuses a staging backend and the staging page refuses production.
- Not done (as instructed): no contact migration, no synthetic import, no suppression changes, no lifecycle change. Screening notice still says NOT YET IMPORTED.
### Source Validation: batch CH-gaming-2026-12-08 (98 records)
- All 98 held out of Gloria's queue. Server-side: no push can move a held record into Gloria Review or later.
- Companies House re-checked 8 Dec: 98 active. Website recovery (assigned only on a company-number match): 8 assigned, 38 sent to Website review (name only), 52 none found.
- Outcome:

| Outcome | Records | Breakdown |
|---|---|---|
| Unsuitable | 24 | 23 dormant accounts, 1 consultancy |
| Uncertain | 74 | 67 no verified website, 3 developer/supplier without payment evidence, 3 unclear business type, 1 correction |
| Suitable | 0 | — |

- Correction: Kraxon Publishing was first marked Suitable as a "platform" because of a bare "B2B" menu link. The site is a fiction publisher. It was returned to the queue with an append-only stage and audit entry, and the rule was fixed and regression-tested.
- Business types:

| Type | Records | Note |
|---|---|---|
| Game developer / publisher, registry code only | 93 | unverified |
| Developer, confirmed by website | 1 | |
| Software / dev-services suppliers | 2 | |
| Consultancy | 1 | |
| Fiction publisher (manual check) | 1 | |
| Gambling operators | 0 | |
| Platform candidates | 0 | |

- Volume: UNKNOWN for all 98 (not inferred).
### Phase 2 lifecycle preview (staging, 512 real records; production untouched)
- Tab "Lifecycle migration preview" in the staging sheet.

| Legacy stage | Proposed lifecycle | Records |
|---|---|---|
| Potential Fit | Researching | 316 |
| Discovered | Discovered | 193 |
| Insufficient Information | Researching | 2 |
| Gloria Review | Qualified | 1 (a staging test record) |

- Ambiguous (not migrated automatically): 3 Potential Fit records with opportunity class A/C: Sirplay, Tradona Markets, Netgen Esports.
- Tests: test9 11/11.
### Monitoring
- Daily scheduled task "Kaskade daily job monitor" at 07:47 Taipei (read-only).

## 9 Dec 2026: website review, source quality, refreshed Phase 2 preview (production code unchanged: v23 / 97a01e2)
### Website identity review (production data, via the server's website action as admin)
- The identity check ran on staging Apps Script against each candidate site's home/about/contact/privacy/terms pages, looking for the Companies House number or registered name + registered postcode. Shared virtual-office postcodes did not count.
- 38 records with possible websites:

| Result | Records | Details |
|---|---|---|
| Identity confirmed, website assigned | 4 | Studio Helga, Raya Games, Seven Point Red (company number on site); Tempgame (registered name + postcode) |
| Candidates rejected | 5 | Parked or for-sale domains, a domain broker, or an unrelated business: Game Space, SNEG, Vanguard Games, Top Party Games, Combat League |
| Still in Website review | 29 | No company number or registered address on the site |

- 7 records with websites: all 7 identities confirmed (company number on site). Business model assessed: none shows direct customer payments.
- Business-model and payment-relevance notes were added as evidence (labelled, dated, volume UNKNOWN). Identity confirmation changed no qualification.
- All 98 are still held; 0 in Gloria's queue. The 24 unsuitable records are unchanged, with their reasons.
### Source quality (current records + daily runs)
- See the source report; the new `source_report` action is on branch v3-phase2-preview and not deployed.
### Refreshed Phase 2 preview
- Fresh staging copy of production, taken 9 Dec 00:36 Taipei: "Kaskade Hub — STAGING copy of production 2026-12-09". Prod access-code and backup tabs were removed from the copy.
- Records: 627 read, 627 counted, 0 duplicates, 0 synthetic, 0 unmapped.
- Before → after:

| Legacy stage | Records | Proposed lifecycle |
|---|---|---|
| Discovered | 308 | Discovered (98 with substatus "held: Source Validation") |
| Potential Fit | 317 | 314 Researching; 3 stay at Potential Fit pending manual verification (Sirplay, Tradona Markets, Netgen Esports) |
| Insufficient Information | 2 | Researching |
| **Total** | **627** | **627** |

- Classification: 626 direct merchant, 1 formal platform partner (Netgen Esports).
- Earlier discrepancy: the 7 Dec preview's sheet held 512 real records plus 520 synthetic rows. One real record (Unreal Solutions) had been moved to Gloria Review by a staging-only test of source validation, so the 512 total included one test-modified record. The fresh copy has no test changes.

## 9 Dec 2026 01:05: CH gaming narrowing deployed (approved commit 6b73905)
- Production backend: **version 24 = commit 6b73905** (Head = same code). Frontend unchanged: index.html identical to 97a01e2 (main at c229187, docs only).
- Backups: data "Store backup 2026-12-08-17-04" (taken immediately before). Code: version 23 = 97a01e2; Head matched it before the change.
- Rollback: Manage deployments → Edit → Version 23 → Deploy, and paste 97a01e2 Code.gs into the editor so the scheduled jobs (which run Head) also roll back.
- Tests before deploy (harness, on 6b73905): all suites pass, plus test11 (7/7):
  - the daily cap admits exactly 25 of 35 eligible companies;
  - companies excluded by the cap are recorded with a reason;
  - every new record is held server-side;
  - neither Gloria nor an outdated frontend can lift the hold or move a held record to Gloria;
  - the other five searches run unchanged.
- Browser tests on 6b73905, all passing: e2e 27, prod 9, v2 27, sup 14, imp 13.
- Production checks: env=production. Without a code, source_report and validation_release return "unauthorised". Gloria gets "Only Max or an administrator can release…" and is refused the source report. 627 records; all 98 of the 8 Dec batch still held; 0 in Gloria.
- Kraxon Publishing: outcome Unsuitable on Nae's approval. Record, website, evidence and the original + corrected review kept (validation.history / previous); audit row written.
- First real run with the narrowing: 9 Dec 06:30. A check is scheduled for 07:05 (it also applies the approved precautionary hold if anything is unheld).
### Phase 2 preview v3 (staging copy taken 9 Dec 01:08 Taipei; production unchanged)
- Records: 627 counted once, 0 duplicates, 0 synthetic, 0 unmapped.
- Before → after:

| Legacy stage | Records | Proposed lifecycle |
|---|---|---|
| Discovered | 308 | Discovered |
| Potential Fit | 317 | 314 Researching; 3 no change |
| Insufficient Information | 2 | Researching |
| **Total** | **627** | **627** |

- Sirplay, Tradona Markets, Netgen Esports: lifecycle "No change: stays at Potential Fit", substatus "Pending manual review", decision "NO: stays at Potential Fit until manually reviewed". The note says the same.
- Classification (evidence-based):

| Classification | Records | Rule |
|---|---|---|
| Confirmed direct merchant | 17 | Verified website + operator/forex + a licence or payment methods shown; a crypto mention alone does not count |
| Potential direct merchant | 212 | Includes 6 that look like content/affiliate/event sites and need review |
| Platform integration candidate | 0 | |
| Formal platform partner | 1 | Netgen Esports |
| Unclassified / insufficient evidence | 397 | Mostly Companies House SIC-only records |

- Tests: test9 14/14, test12 10/10.

## 9 Dec 2026 01:30: business verification vs opportunity fit (STAGING ONLY), rollback drill
Production unchanged: backend v24 (6b73905), frontend 97a01e2.
### Two independent assessments (branch v3-phase2-preview 2954460, run on staging copy 01:08)

| Business verification | Records |
|---|---|
| Confirmed operating business | 22 |
| Potential operating business | 269 |
| Unverified business | 303 |
| Unsuitable / inactive | 33 |

| Opportunity fit | Records |
|---|---|
| Strong evidence of payment need | 0 |
| Potential payment need | 2 |
| Insufficient evidence | 590 |
| No demonstrated fit | 35 |

- Licences and accepted payment methods support verification only. A crypto mention never qualifies.

| Company classification | Records |
|---|---|
| Confirmed direct merchant | 16 (Sirplay moved to platform path) |
| Potential direct merchant | 204 |
| Platform integration candidate | 1 |
| Formal platform partner | 1 |
| Unclassified / insufficient evidence | 405 |

- Review priority (0–100) uses only: verified business, operating evidence, payment-need evidence, research quality, eligibility. Keyword counts are not used.
- Reporting baseline: `source_report` with `baseline:true` counts only "Daily schedule" runs, and records they created, since 2026-12-08T22:00Z (the first v24 run). Editor/manual runs and staging are excluded. Activated never counts platforms. Not deployed.
### Rollback procedure (tested on staging, 9 Dec 01:24–01:30)

| Step | Action | Staging result |
|---|---|---|
| 1 | Restore the exact previous saved source: paste Code.gs from the previous commit into the editor and Save. Scheduled jobs run this saved code. | f04ab63 restored; editor text identical |
| 2 | Restore the deployed web-app version: Deploy → Manage deployments → Edit → Version: the previous number → Deploy. | v5 → v4 |
| 3 | Frontend: if index.html changed, `git revert` the merge on main. | Not needed this time (index.html unchanged since 97a01e2) |
| 4 | Verify: ping (env + sheet name) and an action that exists only in the newer version; check the Triggers page; check an unauthenticated call is refused. | ping OK env=staging; `source_report` now "unknown action" (old code confirmed); 0 triggers, as expected; unauthenticated = "unauthorised" |
| 5 | Roll forward the same way. | Restored to v5 |

- Production v24 → v23: Code.gs from 97a01e2 + Version 23. Expected triggers: dailyDiscovery (daily, 06:00) and hourlyResearch (hourly).
### Tests
Server 218/218 (13 suites, incl. test13 for the assessments + baseline). Browser 95/95 (e2e 27, prod 9, opp 5, v2 27, sup 14, imp 13).
