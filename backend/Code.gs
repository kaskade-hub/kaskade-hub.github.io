/**
 * Kaskade Merchant Intelligence Hub — private team sync (Google Apps Script)
 *
 * Stores questionnaire answers, Gloria's validations and imported leads in a
 * private Google Sheet, so Max, Nae and Gloria see each other's changes.
 *
 * Setup (one time, about 5 minutes):
 *  1. Create a new Google Sheet (sheets.new) named "Kaskade Hub — Team data".
 *  2. Extensions → Apps Script. Replace everything in Code.gs with this file. Save.
 *  3. Choose the "setup" function in the toolbar and click Run. Approve the
 *     permissions. The Execution log shows your Team access code.
 *  4. Deploy → New deployment → type "Web app".
 *     Execute as: Me. Who has access: Anyone. Deploy, then copy the Web app URL.
 *     ("Anyone" lets the Hub reach the script; every request still needs the
 *     team access code, and the Sheet itself stays private to you.)
 *  5. In the Hub: Questionnaire → Team sync. Paste the URL and access code,
 *     enter your name, click Connect. Send the URL and code privately to Max
 *     and Gloria (not in a public channel).
 *
 * To change the access code: Project Settings → Script properties → TEAM_KEY.
 * No secrets are stored in this file.
 */

const SHEET_ID = ''; // Leave blank when this script is created from the Sheet (Extensions → Apps Script).
const STORE = ['key', 'value_json', 'updated_by', 'updated_at'];
const ACTIVITY = ['time', 'user', 'action', 'detail'];
const MAX_ITEMS = 500;
const MAX_VALUE = 45000; // characters per cell, under the Sheets 50,000 limit

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('TEAM_KEY')) {
    props.setProperty('TEAM_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 20));
  }
  sheet_('Store', STORE);
  sheet_('Activity', ACTIVITY);
  Logger.log('Team access code: ' + props.getProperty('TEAM_KEY'));
}

function doGet() {
  return out_({ ok: true, service: 'Kaskade Hub team sync' });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'bad request' });
  }
  const key = PropertiesService.getScriptProperties().getProperty('TEAM_KEY');
  if (!key || body.key !== key) return out_({ ok: false, error: 'unauthorised' });
  switch (body.action) {
    case 'ping': return out_({ ok: true, sheet: book_().getName(), now: Date.now() });
    case 'pull': return out_(pull_(Number(body.since) || 0));
    case 'push': return out_(push_(String(body.user || 'Unknown').slice(0, 40), body.items || []));
    default: return out_({ ok: false, error: 'unknown action' });
  }
}

function pull_(since) {
  const now = Date.now();
  const rows = sheet_('Store', STORE).getDataRange().getValues();
  const items = [];
  for (let i = 1; i < rows.length; i++) {
    const at = Number(rows[i][3]);
    if (at > since) {
      let v = null;
      try { v = JSON.parse(rows[i][1] || 'null'); } catch (err) { v = null; }
      items.push({ k: rows[i][0], v: v, by: rows[i][2], at: at });
    }
  }
  return { ok: true, items: items, now: now };
}

function push_(user, items) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = sheet_('Store', STORE);
    const rows = store.getDataRange().getValues();
    const index = {};
    for (let i = 1; i < rows.length; i++) index[rows[i][0]] = i + 1;
    const now = Date.now();
    let saved = 0;
    items.slice(0, MAX_ITEMS).forEach(function (it) {
      const k = String(it.k || '').slice(0, 200);
      if (!/^(q|lead):/.test(k)) return;
      const val = JSON.stringify(it.v === undefined ? null : it.v);
      if (val.length > MAX_VALUE) return;
      const row = [k, val, user, now];
      if (index[k]) store.getRange(index[k], 1, 1, 4).setValues([row]);
      else { store.appendRow(row); index[k] = store.getLastRow(); }
      saved++;
    });
    sheet_('Activity', ACTIVITY).appendRow([new Date(), user, 'push',
      saved + ' item(s): ' + items.slice(0, 5).map(function (i) { return i.k; }).join(', ')]);
    return { ok: true, saved: saved, now: now };
  } finally {
    lock.releaseLock();
  }
}

function book_() {
  return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(name, headers) {
  const book = book_();
  let sh = book.getSheetByName(name);
  if (!sh) {
    sh = book.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
