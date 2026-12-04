/**
 * Kaskade Merchant Intelligence Hub — private team sync (Google Apps Script)
 *
 * Stores questionnaire answers, Gloria's validations, imported leads and email
 * settings in a private Google Sheet, so Max, Nae and Gloria see each other's
 * changes. Also receives merchant applications from the public /apply page,
 * stores them as inbound leads, and sends the auto-reply and team notification
 * configured in the Hub (Settings → Email).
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
 * After pasting a new version of this file: Deploy → Manage deployments → edit
 * (pencil) → Version: New version → Deploy. The URL stays the same.
 * The first time the apply page sends email, Apps Script asks you to approve
 * Gmail sending: run testEmail once from the editor to approve it in advance.
 *
 * To change the access code: Project Settings → Script properties → TEAM_KEY.
 * No secrets are stored in this file.
 */

const SHEET_ID = ''; // Leave blank when this script is created from the Sheet (Extensions → Apps Script).
const STORE = ['key', 'value_json', 'updated_by', 'updated_at'];
const INBOUND = ['received', 'company', 'website', 'country', 'industry', 'monthly_volume', 'payment_methods', 'crypto_interest', 'contact', 'role', 'email', 'message', 'lead_id'];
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
  sheet_('Inbound', INBOUND);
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
  if (body.action === 'apply') return out_(apply_(body.form || {}));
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
      if (!/^(q|lead|cfg):/.test(k)) return;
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


/* ---------- Public merchant applications (no team code needed) ---------- */

function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 200);
}

function apply_(f) {
  if (clean_(f.website2)) return { ok: true }; // honeypot: silently ignore bots
  const email = clean_(f.email, 120).toLowerCase();
  const company = clean_(f.company, 120);
  if (!company || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || f.consent !== true) {
    return { ok: false, error: 'Please add your company, a valid business email and your consent.' };
  }
  const cache = CacheService.getScriptCache();
  const rateKey = 'apply:' + Utilities.base64EncodeWebSafe(email).slice(0, 200);
  if (cache.get(rateKey)) return { ok: true, duplicate: true };
  const burst = Number(cache.get('apply:burst') || 0);
  if (burst > 30) return { ok: false, error: 'We are receiving a lot of requests. Please try again in a few minutes.' };
  cache.put('apply:burst', String(burst + 1), 300);
  cache.put(rateKey, '1', 600);

  const now = new Date();
  const id = Number(String(now.getTime()).slice(-9)) * 10 + 7;
  const rec = {
    id: id,
    name: company,
    domain: clean_(f.website, 120).toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[\/?#\s]/)[0],
    country: clean_(f.country, 60),
    industry: clean_(f.industry, 60),
    contact: clean_(f.contact, 80),
    role: clean_(f.role, 80),
    notes: clean_(f.message, 1000),
    source: 'Website form',
    file: 'Kaskade apply page',
    added: Utilities.formatDate(now, Session.getScriptTimeZone(), 'yyyy-MM-dd'),
    inbound: {
      email: email,
      volume: clean_(f.volume, 40),
      methods: clean_(f.methods, 200),
      crypto: clean_(f.crypto, 40),
      received: now.toISOString()
    }
  };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_('Store', STORE).appendRow(['lead:' + id, JSON.stringify(rec), 'Website form', now.getTime()]);
    sheet_('Inbound', INBOUND).appendRow([now, rec.name, rec.domain, rec.country, rec.industry, rec.inbound.volume,
      rec.inbound.methods, rec.inbound.crypto, rec.contact, rec.role, email, rec.notes, id]);
  } finally {
    lock.releaseLock();
  }
  sendEmails_(rec);
  return { ok: true };
}

function emailSettings_() {
  const rows = sheet_('Store', STORE).getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0] === 'cfg:email') {
      try { return JSON.parse(rows[i][1] || '{}') || {}; } catch (err) { return {}; }
    }
  }
  return {};
}

function fill_(t, rec) {
  const first = (rec.contact || '').split(/\s+/)[0] || 'there';
  return String(t || '').replace(/\{\{\s*first_name\s*\}\}/g, first).replace(/\{\{\s*company\s*\}\}/g, rec.name)
    .replace(/\{\{\s*country\s*\}\}/g, rec.country || '').replace(/\{\{\s*industry\s*\}\}/g, rec.industry || '');
}

function sendEmails_(rec) {
  const cfg = emailSettings_();
  try {
    if (MailApp.getRemainingDailyQuota() < 2) return;
    const opts = { name: clean_(cfg.senderName || 'Kaskade', 60) };
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cfg.replyTo || '')) opts.replyTo = cfg.replyTo;
    if (cfg.autoReply && cfg.replySubject && cfg.replyBody) {
      MailApp.sendEmail(rec.inbound.email, fill_(cfg.replySubject, rec).slice(0, 200), fill_(cfg.replyBody, rec), opts);
    }
    const team = String(cfg.notify || '').split(/[,;\s]+/).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }).slice(0, 5);
    if (team.length) {
      MailApp.sendEmail(team.join(','), 'New merchant application: ' + rec.name,
        'Company: ' + rec.name + '\nWebsite: ' + rec.domain + '\nCountry: ' + rec.country + '\nIndustry: ' + rec.industry +
        '\nMonthly volume: ' + rec.inbound.volume + '\nPayment methods: ' + rec.inbound.methods + '\nCrypto: ' + rec.inbound.crypto +
        '\nContact: ' + rec.contact + ' (' + rec.role + ')\nEmail: ' + rec.inbound.email + '\n\n' + rec.notes +
        '\n\nOpen the Hub: https://kaskade-hub.github.io/#inbound', opts);
    }
  } catch (err) {
    sheet_('Activity', ACTIVITY).appendRow([new Date(), 'Website form', 'email_error', String(err).slice(0, 300)]);
  }
}

function testEmail() {
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Kaskade Hub email test', 'Email sending works.');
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
