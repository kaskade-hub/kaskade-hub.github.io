# Kaskade Hub — test results (release of 7 December 2026)

How these were run:
- **Backend:** the real `backend/Code.gs` run in Node against an in-memory copy of the Google Sheet, with sample source responses (fixtures).
- **Browser:** a headless Chromium walk-through as Nae, Gloria and Max, with every backend call answered by that same backend code.
- **Live:** checks against the deployed Apps Script web app (version 8).

A test marked PASS was actually run. A test that couldn't be run says so.

| # | Required test | Result | How it was checked |
|---|---|---|---|
| 1 | Import a CSV | PASS | 6-row CSV: 5 valid, 1 invalid, reconciliation report produced |
| 2 | Import an XLSX | PASS | 2-row .xlsx competitor list imported |
| 3 | Detect duplicate companies | PASS | Repeated row and a company already found by discovery were linked, not duplicated |
| 4 | Flag uncertain matches | PASS | "Alpha Bett Casino Group" vs "Alpha Bet Ltd" sent to review, not merged |
| 5 | Exclude competitors | PASS | Imported competitor list and payment-gateway names excluded. Server discovery also drops competitors before saving |
| 6 | Exclude an ineligible record | PASS | US, OFAC (Iran) and competitor records excluded on the server. Competitor-list match excluded in the Hub |
| 7 | Score with complete evidence | PASS | Volume merchant-confirmed, decision-maker and need recorded: 93/100, confidence High |
| 8 | Score with missing volume | PASS | Volume 0/25, listed as UNKNOWN, blocker "not counted as a hot lead" |
| 9 | Gloria opens a merchant profile | PASS | Profile shows Stage A, Stage B dimensions, labelled evidence and UNKNOWN fields |
| 10 | Record Gloria's validation | PASS | Stage moved to Gloria Validated and saved to the sheet |
| 11 | Max approves a merchant | PASS | Stage moved to Outreach Approved. The audit log records "Max (max)" |
| 12 | Export the approved list to Excel | PASS | .xlsx with the 29 template columns, containing the approved merchant |
| 13 | No sensitive data in the public frontend | PASS (string scan) | Repo searched for keys, codes, sheet ID, pricing, Sumsub and Max's name: none found. Records come only from the private sheet after sign-in. This was a search for known strings, not a full security audit |
| 14 | Connector failures shown honestly | PASS | A missing Companies House key shows NOT CONNECTED in the run log. An old backend shows "NOT CONNECTED: backend still the old version" |
| 15 | Scheduled jobs really run | PARTLY | The daily 6 AM trigger is installed on the live script ("SCHEDULED DAILY" reported by the server). A manual run of the same code completed live. The first unattended scheduled run had not happened at release time: check the run log after 6 AM |

Extra security checks (all PASS):
- Personal codes are stored only as hashes.
- A wrong code is rejected.
- Gloria can't start discovery, approve outreach, record Max's approval or open the questionnaire.
- The questionnaire refuses submissions until Max approves it.
- A file that was already imported is blocked unless someone confirms.

To re-run the tests: see `/tmp/gas/test.js` and `/tmp/e2e/e2e.py` in the build environment. They aren't shipped, because they contain test fixtures only.

## Live run on the deployed backend (version 10, 7 Dec 2026)
- **Server discovery**: 6 searches, all OK. It saved 482 real companies after removing US, OFAC and competitor records and duplicates.
  - Wikidata: iGaming 83, Forex 14, gaming 68–73.
  - Companies House: iGaming 98, Forex 100, gaming 100. The gaming search uses software SIC codes, so expect noise in that set.
- **Problem found and fixed**: the first version saved leads only after website research, so a run that hit Apps Script's 6-minute limit lost everything. Leads are now saved first, and each website is marked before it's fetched, so a hanging site can't block later runs.
- **Website research** is slow on the live system (some sites take a minute or more to answer, and Apps Script can't set a timeout). At release, 6 of 143 companies with a website had been researched. The hourly job keeps working through the rest, Tier A first.
- **Schedule**: daily discovery and hourly research triggers are installed. Neither had fired unattended at release time.
