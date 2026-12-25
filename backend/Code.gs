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
 * Access codes: run rotateAccessCodes from the editor (writes new codes to a private sheet tab).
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
  props.setProperty('SHEET_ID', book_().getId()); // remembered, so pasting a new version keeps the link
  sheet_('Store', STORE);
  sheet_('Activity', ACTIVITY);
  sheet_('Inbound', INBOUND);
  Logger.log('Setup done. For access codes run rotateAccessCodes: codes go to a private sheet tab, never to this log.');
}

function doGet() {
  return out_({ ok: true, service: 'Kaskade Hub team sync', env: env_() });
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'bad request' });
  }
  if (body.action === 'research_batch') {
    var meB = auth_(body); if (!meB) return out_({ ok: false, error: 'unauthorised' });
    if (['admin', 'max'].indexOf(meB.role) < 0) return out_({ ok: false, error: 'Admin or Max only' });
    var cB = CacheService.getScriptCache(); if (cB.get('bulkResearch')) return out_({ ok: false, error: 'Research is already running. Try again in a few minutes.' });
    cB.put('bulkResearch', '1', 360);
    try { var rrB = researchBatch_('Bulk research (' + meB.name + ')', rcfg_('RESEARCH_PER_RUN', 10)); sheet_('Activity', ACTIVITY).appendRow([new Date(), meB.name, 'research', 'Bulk research: ' + (rrB.researched || 0) + ' websites read']); return out_({ ok: true, result: rrB }); }
    finally { cB.remove('bulkResearch'); }
  }
  if (body.action === 'research_one') {
    var me1 = auth_(body); if (!me1) return out_({ ok: false, error: 'unauthorised' });
    if (['admin', 'max'].indexOf(me1.role) < 0) return out_({ ok: false, error: 'Admin or Max only' });
    var st1 = sheet_('Store', STORE), rows1 = st1.getDataRange().getValues(), hit1 = -1;
    for (var q1 = 1; q1 < rows1.length; q1++) if (rows1[q1][0] === 'lead:' + body.id) { hit1 = q1; break; }
    if (hit1 < 0) return out_({ ok: false, error: 'Company not found' });
    var v1 = safeParse_(rows1[hit1][1]); if (!v1 || !v1.domain) return out_({ ok: false, error: 'This company has no official website to research' });
    v1.forceResearch = 1; delete v1.researchAttempt; delete v1.researchHangs; if (v1.researchStatus === 'unreachable' || v1.researchStatus === 'blocked') delete v1.researchStatus;
    st1.getRange(hit1 + 1, 1, 1, 4).setValues([[rows1[hit1][0], JSON.stringify(v1), me1.name, Date.now()]]);
    var rr1 = researchBatch_('Manual research (' + me1.name + ')', 1);
    sheet_('Activity', ACTIVITY).appendRow([new Date(), me1.name, 'research', 'Researched ' + (v1.name || body.id) + ' now']);
    return out_({ ok: true, result: rr1 });
  }
  if (body.action === 'qstatus') { var q = qcfg_(); return out_({ ok: true, open: !!q.approved, reply: q.approved ? (q.reply || '') : '', privacy: q.approved ? (q.privacy || '') : '', googleClientId: PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID') || '' }); }
  if (body.action === 'apply') { if (!qcfg_().approved) return out_({ ok: false, error: 'This questionnaire is not open yet.' }); return out_(apply_(body.form || {})); }
  const who = auth_(body);
  if (!who) return out_({ ok: false, error: 'unauthorised' });
  const uname = who.name;
  switch (body.action) {
    case 'ping': return out_({ ok: true, sheet: book_().getName(), now: Date.now(), user: { name: who.name, role: who.role }, version: 2, env: env_(), session: who.via === 'google' && who.email ? sessionMake_(who.email) : undefined });
    case 'pull': return out_(pull_(Number(body.since) || 0));
    case 'push': return out_(push_(uname, body.items || [], who));
    case 'research': return out_(research_(uname, body));
    case 'runs': return out_({ ok: true, runs: runs_(60), connectors: connectors_() });
    case 'discover':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can start discovery.' });
      return out_(runDiscovery_('Manual · ' + uname));
    case 'import_stage': if (!canImport_(who)) return out_(noImport_()); return out_(importStage_(body, uname));
    case 'import_preview': if (!canImport_(who)) return out_(noImport_()); return out_(importPreview_(body.bid));
    case 'import_commit': if (!canImport_(who)) return out_(noImport_()); return out_(importCommit_(body.bid, uname));
    case 'import_status': if (!canImport_(who)) return out_(noImport_()); return out_(importStatus_(body.bid));
    case 'import_rows': if (!canImport_(who)) return out_(noImport_()); return out_(importRowsReport_(body.bid));
    case 'outreach_log': return out_(outreachLog_(body, who, uname));
    case 'screening_signoff':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can sign off screening.' });
      return out_(screeningSignoff_(body, uname));
    case 'contact_migration_preview': if (who.role !== 'admin') return out_({ ok: false, error: 'Admin only.' }); return out_(contactMigration_(false, uname));
    case 'contact_migration_apply': if (who.role !== 'admin') return out_({ ok: false, error: 'Admin only.' }); return out_(contactMigration_(true, uname));
    case 'validation_release': if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can release a record from Source Validation.' }); return out_(validationRelease_(body, who, uname));
    case 'source_report': if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Admin or Max only.' }); return out_(sourceReport_());
    case 'validation_status': if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Admin or Max only.' }); return out_(validationStatus_(body.batch));
    case 'release':
      return out_(suppressionDecision_(body, who, uname, false));
    case 'suppress':
      return out_(suppressionDecision_(body, who, uname, true));
    case 'screen':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can run contact screening.' });
      return out_(screenAll_(uname));
    case 'website':
      return out_(websiteDecision_(body, who, uname));
    case 'recover':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can start website recovery.' });
      return out_(recoverWebsites_('Manual · ' + uname, Math.min(20, Number(body.n) || 10)));
    case 'delete':
      if (who.role !== 'admin') return out_({ ok: false, error: 'Administrator only.' });
      return out_(delete_(uname, String(body.k || '')));
    case 'research_next':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can start research.' });
      return out_(researchBatch_('Manual · ' + uname, Math.min(15, Number(body.n) || 10)));
    case 'audit': return out_({ ok: true, rows: lastRows_('Activity', 100) });
    default: return out_({ ok: false, error: 'unknown action' });
  }
}

function pull_(since) {
  const now = Date.now();
  const rows = sheet_('Store', STORE).getDataRange().getValues();
  const items = [];
  for (let i = 1; i < rows.length; i++) {
    if (/^sys:/.test(rows[i][0])) continue;
    const at = Number(rows[i][3]);
    if (at > since) {
      let v = null;
      try { v = JSON.parse(rows[i][1] || 'null'); } catch (err) { v = null; }
      items.push({ k: rows[i][0], v: v, by: rows[i][2], at: at });
    }
  }
  return { ok: true, items: items, now: now };
}

function push_(user, items, who) {
  who = who || { name: user, role: 'admin' };
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const store = sheet_('Store', STORE);
    const rows = store.getDataRange().getValues();
    const index = {};
    for (let i = 1; i < rows.length; i++) index[rows[i][0]] = i + 1;
    const now = Date.now();
    let saved = 0; var SUPIDX_ = null;
    var rejected = [], audit = [];
    items.slice(0, MAX_ITEMS).forEach(function (it) {
      const k = String(it.k || '').slice(0, 200);
      if (!/^(q|lead|cfg):/.test(k)) return;
      var val = JSON.stringify(it.v === undefined ? null : it.v);
      if (val.length > MAX_VALUE) { rejected.push(k + ': too large'); return; }
      if (k === 'cfg:questionnaire' && who.role !== 'max' && who.role !== 'admin') { rejected.push(k + ': only Max can approve the questionnaire'); return; }
      if (/^cfg:(email|imports|review)$/.test(k) && who.role !== 'admin') { rejected.push(k + ': administrator only'); return; }
      if (/^q:/.test(k) && who.role === 'gloria' && !/^q:gloria:/.test(k)) { rejected.push(k + ': Gloria can only save her own merchant validation forms'); return; }
      if (/^lead:/.test(k)) {
        var prev = index[k] ? safeParse_(rows[index[k] - 1][1]) : null;
        if (it.v && typeof it.v === 'object') {
          if (prev && prev.suppression) it.v.suppression = prev.suppression;          // only the release/suppress actions change it
          else if (prev && isSupSource_(it.v)) it.v.suppression = suppressionFor_(it.v, {});   // an existing lead now linked to Max's files
          else if (prev) delete it.v.suppression;
          else { if (!SUPIDX_) SUPIDX_ = supIndex_(rows); var sp = suppressionFor_(it.v, SUPIDX_); if (sp) it.v.suppression = sp; else delete it.v.suppression; }
          if (prev && prev.integration) it.v.integration = prev.integration;
          if (prev) { if (prev.hold) it.v.hold = prev.hold; else delete it.v.hold; if (prev.validation) it.v.validation = prev.validation; }   // source-validation hold: only the validation run or admin action changes it
          if (prev && !prev.suppression && it.v.suppression) { prev.suppression = it.v.suppression; storeSet_(k, prev, 'Suppression check'); } // kept even if this push is rejected
        }
        if (it.v && prev && it.v.stage && it.v.stage !== prev.stage && OUTREACH_STAGES_[it.v.stage] && !(it.v.suppression && it.v.suppression.suppressed)) {
          var fresh = recheck_(k, it.v, prev, rows);                    // re-check at the moment of approval, against current data
          if (fresh) { it.v.suppression = fresh; prev.suppression = fresh; storeSet_(k, prev, 'Suppression re-check'); }
        }
        var why = stageCheck_(prev, it.v, who) || websiteGuard_(prev, it.v, who);
        if (why) { rejected.push(k + ': ' + why); return; }
        val = JSON.stringify(it.v);
        var ps = prev && prev.stage, ns = it.v && it.v.stage;
        var lastSt = it.v && it.v.stages && it.v.stages[it.v.stages.length - 1];
        var actor = lastSt && lastSt.role === 'system' && lastSt.stage === ns ? 'SYSTEM / AUTOMATED PROCESS (sent from ' + user + "'s session)" : user + ' (' + who.role + ')';
        if (ns && ns !== ps) audit.push([new Date(), actor, 'stage', k + ' · ' + (it.v.name || '') + ' · ' + (ps || 'new') + ' → ' + ns]);
      }
      const row = [k, val, user, now];
      if (index[k]) store.getRange(index[k], 1, 1, 4).setValues([row]);
      else { store.appendRow(row); index[k] = store.getLastRow(); }
      saved++;
    });
    sheet_('Activity', ACTIVITY).appendRow([new Date(), user + ' (' + who.role + ')', 'push',
      saved + ' item(s): ' + items.slice(0, 5).map(function (i) { return i.k; }).join(', ')]);
    if (audit.length) { var a = sheet_('Activity', ACTIVITY); a.getRange(a.getLastRow() + 1, 1, audit.length, 4).setValues(audit); }
    return { ok: true, saved: saved, rejected: rejected, now: now };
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
      volumeCurrency: clean_(f.volume_currency, 10),
      methods: clean_(f.methods, 200),
      crypto: clean_(f.crypto, 40),
      registration: clean_(f.registration, 60),
      operating: clean_(f.operating, 200),
      model: clean_(f.model, 300),
      ramp: clean_(f.ramp, 60),
      coins: clean_(f.coins, 200),
      challenges: clean_(f.challenges, 1000),
      integration: clean_(f.integration, 500),
      timeline: clean_(f.timeline, 60),
      interest: clean_(f.interest, 60),
      ref: clean_(f.ref, 40),
      mid: clean_(f.mid, 20),
      received: now.toISOString()
    },
    stage: 'Discovered',
    stages: [{ stage: 'Discovered', at: now.toISOString(), by: 'Merchant questionnaire', role: 'merchant' }]
  };
  if (/^\d+$/.test(rec.inbound.mid)) rec.linkedTo = Number(rec.inbound.mid);
  if (rec.registration) rec.country = rec.inbound.registration;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    sheet_('Store', STORE).appendRow(['lead:' + id, JSON.stringify(rec), 'Website form', now.getTime()]);
    sheet_('Inbound', INBOUND).appendRow([now, rec.name, rec.domain, rec.country, rec.industry, rec.inbound.volume,
      rec.inbound.methods, rec.inbound.crypto, rec.contact, rec.role, email, rec.notes, id]);
    sheet_('Activity', ACTIVITY).appendRow([now, 'Merchant questionnaire', 'apply', company + (rec.linkedTo ? ' → merchant ' + rec.linkedTo : '')]);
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
      mail_(rec.inbound.email, fill_(cfg.replySubject, rec).slice(0, 200), fill_(cfg.replyBody, rec), opts);
    }
    const team = String(cfg.notify || '').split(/[,;\s]+/).filter(function (x) { return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x); }).slice(0, 5);
    if (team.length) {
      mail_(team.join(','), 'New merchant application: ' + rec.name,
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
  mail_(Session.getEffectiveUser().getEmail(), 'Kaskade Hub email test', 'Email sending works.');
}

function book_() {
  var pr = PropertiesService.getScriptProperties();
  const id = SHEET_ID || pr.getProperty('SHEET_ID');
  // Staging guard: a staging project must never open the production sheet (PROD_SHEET_ID is set only in staging's properties).
  if (env_() === 'staging' && (!id || id === pr.getProperty('PROD_SHEET_ID'))) throw new Error('Staging is not allowed to use the production sheet.');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}
/** 'staging' when the ENV script property says so; anything else is production. */
function env_() { return PropertiesService.getScriptProperties().getProperty('ENV') === 'staging' ? 'staging' : 'production'; }
/** Staging never emails anyone: it logs what it would have sent. */
function mail_(to, subject, body, opt) {
  if (env_() === 'staging') { try { sheet_('Activity', ACTIVITY).appendRow([new Date(), 'STAGING', 'email suppressed', 'to ' + to + ': ' + subject]); } catch (e) {} return; }
  MailApp.sendEmail(to, subject, body, opt || {});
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
  if (obj && typeof obj === 'object' && !obj.env) obj.env = env_();
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


/* ---------- Live lead research (free public sources only) ----------
 * Sources: Wikidata (companies by industry), GDELT (recent news), UK Companies
 * House (needs a free key in Script properties → CH_KEY), and a polite check
 * of one merchant's own homepage. No LinkedIn, no logins, no CAPTCHA or
 * paywall bypass, no personal contact harvesting. robots.txt is honoured.
 * Results are cached for 6 hours and capped per day (DAILY_CAP).
 */
const DAILY_CAP = 300;
const UA = 'KaskadeHubResearch/1.0 (team research; contact via script owner)';
const WD_PRESETS = {
  igaming: ['Q11416', 'Q3550859', 'Q1506462', 'Q65496063', 'Q770881', 'Q133215'],
  forex: ['Q66076', 'Q1129769', 'Q4182927', 'Q160117'],
  gaming: ['Q941594', 'Q300920'],
  crypto: ['Q25401607'],
  payments: ['Q1956140']
};
const CH_SIC = { igaming: '92000', forex: '66120', gaming: '58210', crypto: '66190', payments: '66190' };
const GD_TERMS = {
  igaming: '(igaming OR "online casino" OR sportsbook OR "betting operator")',
  forex: '(forex OR "CFD broker" OR "FX broker")',
  gaming: '("game studio" OR "mobile game" OR esports)',
  crypto: '("crypto exchange" OR stablecoin)',
  payments: '("payment provider" OR "payment gateway")'
};

function research_(user, b) {
  const src = String(b.source || '');
  const preset = String(b.preset || '').toLowerCase();
  const q = clean_(b.q, 120);
  const cache = CacheService.getScriptCache();
  const ck = 'r:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, src + '|' + preset + '|' + q));
  const hit = cache.get(ck);
  if (hit) return { ok: true, cached: true, source: src, results: JSON.parse(hit) };
  const props = PropertiesService.getScriptProperties();
  const day = Utilities.formatDate(new Date(), 'UTC', 'yyyyMMdd');
  const used = Number(props.getProperty('RUNS_' + day) || 0);
  if (used >= DAILY_CAP) return { ok: false, error: 'Daily research limit reached (' + DAILY_CAP + '). Try again tomorrow.' };
  let results;
  try {
    if (src === 'wikidata') results = wikidata_(preset, q);
    else if (src === 'gdelt') { try { results = gdelt_(preset, q); } catch (e) { results = []; } if (!results.length) results = newsRss_(preset, q); }
    else if (src === 'ch') results = companiesHouse_(preset, q, props.getProperty('CH_KEY'));
    else if (src === 'site') results = site_(q);
    else return { ok: false, error: 'unknown source' };
  } catch (err) {
    return { ok: false, error: String(err.message || err).slice(0, 200) };
  }
  props.setProperty('RUNS_' + day, String(used + 1));
  try { cache.put(ck, JSON.stringify(results), 21600); } catch (e) {}
  sheet_('Activity', ACTIVITY).appendRow([new Date(), user, 'research:' + src, (preset || '') + ' ' + q + ' → ' + results.length + ' result(s)']);
  return { ok: true, source: src, results: results, used: used + 1, cap: DAILY_CAP };
}

function getJson_(url, opt) {
  const o = { muteHttpExceptions: true, headers: (opt && opt.headers) || { 'User-Agent': UA, 'Accept': 'application/json' } };
  let r = UrlFetchApp.fetch(url, o);
  if (r.getResponseCode() === 429) { Utilities.sleep(6000); r = UrlFetchApp.fetch(url, o); }
  const code = r.getResponseCode();
  if (code === 401) throw new Error('The source rejected the key. Check CH_KEY in Script properties.');
  if (code === 429) throw new Error('This source is busy (it limits shared Google servers). Try again in a few minutes, or use another source.');
  if (code >= 400) throw new Error('Source returned HTTP ' + code);
  const t = r.getContentText();
  try { return JSON.parse(t); } catch (e) { throw new Error('The source sent an unreadable answer. Try again shortly.'); }
}

function wikidata_(preset, q) {
  let ids = WD_PRESETS[preset];
  if (!ids && q) {
    const s = getJson_('https://www.wikidata.org/w/api.php?action=wbsearchentities&language=en&limit=3&format=json&search=' + encodeURIComponent(q));
    ids = (s.search || []).map(function (x) { return x.id; });
  }
  if (!ids || !ids.length) return [];
  const sparql = 'SELECT ?co ?coLabel ?site ?ctryLabel ?hqLabel ?indLabel WHERE { VALUES ?ind { ' +
    ids.map(function (i) { return 'wd:' + i; }).join(' ') + ' } ?co wdt:P452 ?ind . ' +
    'OPTIONAL{?co wdt:P856 ?site} OPTIONAL{?co wdt:P17 ?ctry} OPTIONAL{?co wdt:P159 ?hq} ' +
    'FILTER NOT EXISTS{?co wdt:P576 ?d} SERVICE wikibase:label { bd:serviceParam wikibase:language "en". } } LIMIT 150';
  const j = getJson_('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(sparql), { headers: { 'User-Agent': UA, 'Accept': 'application/sparql-results+json' } });
  const seen = {}, out = [];
  (j.results.bindings || []).forEach(function (r) {
    const name = r.coLabel && r.coLabel.value;
    if (!name || /^Q\d+$/.test(name) || seen[name]) return;
    seen[name] = 1;
    out.push({
      name: name, domain: r.site ? r.site.value : '', country: r.ctryLabel ? r.ctryLabel.value : '',
      hq: r.hqLabel ? r.hqLabel.value : '', industry: r.indLabel ? r.indLabel.value : '',
      url: r.co.value, src: 'Wikidata', note: 'Listed on Wikidata under ' + (r.indLabel ? r.indLabel.value : 'this industry')
    });
  });
  return out;
}

function gdelt_(preset, q) {
  const terms = [GD_TERMS[preset], q ? '"' + q.replace(/"/g, '') + '"' : ''].filter(String).join(' ');
  if (!terms) return [];
  const query = terms + ' (payments OR "payment provider" OR expansion OR licence OR license) sourcelang:english';
  const j = getJson_('https://api.gdeltproject.org/api/v2/doc/doc?mode=artlist&format=json&maxrecords=50&sort=datedesc&timespan=3months&query=' + encodeURIComponent(query));
  return (j.articles || []).map(function (a) {
    return { title: a.title, url: a.url, domain: a.domain, country: a.sourcecountry || '', date: String(a.seendate || '').slice(0, 8), src: 'GDELT news' };
  });
}

function companiesHouse_(preset, q, key) {
  if (!key) throw new Error('Companies House needs a free API key. Add it in Apps Script → Project Settings → Script properties as CH_KEY.');
  const auth = { 'Authorization': 'Basic ' + Utilities.base64Encode(key + ':'), 'User-Agent': UA };
  let url;
  if (CH_SIC[preset] && !q) url = 'https://api.company-information.service.gov.uk/advanced-search/companies?company_status=active&size=100&sic_codes=' + CH_SIC[preset];
  else url = 'https://api.company-information.service.gov.uk/search/companies?items_per_page=50&q=' + encodeURIComponent(q || preset);
  const j = getJson_(url, { headers: auth });
  return (j.items || []).filter(function (c) { return !c.company_status || c.company_status === 'active'; }).map(function (c) {
    const a = c.registered_office_address || c.address || {};
    return {
      name: c.company_name || c.title, number: c.company_number, country: 'United Kingdom',
      hq: [a.locality, a.postal_code].filter(String).join(', '), industry: (c.sic_codes || []).join(', '),
      created: c.date_of_creation || '', url: 'https://find-and-update.company-information.service.gov.uk/company/' + c.company_number,
      src: 'UK Companies House', note: 'Active UK company' + (c.date_of_creation ? ', incorporated ' + c.date_of_creation : '')
    };
  });
}

function site_(domain) {
  const d = String(domain || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) || /linkedin\.com$/.test(d)) throw new Error('Enter a company website domain, e.g. example.com');
  const base = 'https://' + d;
  const rb = UrlFetchApp.fetch(base + '/robots.txt', { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': UA } });
  if (rb.getResponseCode() === 200) {
    let applies = false, blocked = false;
    rb.getContentText().split(/\r?\n/).forEach(function (line) {
      const m = line.replace(/#.*/, '').trim().match(/^(user-agent|disallow)\s*:\s*(.*)$/i);
      if (!m) return;
      if (/user-agent/i.test(m[1])) applies = (m[2].trim() === '*' || /kaskade/i.test(m[2]));
      else if (applies && m[2].trim() === '/') blocked = true;
    });
    if (blocked) return [{ domain: d, blocked: true, src: 'Website check', note: 'This site asks automated tools not to read it (robots.txt). Not checked.' }];
  }
  const r = UrlFetchApp.fetch(base + '/', { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': UA } });
  if (r.getResponseCode() >= 400) throw new Error('The website returned HTTP ' + r.getResponseCode() + '. It may block automated visits; check it by hand.');
  const html = r.getContentText().slice(0, 600000);
  if (/captcha|cf-challenge|are you a robot/i.test(html) && html.length < 20000) return [{ domain: d, blocked: true, src: 'Website check', note: 'The site shows a bot check. Not bypassed; check it by hand.' }];
  return [parseSite_(d, html, base)];
}
/* ---- Deep research: the company's own payment/licence/about pages (same site, public, robots respected) ---- */
var DEEP_RE_ = /(payment|deposit|withdraw|cashier|banking|payout|funding|faq|help|licen[cs]|regulat|about|terms|contact|kontakt|impressum|imprint|legal|partner|affiliate|b2b|business)/i;
function robotsDisallow_(txt) { var out = [], applies = false; String(txt || '').split(/\r?\n/).forEach(function (line) { var m = line.replace(/#.*/, '').trim().match(/^(user-agent|disallow)\s*:\s*(.*)$/i); if (!m) return; if (/user-agent/i.test(m[1])) applies = (m[2].trim() === '*' || /kaskade/i.test(m[2])); else if (applies && m[2].trim()) out.push(m[2].trim()); }); return out; }
function deepLinks_(domain, html, disallow) {
  var seen = {}, picks = [], host = domain.replace(/^www\./, ''), re = /<a[^>]+href=["']([^"'#]+)["'][^>]*>([\s\S]{0,120}?)<\/a>/gi, m;
  while ((m = re.exec(html)) && picks.length < 40) {
    var href = m[1].trim(), label = m[2].replace(/<[^>]+>/g, ' ');
    if (/^(mailto|tel|javascript):/i.test(href)) continue;
    var url = /^https?:\/\//i.test(href) ? href : 'https://' + domain + (href.charAt(0) === '/' ? '' : '/') + href;
    var u = url.match(/^https?:\/\/([^\/?#]+)(\/[^?#]*)?/i); if (!u) continue;
    if (u[1].toLowerCase().replace(/^www\./, '') !== host) continue;           // same company site only
    var path = u[2] || '/'; if (path === '/' || seen[path]) continue;
    if (disallow.some(function (d) { return path.indexOf(d) === 0; })) continue; // respect robots.txt
    if (/\.(pdf|jpg|png|zip|svg)$/i.test(path) || /login|sign-?in|register|account|cart/i.test(path)) continue; // no logins
    if (!DEEP_RE_.test(path + ' ' + label)) continue;
    seen[path] = 1; picks.push({ url: 'https://' + u[1] + path, score: /payment|deposit|withdraw|cashier|banking|payout/i.test(path + label) ? 0 : /contact|kontakt|impressum|imprint|partner|b2b/i.test(path + label) ? 1 : /licen|regulat/i.test(path + label) ? 2 : 3 });
  }
  picks.sort(function (a, b) { return a.score - b.score; });
  return picks.slice(0, rcfg_('DEEP_PAGES', 5)).map(function (p) { return p.url; });
}
/** Business contact points the company itself publishes. Company-domain or role mailboxes only (info@, sales@, partners@…);
 * personal addresses are never stored, and addresses are never guessed. Outreach still needs human approval. */
var ROLE_MB_ = /^(info|contact|hello|sales|business|bizdev|bd|partners?|partnerships?|affiliates?|b2b|commercial|payments?|finance|support|customer\.?service|help|office|press|marketing|compliance|legal|enquir(y|ies)|inquir(y|ies))$/i;
function deepContacts_(domain, html) {
  var host = domain.replace(/^www\./, '').toLowerCase(), em = {}, ph = {}, c = {};
  (html.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || []).forEach(function (e) { e = e.toLowerCase().replace(/\.(png|jpg|gif|svg|webp)$/, ''); var p = e.split('@'), d = p[1];
    if (/\.(png|jpg|gif|svg|webp)$/.test(e) || /example|sentry|wixpress|domain\.com/.test(d)) return;
    if ((d === host || d.slice(-host.length - 1) === '.' + host) && ROLE_MB_.test(p[0])) em[e] = 1; });
  (html.match(/(?:tel:|phone[^<\d+]{0,20}|telephone[^<\d+]{0,20}|call us[^<\d+]{0,20})(\+?\d[\d\s().-]{6,18}\d)/gi) || []).forEach(function (m) { var n = (m.match(/\+?\d[\d\s().-]{6,18}\d/) || [])[0]; if (n) ph[n.replace(/\s+/g, ' ').trim()] = 1; });
  c.emails = Object.keys(em).slice(0, 6); c.phones = Object.keys(ph).slice(0, 3);
  c.form = /<form[\s\S]{0,4000}?(message|enquiry|inquiry|subject)/i.test(html);
  var li = (html.match(/https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/[A-Za-z0-9_-]+/i) || [])[0]; if (li) c.linkedinCompany = li; // link only, never opened
  return c;
}
/* ---- Contact validation: syntax, company domain, live mail server (MX via DNS-over-HTTPS), phone sanity ---- */
var CC_ = { 'United Kingdom': '44', 'UK': '44', 'Malta': '356', 'Poland': '48', 'Cyprus': '357', 'Gibraltar': '350', 'Isle of Man': '44', 'Ireland': '353', 'Germany': '49', 'Sweden': '46', 'Estonia': '372', 'Curaçao': '599', 'Netherlands': '31', 'Spain': '34', 'Italy': '39', 'France': '33', 'Australia': '61', 'Canada': '1', 'United States': '1', 'Brazil': '55', 'Philippines': '63' };
function mxStatus_(domain) {
  var ck = 'mx:' + domain, cache = CacheService.getScriptCache(), hit = cache.get(ck); if (hit) return hit;
  var st = 'unknown';
  try {
    var j = safeParse_(UrlFetchApp.fetch('https://dns.google/resolve?type=MX&name=' + encodeURIComponent(domain), { muteHttpExceptions: true }).getContentText()) || {};
    if (j.Status === 3) st = 'no-domain';                                                   // NXDOMAIN
    else if ((j.Answer || []).some(function (a) { return a.type === 15 && !/^0 \.$/.test(a.data); })) st = 'ok'; // has a real mail server
    else if ((j.Answer || []).some(function (a) { return a.type === 15; })) st = 'no-mail';  // "null MX": domain says it takes no mail
    else { var a = safeParse_(UrlFetchApp.fetch('https://dns.google/resolve?type=A&name=' + encodeURIComponent(domain), { muteHttpExceptions: true }).getContentText()) || {}; st = (a.Answer || []).length ? 'weak' : 'no-mail'; }
  } catch (e) { st = 'unknown'; }
  cache.put(ck, st, 21600); return st;
}
function phoneCheck_(raw, country) {
  var d = String(raw).replace(/[^\d+]/g, ''), intl = d.charAt(0) === '+' || d.slice(0, 2) === '00', digits = d.replace(/^\+|^00/, '');
  if (digits.length < 8 || digits.length > 15) return { n: raw, status: 'invalid', why: 'wrong length' };
  if (/^(\d)\1+$/.test(digits) || /^(?:\d{0,4})(?:0123456789|123456789|1234567890|987654321)$/.test(digits) || /(\d)\1{6,}/.test(digits)) return { n: raw, status: 'invalid', why: 'looks like a placeholder' };
  var cc = CC_[country || ''];
  if (intl && cc && digits.indexOf(cc) !== 0) return { n: '+' + digits, status: 'check', why: 'country code differs from registered country' };
  return { n: intl ? '+' + digits : raw, status: intl ? 'ok' : 'local', why: intl ? '' : 'no country code' };
}
function validateContacts_(r, c) {
  if (!c) return c;
  var good = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9.-]+\.[a-z]{2,}$/i, out = [];
  var mx = (c.emails || []).length ? mxStatus_(String(r.domain).replace(/^www\./, '')) : '';
  (c.emails || []).forEach(function (e) {
    var bad = !good.test(e) ? 'invalid format' : /^(no-?reply|donotreply|mailer-daemon|bounce)/i.test(e) ? 'no-reply address' : '';
    var st = bad ? 'invalid' : mx === 'ok' ? 'ok' : mx === 'weak' ? 'check' : mx === 'unknown' ? 'check' : 'invalid';
    out.push({ e: e, status: st, why: bad || ({ ok: 'company domain receives email', weak: 'domain has no mail server record (may still work)', unknown: 'mail server check unavailable', 'no-domain': 'domain does not exist', 'no-mail': 'domain does not accept email' })[mx] });
  });
  c.emailChecks = out; c.emails = out.filter(function (x) { return x.status !== 'invalid'; }).map(function (x) { return x.e; });
  c.phoneChecks = (c.phones || []).map(function (p) { return phoneCheck_(p, r.country); });
  c.phones = c.phoneChecks.filter(function (x) { return x.status !== 'invalid'; }).map(function (x) { return x.n; });
  c.checked = new Date().toISOString().slice(0, 10); c.mx = mx;
  return c;
}
function deepFacts_(text) {
  var f = {};
  var po = text.match(/(withdrawals?|payouts?|cash ?outs?)[^.]{0,80}?(instant(ly)?|within \d+\s*(?:-\s*\d+\s*)?(?:minutes?|hours?|business days?|days?)|\d+\s*(?:-\s*\d+\s*)?(?:hours?|business days?|days?))/i);
  if (po) f.payout = po[0].replace(/\s+/g, ' ').trim().slice(0, 120);
  var cur = {}; (text.match(/\b(EUR|GBP|USD|PLN|BRL|CAD|AUD|NZD|SEK|NOK|DKK|CHF|JPY|INR|MXN|ZAR|TRY|CZK|HUF|RON|USDT)\b/g) || []).forEach(function (c) { cur[c] = 1; }); f.currencies = Object.keys(cur).slice(0, 10);
  var lim = text.match(/(minimum|maximum|min\.?|max\.?)\s*(deposit|withdrawal)[^.]{0,40}?[€£$]\s?\d[\d,.]*|[€£$]\s?\d[\d,.]*[^.]{0,20}(minimum|maximum)\s*(deposit|withdrawal)/i);
  if (lim) f.limits = lim[0].replace(/\s+/g, ' ').trim().slice(0, 100);
  var lic = text.match(/licen[cs]e (no\.?|number)\s*[:#]?\s*[A-Z0-9\/-]{3,30}/i); if (lic) f.licenceNo = lic[0].slice(0, 80);
  return f;
}
/** What the website still doesn't tell us. Only Gloria's call can fill volume and payment problems. */
function researchGaps_(r) {
  var s = r.site || {}, g = [];
  if (!r.domain) return ['official website'];
  var op = s.opp || {}, ct0 = (s.deep || {}).contacts || {};
  if (r.entityType === 'platform' || r.integration === 'PLATFORM INTEGRATION CANDIDATE' || op.platform || op.b2b) { // platforms: different questions
    if (!(ct0.emails || []).length && !ct0.form) g.push('partnerships contact');
    if (!((s.platforms || []).length || /api|integration|docs/i.test(((s.deep || {}).pages || []).join(' ')))) g.push('integration / API details');
    if (!op.network) g.push('number of operator clients');
    return g;
  }
  if (!(s.payments || []).length && !(s.crypto || []).length) g.push('payment methods');
  if (!(s.deep || {}).payout) g.push('payout / withdrawal times');
  if (!(s.licences || []).length && /operator|forex/i.test(r.category || '')) g.push('licence');
  if (!((s.deep || {}).currencies || []).length) g.push('currencies / countries served');
  var ct = (s.deep || {}).contacts || {}; if (!(ct.emails || []).length && !(ct.phones || []).length && !ct.form) g.push('business contact');
  return g;
}
function parseSite_(d, html, base) {
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const title = ((html.match(/<title[^>]*>([^<]{0,140})/i) || [])[1] || '').trim();
  const desc = ((html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,300})/i) || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{0,300})/i) || [])[1] || '').trim();
  const find = function (list) { return list.filter(function (x) { return new RegExp('\\b' + x[1] + '\\b', 'i').test(text); }).map(function (x) { return x[0]; }); };
  return {
    domain: d, title: title, src: 'Website check', hash: Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text.slice(0, 200000))).slice(0, 16),
    payments: find([['Visa', 'visa'], ['Mastercard', 'mastercard'], ['Skrill', 'skrill'], ['Neteller', 'neteller'], ['PayPal', 'paypal'], ['Apple Pay', 'apple pay'], ['Google Pay', 'google pay'], ['Bank transfer', 'bank transfer|wire transfer'], ['Paysafecard', 'paysafecard'], ['Trustly', 'trustly'], ['PIX', 'pix'], ['UPI', 'upi'], ['GCash', 'gcash']]),
    crypto: find([['Bitcoin', 'bitcoin|btc'], ['USDT', 'usdt|tether'], ['USDC', 'usdc'], ['Ethereum', 'ethereum'], ['Crypto', 'crypto|cryptocurrency']]),
    licences: find([['Malta (MGA)', 'mga|malta gaming authority'], ['Curaçao', 'cura[cç]ao|gaming curacao'], ['UK Gambling Commission', 'gambling commission'], ['Isle of Man', 'isle of man'], ['Kahnawake', 'kahnawake'], ['Anjouan', 'anjouan'], ['CySEC', 'cysec'], ['FCA', 'financial conduct authority|fca'], ['ASIC', 'asic'], ['FSCA', 'fsca'], ['FSA Seychelles', 'seychelles'], ['Vanuatu (VFSC)', 'vfsc|vanuatu']]),
    signals: find([['Mentions payment problems', 'payment issues|withdrawal delays|deposit problems'], ['Hiring', 'careers|we.?re hiring|join our team'], ['Affiliate program', 'affiliate'], ['Multi-currency', 'multi.?currency|currencies']]),
    platforms: find([['API', 'api'], ['White label', 'white.?label'], ['Platform provider', 'platform provider|turnkey|b2b platform'], ['SoftSwiss', 'softswiss'], ['EveryMatrix', 'everymatrix'], ['Pragmatic Play', 'pragmatic play'], ['Evolution', 'evolution gaming'], ['MetaTrader', 'metatrader|mt4|mt5'], ['cTrader', 'ctrader'], ['B2Broker', 'b2broker']]),
    usCustomers: /\b(united states|usa)\b/i.test(text),
    opp: oppSignals_(text),
    description: desc, url: base + '/', checked: new Date().toISOString().slice(0, 10),
    note: 'Homepage read once, politely. Keywords only; no personal data kept.'
  };
}

function newsRss_(preset, q) {
  const base = { igaming: 'igaming OR "online casino" OR sportsbook', forex: 'forex broker OR "CFD broker"', gaming: '"game studio" OR esports', crypto: '"crypto exchange" OR stablecoin', payments: '"payment provider" OR "payment gateway"' }[preset] || '';
  const query = [base ? '(' + base + ')' : '', q ? '"' + q.replace(/"/g, '') + '"' : '', '(payments OR expansion OR licence OR license)', 'when:90d'].filter(String).join(' ');
  const r = UrlFetchApp.fetch('https://news.google.com/rss/search?hl=en&gl=US&ceid=US:en&q=' + encodeURIComponent(query), { muteHttpExceptions: true, headers: { 'User-Agent': UA } });
  if (r.getResponseCode() >= 400) throw new Error('News sources are busy right now. Try again in a few minutes.');
  const items = XmlService.parse(r.getContentText()).getRootElement().getChild('channel').getChildren('item');
  return items.slice(0, 50).map(function (it) {
    const srcEl = it.getChild('source');
    const d = new Date(it.getChildText('pubDate'));
    return { title: it.getChildText('title'), url: it.getChildText('link'), domain: srcEl ? srcEl.getText() : '', country: '',
      date: isNaN(d) ? '' : Utilities.formatDate(d, 'UTC', 'yyyyMMdd'), src: 'News' };
  });
}

/** Run once from the editor after pasting this version, to approve outside requests. */
function testResearch() {
  Logger.log(JSON.stringify(wikidata_('igaming', '').slice(0, 3)));
}


/* ---------- Version 2: personal access codes, roles, audit, scheduled discovery ----------
 * Roles: admin (Nae), gloria, max. Each person gets their own access code (stored only as a hash).
 * The old team code still works and acts as admin, so nothing breaks while people switch over.
 * Server-side stage rules (stageCheck_) stop anyone skipping Gloria's or Max's step.
 */
function hash_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(s))); }
function users_() { return safeParse_(PropertiesService.getScriptProperties().getProperty('USERS')) || {}; }
function auth_(body) {
  if (body.session) return sessionAuth_(String(body.session));
  if (body.idToken) return googleAuth_(String(body.idToken));
  var key = String(body.key || '');
  if (!key) return null;
  var u = users_()[hash_(key)];
  return u ? { name: u.name, role: u.role } : null;
}
/* ---------- Sign in with Google (alongside access codes) ----------
 * Script properties: GOOGLE_CLIENT_ID (the OAuth web client id, public) and
 * GOOGLE_USERS = {"email@x.com":{"name":"Nae","role":"admin"}, ...}. Only listed, verified emails get in.
 * The ID token is checked with Google's tokeninfo endpoint: audience, issuer, expiry and email_verified.
 * Verified results are cached (by token hash) for at most 5 minutes and never beyond the token's expiry.
 */
function googleUsers_() { return safeParse_(PropertiesService.getScriptProperties().getProperty('GOOGLE_USERS')) || {}; }
function googleAuth_(tok) {
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok) || tok.length > 4096) return null;
  var cid = PropertiesService.getScriptProperties().getProperty('GOOGLE_CLIENT_ID');
  if (!cid) return null;
  var ck = 'gid:' + hash_(tok), cache = CacheService.getScriptCache(), hit = cache.get(ck);
  var info = hit ? safeParse_(hit) : null;
  if (!info) {
    var r;
    try { r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { muteHttpExceptions: true }); }
    catch (e) { return null; }
    if (r.getResponseCode() !== 200) return null;
    info = safeParse_(r.getContentText());
    if (!info) return null;
    var left = Number(info.exp) - Math.floor(Date.now() / 1000);
    if (left > 30) cache.put(ck, JSON.stringify(info), Math.min(300, left - 10));
  }
  return googleCheck_(info, cid, googleUsers_(), Math.floor(Date.now() / 1000));
}
/** Pure check, unit-tested. */
function googleCheck_(info, cid, users, nowSec) {
  if (!cid || !info || info.aud !== cid) return null;
  if (['accounts.google.com', 'https://accounts.google.com'].indexOf(info.iss) < 0) return null;
  if (!(Number(info.exp) > nowSec)) return null;
  if (!(info.email_verified === true || info.email_verified === 'true')) return null;
  var u = users[String(info.email || '').toLowerCase()];
  return u && ['admin', 'gloria', 'max'].indexOf(u.role) >= 0 ? { name: u.name, role: u.role, via: 'google', email: String(info.email).toLowerCase() } : null;
}
/* ---------- Remember this device (30 days) after a verified Google sign-in ----------
 * Signed with SESSION_SECRET (Script Properties, created automatically, never sent to the browser).
 * Checked on every request: signature, expiry, and that the email is STILL on GOOGLE_USERS.
 * removeGoogleUser(email) therefore signs that person out everywhere; deleting SESSION_SECRET signs everyone out.
 */
var SESSION_DAYS = 30;
function sessionSecret_() {
  var p = PropertiesService.getScriptProperties(), s = p.getProperty('SESSION_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SESSION_SECRET', s); }
  return s;
}
function sessionSig_(payload) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, sessionSecret_())).replace(/=+$/, ''); }
function sessionMake_(email) { var pl = String(email).toLowerCase() + '|' + (Date.now() + SESSION_DAYS * 864e5); return pl + '|' + sessionSig_(pl); }
function sessionAuth_(t) {
  if (t.length > 400) return null;
  var i = t.lastIndexOf('|'); if (i < 0) return null;
  var pl = t.slice(0, i);
  if (sessionSig_(pl) !== t.slice(i + 1)) return null;
  var bits = pl.split('|'); if (bits.length !== 2 || !(Number(bits[1]) > Date.now())) return null;
  var u = googleUsers_()[bits[0]];
  return u && ['admin', 'gloria', 'max'].indexOf(u.role) >= 0 ? { name: u.name, role: u.role, via: 'session' } : null;
}
/** Run from the editor: allow a Google account. e.g. allowGoogleUser('me@gmail.com','Nae','admin') */
function allowGoogleUser(email, name, role) {
  if (['admin', 'gloria', 'max'].indexOf(role) < 0) throw new Error('role must be admin, gloria or max');
  var all = googleUsers_(); all[String(email).toLowerCase()] = { name: name, role: role, added: new Date().toISOString() };
  PropertiesService.getScriptProperties().setProperty('GOOGLE_USERS', JSON.stringify(all));
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'Administrator (editor)', 'security', 'Google sign-in allowed for ' + name + ' (' + role + ')']);
}
function removeGoogleUser(email) { var all = googleUsers_(); delete all[String(email).toLowerCase()]; PropertiesService.getScriptProperties().setProperty('GOOGLE_USERS', JSON.stringify(all)); }
/** Run from the editor: creates (or replaces) a personal code. Logs the code once; it is stored only as a hash. */
function createUser(name, role) {
  if (['admin', 'gloria', 'max'].indexOf(role) < 0) throw new Error('role must be admin, gloria or max');
  var all = users_();
  Object.keys(all).forEach(function (h) { if (all[h].name === name) delete all[h]; });
  var code = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  all[hash_(code)] = { name: name, role: role, created: new Date().toISOString() };
  PropertiesService.getScriptProperties().setProperty('USERS', JSON.stringify(all));
  return code;
}
/** Run once from the editor: creates personal codes for Nae, Gloria and Max and prints them. */
function setupUsers() { rotateAccessCodes(); }
/**
 * Run from the editor. Revokes every existing code (personal codes and the old shared team code),
 * issues new 64-character codes for Nae (admin), Gloria and Max, and writes them ONLY to a sheet tab
 * named "Access codes - delete after copying" in this private spreadsheet. Nothing goes to the log.
 * Copy each code to its owner privately, then delete the tab.
 */
function rotateAccessCodes() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('TEAM_KEY');
  props.setProperty('USERS', '{}');
  var rows = [['Person', 'Role', 'Access code', 'Issued']], now = new Date();
  [['Nae', 'admin'], ['Gloria', 'gloria'], ['Max', 'max']].forEach(function (u) { rows.push([u[0], u[1], createUser(u[0], u[1]), now]); });
  var book = book_(), name = 'Access codes - delete after copying';
  var old = book.getSheetByName(name); if (old) book.deleteSheet(old);
  var sh = book.insertSheet(name); sh.getRange(1, 1, rows.length, 4).setValues(rows);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'Administrator (editor)', 'security', 'All access codes rotated; legacy team code revoked']);
  Logger.log('New codes written to the private tab "' + name + '". Copy them to their owners privately, then delete the tab.');
}
/** Run from the editor to revoke someone. */
function removeUser(name) { var all = users_(); Object.keys(all).forEach(function (h) { if (all[h].name === name) delete all[h]; }); PropertiesService.getScriptProperties().setProperty('USERS', JSON.stringify(all)); }

var STAGE_ROLE = {
  'Gloria Validated': ['gloria', 'admin'],
  'Max Approval': ['gloria', 'admin', 'max'],
  'Outreach Approved': ['max', 'admin'],
  'Sales Qualified': ['max', 'admin'],
  'Activated': ['max', 'admin']
};
function stageCheck_(prev, next, who) {
  if (!next || typeof next !== 'object') return '';
  var ps = prev && prev.stage, ns = next.stage;
  if (ns && ns !== ps && STAGE_ROLE[ns] && STAGE_ROLE[ns].indexOf(who.role) < 0) return 'only ' + STAGE_ROLE[ns].join(' or ') + ' can move a lead to ' + ns;
  var hold = prev && prev.hold;
  if (hold && ns && ns !== ps && !HOLD_OK_[ns]) return 'held in the ' + hold.queue + ' queue (' + hold.reason + '): it cannot move to ' + ns + ' until the review releases it';
  var sup = (next.suppression || (prev && prev.suppression));
  if (sup && sup.suppressed && ns && ns !== ps && OUTREACH_STAGES_[ns]) return 'suppressed contact (' + sup.status + '): it cannot move to ' + ns + ' until Max or an administrator releases it with a reason';
  var pa = prev && prev.max && prev.max.approval, na = next.max && next.max.approval;
  if (na && na !== pa && who.role !== 'max' && who.role !== 'admin') return 'only Max can record his approval';
  var pps = prev && prev.partnerStage, nps = next.partnerStage;
  if (nps && nps !== pps && PARTNER_MAX_[nps] && who.role !== 'max' && who.role !== 'admin') return 'only Max can move a platform partner to ' + nps;
  var pg = prev && prev.gloria && prev.gloria.outcome, ng = next.gloria && next.gloria.outcome;
  if (ng && ng !== pg && who.role === 'max') return "Gloria's validation is recorded by Gloria";
  return '';
}
function safeParse_(t) { try { return JSON.parse(t); } catch (e) { return null; } }
function lastRows_(name, n) {
  var sh = book_().getSheetByName(name);
  if (!sh || sh.getLastRow() < 2) return [];
  var start = Math.max(2, sh.getLastRow() - n + 1);
  return sh.getRange(start, 1, sh.getLastRow() - start + 1, sh.getLastColumn()).getValues().reverse();
}

/* ---- Discovery runs ---- */
var RUNS = ['started', 'trigger', 'source', 'preset', 'status', 'found', 'added', 'excluded', 'duplicates', 'error', 'seconds'];
var DISCOVERY_PLAN = [['wikidata', 'igaming'], ['ch', 'igaming'], ['wikidata', 'forex'], ['ch', 'forex'], ['wikidata', 'gaming'], ['ch', 'gaming']];
var OFAC_ = ['cuba', 'iran', 'north korea', "democratic people's republic of korea", 'syria', 'crimea', 'donetsk', 'luhansk'];
var COMP_RX_ = /\b(payment (service )?provider|payment gateway|payment processor|psp|acquir|merchant services|crypto payment|coinspaid|cryptoprocessing|payhound|passimpay|cryptix|cryptogate|nowpayments|bitpay|coingate|triple-?a|paymentwall|paysafe|skrill|neteller|nuvei|checkout\.com|stripe|adyen|worldpay)\b/i;
function runs_(n) { return lastRows_('Runs', n).map(function (r) { var o = {}; RUNS.forEach(function (h, i) { o[h] = r[i] instanceof Date ? r[i].toISOString() : r[i]; }); return o; }); }
function connectors_() {
  var p = PropertiesService.getScriptProperties();
  var trig = ScriptApp.getProjectTriggers().filter(function (t) { return t.getHandlerFunction() === 'dailyDiscovery'; }).length > 0;
  return {
    wikidata: { status: 'CONNECTED', note: 'Public, no key needed' },
    ch: { status: p.getProperty('CH_KEY') ? 'CONNECTED' : 'NOT CONNECTED', note: p.getProperty('CH_KEY') ? 'Key set' : 'Add CH_KEY in Script properties' },
    website: { status: 'CONNECTED', note: 'Homepage read once; robots.txt respected' },
    schedule: { status: trig ? 'SCHEDULED DAILY' : 'NOT SCHEDULED', note: trig ? 'Discovery about 6 AM; website research hourly' : 'Run installDailyTrigger once from the editor' }
  };
}
function norm_(s) { return String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/\b(limited|ltd|llc|inc|plc|gmbh|s\.?a\.?|b\.?v\.?|corp(oration)?|holdings?|group|co)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
function dom_(s) { return String(s || '').toLowerCase().trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[\/?#\s]/)[0]; }
/** Triggers pass an event with triggerUid; a run started by hand from the editor doesn't, so it is labelled differently. */
function dailyDiscovery(e) { runDiscovery_(e && e.triggerUid ? 'Daily schedule' : 'Editor run'); }
/* ---------- Telegram team notifications (team group only; never merchants) ----------
 * Script properties: TELEGRAM_TOKEN (secret, set by Nae), TELEGRAM_CHAT_ID (found by telegramFindChat),
 * TELEGRAM_HANDLES (optional JSON, default {"Max":"Max_Bavar","Gloria":"Gigi_PH_23","Nae":"Nae_PH_23"}).
 */
function tgProps_() { var p = PropertiesService.getScriptProperties(); return { token: p.getProperty('TELEGRAM_TOKEN'), chat: p.getProperty('TELEGRAM_CHAT_ID'), handles: safeParse_(p.getProperty('TELEGRAM_HANDLES')) || { Max: 'Max_Bavar', Gloria: 'Gigi_PH_23', Nae: 'Nae_PH_23' } }; }
function tgSend_(text) {
  var t = tgProps_(); if (!t.token || !t.chat) return { ok: false, error: 'Telegram not configured' };
  if (env_() === 'staging') return { ok: false, error: 'staging: not sent' };
  var r = UrlFetchApp.fetch('https://api.telegram.org/bot' + t.token + '/sendMessage', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    payload: JSON.stringify({ chat_id: t.chat, text: text, disable_web_page_preview: true }) });
  return safeParse_(r.getContentText()) || { ok: false, error: 'HTTP ' + r.getResponseCode() };
}
/** Run from the editor once after adding the bot and sending /start@bot in the group. */
function telegramFindChat() {
  var t = tgProps_(); if (!t.token) throw new Error('Set TELEGRAM_TOKEN first');
  var r = safeParse_(UrlFetchApp.fetch('https://api.telegram.org/bot' + t.token + '/getUpdates', { muteHttpExceptions: true }).getContentText()) || {};
  var chats = {}; (r.result || []).forEach(function (u) { var m = u.message || u.my_chat_member || u.edited_message; var c = m && m.chat; if (c && /group/.test(c.type)) chats[c.id] = c.title; });
  var ids = Object.keys(chats); if (!ids.length) throw new Error('No group found: send /start@yourbot in the group, then run again');
  var pick = ids.filter(function (i) { return /Gloria|Max|Kaskade/i.test(chats[i]); })[0] || ids[0];
  PropertiesService.getScriptProperties().setProperty('TELEGRAM_CHAT_ID', String(pick));
  Logger.log('Telegram group set: ' + chats[pick]); return chats[pick];
}
function tgBizDays_(from) { var d = new Date(from), n = 0, now = new Date(); if (isNaN(d)) return 0; while (d < now) { d.setDate(d.getDate() + 1); var w = d.getDay(); if (w && w !== 6 && d <= now) n++; } return n; }
/** Builds the daily message. force=true sends even when nobody needs to act (used by telegramTest). */
var HUB_URL = 'https://kaskade-hub.github.io/';
var TG_HOUR = 17; // 5 PM Manila
/* What each person needs to act on, per company. Used to tell only what is NEW since the last message. */
function tgBuckets_(v) {
  var b = [], st = v.stage || '';
  if (v.listType || v.historical || /Suppressed|Rejected/.test(st)) return b;
  if (v.hold && v.hold.queue === 'Source Validation') b.push('max-validate');
  else if (st === 'Gloria Validated' || st === 'Max Approval') b.push('max-approve');
  else if (st === 'Gloria Review' || st === 'Research Qualified') b.push('gloria-qualify');
  if (v.recovery && v.recovery.status === 'review') b.push('nae-website');
  var ck = ((v.site || {}).deep || {}).contacts || {};
  if (!v.hold && (ck.emailChecks || []).some(function (x) { return x.status === 'ok'; })) b.push('gloria-contact');
  return b;
}
function tgLink_(v) { return HUB_URL + '#lead/' + v.id; }
/** Sends one message listing only what is new since the last message. Silent when nothing is new.
 * force=true (telegramTest) sends even when nothing is new. The first run only records the current state. */
function telegramDigest_(force) {
  var t = tgProps_(); if (!t.token || !t.chat) return 'not configured';
  var rows = sheet_('Store', STORE).getDataRange().getValues(), seen = storeGet_('sys:tgseen'), first = !seen; seen = seen || {};
  var now = {}, fresh = { 'max-validate': [], 'max-approve': [], 'gloria-qualify': [], 'gloria-contact': [], 'nae-website': [], found: [] };
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (!v || v.id == null) continue;
    var bk = tgBuckets_(v), old = seen[v.id];
    now[v.id] = bk;
    if (first) continue;
    if (old === undefined) { if (!v.listType && !v.historical && !/Suppressed|Rejected/.test(v.stage || '')) fresh.found.push(v); }
    bk.forEach(function (k) { if (!old || old.indexOf(k) < 0) fresh[k].push(v); });
  }
  setStore_('sys:tgseen', now, 'System');
  if (first && !force) return 'first run: state recorded, nothing sent';
  var h = t.handles, L = [], list = function (arr) { return arr.slice(0, 8).map(function (v) { return '• ' + (v.name || v.domain || ('#' + v.id)) + '\n  ' + tgLink_(v); }).join('\n') + (arr.length > 8 ? '\n• …and ' + (arr.length - 8) + ' more in the hub' : ''); };
  var maxV = fresh['max-validate'], maxA = fresh['max-approve'];
  if (maxV.length) L.push('@' + h.Max + ' new to check in Source Validation (' + maxV.length + '):\n' + list(maxV));
  if (maxA.length) L.push('@' + h.Max + ' new waiting for your approval (' + maxA.length + '):\n' + list(maxA));
  if (fresh['gloria-qualify'].length) L.push('@' + h.Gloria + ' new companies to qualify (' + fresh['gloria-qualify'].length + '):\n' + list(fresh['gloria-qualify']));
  if (fresh['gloria-contact'].length) L.push('@' + h.Gloria + ' new verified email contacts (' + fresh['gloria-contact'].length + '):\n' + list(fresh['gloria-contact']));
  if (fresh['nae-website'].length) L.push('@' + h.Nae + ' new websites to confirm (' + fresh['nae-website'].length + '):\n' + list(fresh['nae-website']));
  if (fresh.found.length) L.push('New companies found: ' + fresh.found.length + ' (no action needed until they are researched).');
  var act = maxV.length + maxA.length + fresh['gloria-qualify'].length + fresh['gloria-contact'].length + fresh['nae-website'].length;
  if (!act && !force) return 'nothing new';
  var msg = '🔎 Kaskade update · new since last message\n\n' + (L.length ? L.join('\n\n') : 'Nothing new. ✅') + '\n\nOpen the hub: ' + HUB_URL;
  var res = tgSend_(msg);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'System', 'notify', 'Telegram update ' + (res.ok ? 'sent (' + act + ' new items)' : 'failed: ' + (res.description || res.error))]);
  return res.ok ? 'sent' : (res.description || res.error);
}
/* No messages on UK (London) weekends or over Christmas / New Year (24 Dec – 2 Jan, London date).
 * Nothing is lost: items stay 'new' and arrive on the next working day. */
function tgQuietDay_(when) {
  var wd = Utilities.formatDate(when, 'Europe/London', 'u'), md = Utilities.formatDate(when, 'Europe/London', 'MMdd');
  return wd === '6' || wd === '7' || md >= '1224' || md <= '0102';
}
/** Called every hour by hourlyResearch: sends at most once a day, at 5 PM Manila. */
function telegramDailyCheck_() {
  var d = Utilities.formatDate(new Date(), 'Asia/Manila', 'yyyy-MM-dd'), hr = Number(Utilities.formatDate(new Date(), 'Asia/Manila', 'H'));
  var p = PropertiesService.getScriptProperties();
  if (!storeGet_('sys:tgseen')) return telegramDigest_(false); // first run: record what exists now, silently
  if (hr !== TG_HOUR || p.getProperty('TG_LAST_DAY') === d) return 'not now';
  if (tgQuietDay_(new Date())) { if (!storeGet_('sys:tgseen')) telegramDigest_(false); return 'quiet day (UK weekend or holiday weeks)'; }
  p.setProperty('TG_LAST_DAY', d);
  return telegramDigest_(false);
}
function telegramTest() { if (!tgProps_().chat) telegramFindChat(); var r = telegramDigest_(true); Logger.log(r); return r; }
function installDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'dailyDiscovery' || t.getHandlerFunction() === 'hourlyResearch') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('dailyDiscovery').timeBased().everyDays(1).atHour(6).create();
  ScriptApp.newTrigger('hourlyResearch').timeBased().everyHours(1).create();
  Logger.log('Daily discovery and hourly website research scheduled.');
}
/** Reads the homepages of leads not yet researched (Tier A first). Each lead is saved as soon as it's done. */
/* ---- Website research v3: small parallel batches, retry with backoff, caching ----
 * Apps Script's UrlFetchApp has no per-request timeout, so one slow site used to stall a whole run.
 * Now sites are fetched a few at a time with fetchAll (one request per site per batch, never more than
 * RESEARCH_BATCH sites at once), the run stops starting new batches after RESEARCH_BUDGET_S seconds,
 * and each record carries researchStatus:
 *   evidence | no-evidence (reachable, nothing relevant) | blocked (robots/bot check/401/403)
 *   unreachable (DNS, 404/410, or 3 failed tries) | temp-fail (429/5xx/timeout; retried after 1h, 4h, 24h)
 * Reachable sites are re-checked after RECHECK_DAYS; if the page is unchanged (same hash) no new evidence is added.
 */
function rcfg_(k, d) { var v = Number(PropertiesService.getScriptProperties().getProperty(k)); return v > 0 ? v : d; }
var RESEARCH_DONE_ = { 'evidence': 1, 'no-evidence': 1, 'blocked': 1, 'unreachable': 1 };
function researchDue_(v, now) {
  if (!v || !v.domain || v.file !== 'Live search' || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(v.domain) || /linkedin\.com$/.test(v.domain)) return false;
  if (v.forceResearch) return true;
  var st = v.researchStatus;
  if (!st) return !v.lastResearched || !!v.researchAttempt; // never researched, or an old run that hung
  if (st === 'temp-fail') return !v.nextResearch || Date.parse(v.nextResearch) <= now;
  if ((st === 'evidence' || st === 'no-evidence') && !(v.site && v.site.opp)) return true;
  if ((st === 'evidence' || st === 'no-evidence') && !(v.site && v.site.deep && v.site.deep.v >= 3)) return true; // one-time deep research (v3 validates contacts) // one-time refresh: researched before payment signals existed
  if (st === 'evidence' || st === 'no-evidence') return v.lastChecked && (now - Date.parse(v.lastChecked)) > rcfg_('RECHECK_DAYS', 30) * 864e5;
  return false;
}
function researchPri_(v) {
  var c = v.category || '', o = v.opp || {}, w = (v.site || {}).opp || {};
  if (v.forceResearch) return -9;
  if (/Gloria Review|Research Qualified|Gloria Validated|Max Approval/.test(v.stage || '')) return -2; // Gloria's and Max's companies first
  if (v.hold) return -1;
  if (/operator|forex/i.test(c) || /igaming|forex/.test(v.preset || '')) return 0;        // 1. Tier A operators
  if (/software vendor|platform/i.test(c) || w.platform || v.entityType === 'platform') return 1; // 2. platform candidates
  if (o.cls === 'A') return 2;                                                              // 3. direct crypto evidence
  if (o.cls === 'D' || w.crossBorder) return 3;                                             // 4. cross-border / infrastructure
  if (/general it/i.test(c)) return 5;
  return 4;                                                                                 // 5. other approved sectors
}
function fetchAllSafe_(urls) {
  var opt = { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': UA } };
  try { return UrlFetchApp.fetchAll(urls.map(function (u) { return Object.keys(opt).reduce(function (o, k) { o[k] = opt[k]; return o; }, { url: u }); })); }
  catch (e) { // one bad address fails the whole batch: fall back to one-by-one
    return urls.map(function (u) { try { return UrlFetchApp.fetch(u, opt); } catch (err) { return { error: String(err.message || err) }; } });
  }
}
function robotsBlocked_(txt) {
  var applies = false, blocked = false;
  String(txt || '').split(/\r?\n/).forEach(function (line) {
    var m = line.replace(/#.*/, '').trim().match(/^(user-agent|disallow)\s*:\s*(.*)$/i);
    if (!m) return;
    if (/user-agent/i.test(m[1])) applies = (m[2].trim() === '*' || /kaskade/i.test(m[2]));
    else if (applies && m[2].trim() === '/') blocked = true;
  });
  return blocked;
}
function researchBatch_(trigger, n) {
  var store = sheet_('Store', STORE), rows = store.getDataRange().getValues(), todo = [], now = Date.now();
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]);
    if (v && v.researchAttempt) { // a previous run died while reading this site (it hung): don't let it block every run
      v.researchHangs = (v.researchHangs || 0) + 1; delete v.researchAttempt;
      if (v.researchHangs >= 2) { v.researchStatus = 'unreachable'; v.lastChecked = new Date().toISOString().slice(0, 10); (v.evidence = v.evidence || []).push({ field: 'website', claim: 'Website kept hanging when read (twice). Check it by hand.', label: 'UNKNOWN', url: 'https://' + v.domain + '/', date: v.lastChecked, source: 'website' }); }
      else { v.researchStatus = 'temp-fail'; v.nextResearch = new Date(now + 6 * 3600e3).toISOString(); }
      store.getRange(i + 1, 1, 1, 4).setValues([['lead:' + v.id, JSON.stringify(v), 'Research (hang guard)', Date.now()]]); continue;
    }
    if (researchDue_(v, now)) todo.push({ row: i + 1, v: v, pri: researchPri_(v) });
  }
  todo.sort(function (a, b) { return a.pri - b.pri; });
  var batch = rcfg_('RESEARCH_BATCH', 5), budget = rcfg_('RESEARCH_BUDGET_S', 60) * 1000, t0 = Date.now();
  var today = new Date().toISOString().slice(0, 10), stats = { evidence: 0, 'no-evidence': 0, blocked: 0, unreachable: 0, 'temp-fail': 0, unchanged: 0 }, done = 0;
  var save = function (t) { store.getRange(t.row, 1, 1, 4).setValues([['lead:' + t.v.id, JSON.stringify(t.v), trigger, Date.now()]]); };
  var finish_ = function (t, status, w, note) {
      var r = t.v; r.evidence = r.evidence || []; delete r.researchAttempt;
      r.evidence = r.evidence.filter(function (e) { return e.source !== 'website' && e.url !== 'https://' + r.domain + '/'; }); // replace, never stack, website-derived evidence
      if (status === 'temp-fail') {
        r.researchTries = (r.researchTries || 0) + 1;
        if (r.researchTries >= 3) { status = 'unreachable'; note += ' (3 attempts)'; }
        else r.nextResearch = new Date(Date.now() + [3600e3, 4 * 3600e3, 24 * 3600e3][r.researchTries - 1]).toISOString();
      }
      r.researchStatus = status; r.lastChecked = today;
      if (w) { applySite_(r, w); r.researchTries = 0; delete r.nextResearch;
        var dp = w.deep || {}, u0 = 'https://' + r.domain + '/';
        if (dp.payout) r.evidence.push({ field: 'payout', claim: 'Website says: "' + dp.payout + '"', label: 'CREDIBLE', url: (dp.pages || [])[0] || u0, date: today, source: 'website' });
        if ((dp.currencies || []).length) r.evidence.push({ field: 'currencies', claim: 'Currencies on website: ' + dp.currencies.join(', '), label: 'CREDIBLE', url: u0, date: today, source: 'website' });
        if (dp.limits) r.evidence.push({ field: 'limits', claim: 'Website says: "' + dp.limits + '"', label: 'CREDIBLE', url: (dp.pages || [])[0] || u0, date: today, source: 'website' });
        if (dp.licenceNo) r.evidence.push({ field: 'licence', claim: 'Website states ' + dp.licenceNo + ' (not yet checked against the regulator)', label: 'CREDIBLE', url: u0, date: today, source: 'website' }); }
      else { r.lastResearched = today; r.evidence.push({ field: 'website', claim: note, label: 'UNKNOWN', url: 'https://' + r.domain + '/', date: today, source: 'website' }); }
      if (status === 'no-evidence') r.evidence.push({ field: 'website', claim: 'Website reachable, but it names no licences, payment methods, crypto or platforms', label: 'UNKNOWN', url: 'https://' + r.domain + '/', date: today, source: 'website' });
      delete r.forceResearch; classify_(r); opportunity_(r); r.researchGaps = researchGaps_(r);
      stats[status]++; done++; save(t);
    };
  for (var s0 = 0; s0 < Math.min(todo.length, n) && Date.now() - t0 < budget; s0 += batch) {
    var B = todo.slice(s0, Math.min(s0 + batch, n, todo.length));
    B.forEach(function (t) { t.v.researchAttempt = today; save(t); }); // marked first: a hang can't block the next run
    var robots = fetchAllSafe_(B.map(function (t) { return 'https://' + t.v.domain + '/robots.txt'; }));
    var go = [];
    B.forEach(function (t, j) { var rb = robots[j]; if (rb && !rb.error && rb.getResponseCode() === 200 && robotsBlocked_(rb.getContentText())) finish_(t, 'blocked', null, 'This site asks automated tools not to read it (robots.txt). Not checked.'); else go.push(t); });
    var pages = go.length ? fetchAllSafe_(go.map(function (t) { return 'https://' + t.v.domain + '/'; })) : [];
    var deepMap = {};
    try {
      var want = [];
      go.forEach(function (t, j) { var r = pages[j]; if (!r || r.error || r.getResponseCode() !== 200) return; var rb = robots[B.indexOf(t)];
        var dis = rb && !rb.error && rb.getResponseCode() === 200 ? robotsDisallow_(rb.getContentText()) : [];
        deepLinks_(t.v.domain, r.getContentText().slice(0, 600000), dis).forEach(function (u) { want.push({ id: t.v.id, url: u }); }); });
      if (want.length && Date.now() - t0 < budget * 0.6) { var got = fetchAllSafe_(want.map(function (x) { return x.url; }));
        want.forEach(function (x, k) { var pr = got[k]; var m = deepMap[x.id] = deepMap[x.id] || { html: '', pages: [] }; if (pr && !pr.error && pr.getResponseCode() === 200) { m.html += ' ' + pr.getContentText().slice(0, 150000); m.pages.push(x.url); } }); }
    } catch (e) { deepMap = {}; }
    go.forEach(function (t, j) {
      var r = pages[j];
      if (!r || r.error) { var msg = r && r.error || 'no response'; finish_(t, /dns|address unavailable|not found|invalid/i.test(msg) ? 'unreachable' : 'temp-fail', null, 'Website did not respond: ' + msg.slice(0, 100)); return; }
      var code = r.getResponseCode();
      if (code === 401 || code === 403) { finish_(t, 'blocked', null, 'The website refused automated access (HTTP ' + code + '). Not bypassed; check it by hand.'); return; }
      if (code === 404 || code === 410) { finish_(t, 'unreachable', null, 'The website returned HTTP ' + code + '.'); return; }
      if (code === 429 || code >= 500) { finish_(t, 'temp-fail', null, 'The website is temporarily unavailable (HTTP ' + code + ').'); return; }
      var html = r.getContentText().slice(0, 600000);
      if (/captcha|cf-challenge|are you a robot/i.test(html) && html.length < 20000) { finish_(t, 'blocked', null, 'The site shows a bot check. Not bypassed; check it by hand.'); return; }
      var dm = deepMap[t.v.id] || { html: '', pages: [] }, links = dm.pages, extra = dm.html;
      var w = parseSite_(t.v.domain, html + extra, 'https://' + t.v.domain);
      var plain = (html + extra).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      w.deep = deepFacts_(plain); w.deep.pages = links; w.deep.v = 3; w.deep.contacts = validateContacts_(t.v, deepContacts_(t.v.domain, html + extra));
      w.deep.contactPage = (links.filter(function (u) { return /contact|kontakt|impressum|imprint/i.test(u); })[0]) || '';
      w.note = links.length ? 'Homepage and ' + links.length + ' of its own public pages read (' + links.map(function (u) { return u.replace(/^https?:\/\/[^\/]+/, ''); }).join(', ') + '). Keywords only; no personal data kept.' : w.note;
      if (t.v.site && t.v.site.hash === w.hash && t.v.site.opp && t.v.site.deep && t.v.site.deep.v >= 3) { t.v.lastChecked = today; t.v.researchStatus = t.v.researchStatus || 'evidence'; delete t.v.researchAttempt; stats.unchanged++; save(t); done++; return; }
      var relevant = (w.licences.length + w.crypto.length + w.payments.length + w.platforms.length + w.signals.length) > 0 || !!(w.title || w.description);
      if ((w.opp && (w.opp.platform || w.opp.b2b || w.opp.network)) || /software|platform|general it/i.test(t.v.category || '')) { try { w.platformProbe = platformProbe_(t.v.domain); } catch (e) { w.platformProbe = { error: String(e.message || e).slice(0, 100) }; } }
      finish_(t, relevant ? 'evidence' : 'no-evidence', w, '');
    });
  }
  var secs = Math.round((Date.now() - t0) / 1000);
  sheet_('Runs', RUNS).appendRow([new Date().toISOString(), trigger, 'Website research', 'batch ' + batch, done || !todo.length ? 'OK' : 'FAILED', done, stats.evidence + stats['no-evidence'],
    stats.blocked + stats.unreachable, stats.unchanged, 'evidence ' + stats.evidence + ', no evidence ' + stats['no-evidence'] + ', blocked ' + stats.blocked + ', unreachable ' + stats.unreachable + ', retry later ' + stats['temp-fail'] + ', unchanged ' + stats.unchanged, secs]);
  return { ok: true, researched: stats.evidence + stats['no-evidence'], failed: stats.blocked + stats.unreachable + stats['temp-fail'], stats: stats, remaining: Math.max(0, todo.length - done), seconds: secs };
}
function hourlyResearch(e) { var tg = e && e.triggerUid ? 'Hourly research' : 'Editor run'; try { if (e && e.triggerUid) telegramDailyCheck_(); } catch (x0) { console.error('telegram: ' + x0); } researchBatch_(tg, rcfg_('RESEARCH_PER_RUN', 10)); try { openValidation_().forEach(function (b) { sourceValidationRun_(b, 90, 'SYSTEM (' + tg + ')'); }); } catch (x) {} if (PropertiesService.getScriptProperties().getProperty('RECOVERY_UNATTENDED') === 'on') recoverWebsites_(tg + ' · recovery', rcfg_('RECOVERY_PER_RUN', 15)); }

/* ---- Category classification (reviewable). An industry code alone never makes a software company a gaming merchant. ---- */
var SIC_CAT_ = { '92000': ['Gaming operator (gambling/betting)', 'High'], '66120': ['Forex / securities dealer', 'High'], '58210': ['Game developer / publisher', 'High'],
  '62011': ['General IT / software', 'High'], '62012': ['General IT / software', 'High'], '62020': ['General IT / software', 'High'], '62090': ['General IT / software', 'High'], '58290': ['Software vendor', 'High'] };
function classify_(r) {
  if (r.categoryReview && r.categoryReview.by) return r; // a person's decision wins
  var cat = '', conf = 'Low', basis = '';
  var sic = ((r.evidence || []).map(function (e) { return e.claim; }).join(' ').match(/SIC ([\d, ]+)/) || [])[1];
  if (sic) { var codes = sic.split(/[ ,]+/).filter(String); for (var i = 0; i < codes.length; i++) if (SIC_CAT_[codes[i]]) { cat = SIC_CAT_[codes[i]][0]; conf = SIC_CAT_[codes[i]][1]; basis = 'Companies House SIC ' + codes[i]; break; } }
  if (!cat) {
    var ind = String(r.industry || '').toLowerCase();
    if (/gambl|casino|betting|lotter|sportsbook/.test(ind)) { cat = 'Gaming operator (gambling/betting)'; conf = 'Medium'; basis = 'Wikidata industry "' + r.industry + '"'; }
    else if (/foreign exchange|forex|broker|contract for difference|cfd|securities/.test(ind)) { cat = 'Forex / securities dealer'; conf = 'Medium'; basis = 'Industry "' + r.industry + '"'; }
    else if (/video game|game develop|game publish/.test(ind)) { cat = 'Game developer / publisher'; conf = 'Medium'; basis = 'Wikidata industry "' + r.industry + '"'; }
    else if (/esport/.test(ind)) { cat = 'Esports organisation'; conf = 'Medium'; basis = 'Wikidata industry "' + r.industry + '"'; }
    else if (/software|it services|computer/.test(ind)) { cat = 'General IT / software'; conf = 'Medium'; basis = 'Industry "' + r.industry + '"'; }
    else if (ind) { cat = 'Other / unclear'; conf = 'Low'; basis = 'Industry "' + r.industry + '"'; }
  }
  var w = r.site || {};
  if ((w.licences || []).some(function (l) { return /MGA|Cura|Gambling|Isle of Man|Kahnawake|Anjouan/.test(l); }) && /operator|developer|unclear|^$/i.test(cat)) { cat = 'Gaming operator (gambling/betting)'; conf = 'High'; basis += (basis ? '; ' : '') + 'gambling licence named on website'; }
  if ((w.platforms || []).some(function (p) { return /White label|Platform provider/.test(p); }) && !/operator/i.test(cat)) { cat = 'Software vendor (gaming/trading platform)'; conf = 'Medium'; basis += (basis ? '; ' : '') + 'platform/white-label terms on website'; }
  r.category = cat || 'Unclassified'; r.categoryConfidence = cat ? conf : 'Low'; r.categoryBasis = basis || 'No industry information';
  return r;
}
/** Run once from the editor: adds category, confidence and basis to every existing lead. */
function reclassifyAll() {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), n = 0;
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!v) continue;
    var before = v.category; classify_(v);
    if (v.category !== before) { st.getRange(i + 1, 2).setValue(JSON.stringify(v)); n++; }
  }
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'SYSTEM / AUTOMATED PROCESS', 'classify', n + ' leads given a category with confidence and basis']);
  Logger.log(n + ' leads classified');
}

/* ---- Audit correction (append-only). Original actor stays in column B; the correction is added beside it. ---- */
var AUDIT_EXTRA_ = ['corrected_actor', 'correction_time', 'correction_reason'];
function correctAuditAttribution() {
  var sh = sheet_('Activity', ACTIVITY), data = sh.getDataRange().getValues(), now = new Date().toISOString();
  if (String(data[0][4] || '') !== 'corrected_actor') sh.getRange(1, 5, 1, 3).setValues([AUDIT_EXTRA_]);
  var LEG = /lead:9990000(00[2-9]|01\d|02\d|03[01])\b/, sys = 0, leg = 0, legIds = {};
  var SYS_STAGES = /→ (Discovered|Potential Fit|Research Qualified|Insufficient Information)$/;
  for (var i = 1; i < data.length; i++) {
    var who = String(data[i][1]), act = String(data[i][2]), det = String(data[i][3]);
    if (!/^Max \(max\)/.test(who) || data[i][4]) continue;
    var label = '', reason = '';
    if (LEG.test(det) && (act === 'stage' || act === 'push')) {
      label = 'LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED';
      reason = "Added by the retired in-browser search that ran automatically while Max's session was open; Max did not add these companies.";
      (det.match(/lead:\d+/g) || []).forEach(function (k) { legIds[k] = 1; }); leg++;
    } else if (act === 'stage' && SYS_STAGES.test(det) && !/lead:9990000001\b/.test(det)) {
      label = 'SYSTEM / AUTOMATED PROCESS';
      reason = "Automatic stage classification computed by the Hub in Max's browser and saved under his session; Max did not make this change.";
      sys++;
    } else if (act === 'push' && !/lead:9990000001\b|cfg:/.test(det) && /lead:/.test(det)) {
      label = 'SYSTEM / AUTOMATED PROCESS';
      reason = "Save of automatic stage changes sent from Max's session; Max did not make these changes.";
      sys++;
    }
    if (label) sh.getRange(i + 1, 5, 1, 3).setValues([[label, now, reason]]);
  }
  // Mark the 30 records themselves (nothing deleted; original ids and dates kept)
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), recs = 0;
  for (var j = 1; j < rows.length; j++) {
    if (!legIds[rows[j][0]]) continue;
    var v = safeParse_(rows[j][1]); if (!v) continue;
    v.provenance = { actor: 'LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED', correctedAt: now, reason: 'Added by the retired in-browser search in Max\'s session, not by Max. Source data is still the public record cited.' };
    st.getRange(j + 1, 1, 1, 4).setValues([[rows[j][0], JSON.stringify(v), 'Audit correction', Date.now()]]); recs++;
  }
  sh.appendRow([new Date(), 'Administrator (editor)', 'audit-correction', sys + ' rows relabelled SYSTEM / AUTOMATED PROCESS; ' + leg + ' rows relabelled LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED; ' + recs + ' lead records marked. Original actor values kept in column B.', '', now, 'Correction requested after production acceptance testing']);
  Logger.log(JSON.stringify({ system: sys, legacy: leg, records: recs }));
  return { system: sys, legacy: leg, records: recs };
}
function runDiscovery_(trigger) {
  var props = PropertiesService.getScriptProperties();
  var store = sheet_('Store', STORE);
  var runs = sheet_('Runs', RUNS);
  var rows = store.getDataRange().getValues();
  var names = {}, doms = {}, usedIds = {};
  var dnc = [];
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!v) continue;
    usedIds[v.id] = 1;
    if (v.name) names[norm_(v.name)] = 1;
    if (v.domain) doms[dom_(v.domain)] = 1;
  }
  var compOn = true; // Max: competitors are never prospects
  var summary = { ok: true, added: 0, found: 0, excluded: 0, duplicates: 0, failures: [] };
  var newLeads = [];
  var today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  DISCOVERY_PLAN.forEach(function (step) {
    var src = step[0], preset = step[1];
    if (/skip/.test(preset)) return;
    var t0 = Date.now();
    var res = null, err = '';
    for (var attempt = 0; attempt < 2 && !res; attempt++) {
      try {
        if (src === 'ch' && !props.getProperty('CH_KEY')) { err = 'NOT CONNECTED: CH_KEY missing'; break; }
        res = src === 'wikidata' ? wikidata_(preset, '') : companiesHouse_(preset, '', props.getProperty('CH_KEY'));
      } catch (e) { err = String(e.message || e).slice(0, 180); if (attempt === 0) Utilities.sleep(4000); }
    }
    var added = 0, excl = 0, dup = 0, nar = { dormant: 0, overdue: 0, young: 0, inactive: 0, cap: 0, unknown: 0 }, narrow = src === 'ch' && preset === 'gaming';
    (res || []).forEach(function (r) {
      var c = String(r.country || '').toLowerCase();
      if (c === 'united states' || c === 'united states of america' || OFAC_.indexOf(c) >= 0 || (compOn && COMP_RX_.test([r.name, r.industry, r.domain].join(' ')))) { excl++; return; }
      var nn = norm_(r.name), dd = dom_(r.domain);
      if (!nn || names[nn] || (dd && doms[dd])) { dup++; return; }
      if (narrow) {                                                           // narrowed: only trading, established companies; at most CH_GAMING_MAX a day
        if (added >= rcfg_('CH_GAMING_MAX', 25)) { nar.cap++; excl++; return; }
        var pf = chProfile_(r.number);
        if (!pf || pf.error) { nar.unknown++; excl++; return; }
        if (pf.status !== 'active') { nar.inactive++; excl++; return; }
        if (/dormant/i.test(pf.accountsType)) { nar.dormant++; excl++; return; }
        if (pf.accountsOverdue) { nar.overdue++; excl++; return; }
        if (pf.created && (Date.now() - Date.parse(pf.created)) < 365 * 864e5) { nar.young++; excl++; return; }
        r.profile = pf;
      }
      names[nn] = 1; if (dd) doms[dd] = 1;
      var id = nextId_(usedIds);
      var at = new Date().toISOString();
      var ev = [];
      if (src === 'ch') ev.push({ field: 'legitimacy', claim: 'Active UK company ' + r.number + (r.created ? ', incorporated ' + r.created : '') + (r.industry ? ', SIC ' + r.industry : ''), label: 'VERIFIED FACT', url: r.url, date: today });
      if (src === 'wikidata') ev.push({ field: 'industry', claim: 'Listed on Wikidata with industry "' + r.industry + '"', label: 'CREDIBLE INDICATION', url: r.url, date: today });
      if (r.country) ev.push({ field: 'country', claim: (src === 'ch' ? 'Registered in ' : 'Country on Wikidata: ') + r.country, label: src === 'ch' ? 'VERIFIED FACT' : 'CREDIBLE INDICATION', url: r.url, date: today });
      var rec = { id: id, name: r.name, domain: dd, country: r.country || '', countrySource: src === 'ch' ? 'registry' : 'wikidata',
        industry: src === 'ch' ? ({ igaming: 'Gambling and betting', forex: 'Forex / securities dealing', gaming: 'Gaming' })[preset] : (r.industry || preset), preset: preset,
        source: 'Live search · ' + r.src, sourceUrl: r.url, file: 'Live search', sources: [{ name: r.src, url: r.url, date: today }],
        discovered: today, lastChecked: today, added: today, stage: 'Discovered', stages: [{ stage: 'Discovered', at: at, by: trigger, role: 'system' }], evidence: ev, notes: '' };
      if (narrow) {
        rec.hold = { queue: 'Source Validation', batch: 'CH-gaming-' + today, reason: 'Companies House gaming search: every batch is checked before it can reach Gloria', at: at, by: trigger };
        rec.evidence.push({ field: 'registration', claim: 'Companies House profile at discovery: ' + r.profile.status + ' · ' + r.profile.type + ' · last accounts ' + (r.profile.lastAccounts || 'none') + ' (' + (r.profile.accountsType || 'n/a') + ')', label: 'VERIFIED FACT', url: r.url, date: today, source: 'discovery filter' });
      }
      classify_(rec); opportunity_(rec); newLeads.push(rec); added++;
    });
    summary.found += (res || []).length; summary.added += added; summary.excluded += excl; summary.duplicates += dup;
    if (!res) summary.failures.push(src + '/' + preset + ': ' + err);
    runs.appendRow([new Date().toISOString(), trigger, src === 'ch' ? 'UK Companies House' : 'Wikidata', preset, res ? 'OK' : (/NOT CONNECTED/.test(err) ? 'NOT CONNECTED' : 'FAILED'), (res || []).length, added, excl, dup, err || (narrow ? 'narrowed: dormant ' + nar.dormant + ', accounts overdue ' + nar.overdue + ', under 1 year old ' + nar.young + ', not active ' + nar.inactive + ', status unknown ' + nar.unknown + ', over daily cap ' + nar.cap : ''), Math.round((Date.now() - t0) / 1000)]);
  });
  Logger.log('Discovery searches done: ' + newLeads.length + ' new leads');
  // Save new leads first, so a slow website never loses the results
  var startRow = 0;
  if (newLeads.length) {
    var lock = LockService.getScriptLock(); lock.waitLock(20000);
    try {
      startRow = store.getLastRow() + 1;
      var sidx = supIndex_(store.getDataRange().getValues());
      newLeads.forEach(function (r) { var sp = suppressionFor_(r, sidx); if (sp) r.suppression = sp; });
      store.getRange(startRow, 1, newLeads.length, 4).setValues(newLeads.map(function (r) { return ['lead:' + r.id, JSON.stringify(r), trigger, Date.now()]; }));
    } finally { lock.releaseLock(); }
  }
  Logger.log('Saved new leads');
  var rb = researchBatch_(trigger + ' · research', 10), checked = rb.researched;
  sheet_('Activity', ACTIVITY).appendRow([new Date(), trigger, 'discovery', summary.added + ' added, ' + summary.excluded + ' excluded, ' + summary.duplicates + ' duplicates, ' + checked + ' websites checked' + (summary.failures.length ? '; failures: ' + summary.failures.join('; ') : '')]);
  summary.checked = checked;
  return summary;
}
function applySite_(r, w) {
  var d = w.checked || new Date().toISOString().slice(0, 10), u = 'https://' + r.domain + '/';
  r.lastResearched = d;
  if (w.blocked) { r.evidence.push({ field: 'website', claim: w.note, label: 'UNKNOWN', url: u, date: d, source: 'website' }); return; }
  r.site = w;
  if (w.title || w.description) r.evidence.push({ field: 'business', claim: 'Website describes itself as: ' + (w.title + (w.description ? ' — ' + w.description : '')).slice(0, 260), label: 'CREDIBLE INDICATION', url: u, date: d, source: 'website' });
  if (w.licences && w.licences.length) r.evidence.push({ field: 'legitimacy', claim: 'Licences named on the website: ' + w.licences.join(', ') + ' (not checked against the regulator)', label: 'CREDIBLE INDICATION', url: u, date: d, source: 'website' });
  if (w.crypto && w.crypto.length) r.evidence.push({ field: 'product', claim: 'Website mentions ' + w.crypto.join(', '), label: 'CREDIBLE INDICATION', url: u, date: d, source: 'website' });
  if (w.payments && w.payments.length) r.evidence.push({ field: 'need', claim: 'Payment methods named: ' + w.payments.join(', '), label: 'CREDIBLE INDICATION', url: u, date: d, source: 'website' });
  if (w.platforms && w.platforms.length) r.evidence.push({ field: 'integration', claim: 'Platform/API terms on website: ' + w.platforms.join(', '), label: 'INFERENCE', url: u, date: d, source: 'website' });
  (w.signals || []).forEach(function (sg) { r.evidence.push({ field: /payment/i.test(sg) ? 'need' : 'signal', claim: sg, label: 'INFERENCE', url: u, date: d, source: 'website' }); });
  if (w.usCustomers) r.evidence.push({ field: 'eligibility', claim: 'Website mentions the United States: check whether US customers are served (flag for Max/compliance; not a rejection)', label: 'INFERENCE', url: u, date: d, source: 'website' });
}

/** Questionnaire approval lives in the team sheet (cfg:questionnaire), set by Max in the Hub. */
function qcfg_() {
  var rows = sheet_('Store', STORE).getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === 'cfg:questionnaire') return safeParse_(rows[i][1]) || {};
  return {};
}

/** Administrator only: retires one record (used to clean up acceptance-test records). Audited. */
function delete_(user, k) {
  if (!/^(lead|cfg):/.test(k)) return { ok: false, error: 'Only lead or cfg records can be deleted.' };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var st = sheet_('Store', STORE), rows = st.getDataRange().getValues();
    for (var i = rows.length - 1; i >= 1; i--) if (rows[i][0] === k) {
      st.getRange(i + 1, 1, 1, 4).setValues([['deleted:' + k, 'null', user, Date.now()]]);
      sheet_('Activity', ACTIVITY).appendRow([new Date(), user + ' (admin)', 'delete', k]);
      return { ok: true, deleted: k };
    }
    return { ok: false, error: 'Not found' };
  } finally { lock.releaseLock(); }
}

/** Unique numeric ids (13-14 digits, safe in JavaScript). */
function nextId_(used) {
  var id;
  do { id = Number(String(Date.now()).slice(-10)) * 1000 + Math.floor(Math.random() * 1000); } while (used[id]);
  used[id] = 1;
  return id;
}
/**
 * One-off repair (run from the editor): earlier discovery runs could give two different companies the same id.
 * Every Store row after the first with the same key gets a new unique id and key. Nothing is deleted.
 */
function repairDuplicateIds() {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), seen = {}, used = {}, fixed = 0;
  for (var i = 1; i < rows.length; i++) { var v0 = /^lead:/.test(rows[i][0]) && safeParse_(rows[i][1]); if (v0 && v0.id) used[v0.id] = 1; }
  for (var j = 1; j < rows.length; j++) {
    var k = rows[j][0];
    if (!/^lead:/.test(k)) continue;
    if (!seen[k]) { seen[k] = 1; continue; }
    var v = safeParse_(rows[j][1]); if (!v) continue;
    v.id = nextId_(used);
    st.getRange(j + 1, 1, 1, 4).setValues([['lead:' + v.id, JSON.stringify(v), 'Id repair', Date.now()]]);
    fixed++;
  }
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'Administrator (editor)', 'repair', fixed + ' duplicate lead ids re-keyed']);
  Logger.log(fixed + ' duplicate lead ids re-keyed');
}

/**
 * Second correction (append-only): every Max/Gloria action recorded before the new codes were handed out
 * was made by the administrator's acceptance tests using test logins, not by Max or Gloria.
 * The cfg:sweep row came from the retired in-browser search.
 */
function correctTestAttribution() {
  var sh = sheet_('Activity', ACTIVITY), data = sh.getDataRange().getValues(), now = new Date().toISOString(), cutoff = Date.parse('2026-12-07T05:25:00Z'), test = 0, leg = 0;
  for (var i = 1; i < data.length; i++) {
    var who = String(data[i][1]), det = String(data[i][3]), t = data[i][0] instanceof Date ? data[i][0].getTime() : Date.parse(data[i][0]);
    if (!/^(Max \(max\)|Gloria \(gloria\))/.test(who) || data[i][4] || !(t < cutoff)) continue;
    if (/cfg:sweep/.test(det)) { sh.getRange(i + 1, 5, 1, 3).setValues([['LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED', now, "Marker saved by the retired in-browser search while the session was signed in as Max; Max did not do this."]]); leg++; continue; }
    sh.getRange(i + 1, 5, 1, 3).setValues([['ACCEPTANCE TEST / ADMINISTRATOR TEST SESSION', now, 'Production acceptance test run by the administrator using the ' + (/Max/.test(who) ? 'Max' : 'Gloria') + ' test login before codes were issued; not performed by ' + (/Max/.test(who) ? 'Max' : 'Gloria') + '.']]); test++;
  }
  sh.appendRow([new Date(), 'Administrator (editor)', 'audit-correction', test + ' rows relabelled ACCEPTANCE TEST / ADMINISTRATOR TEST SESSION; ' + leg + ' rows relabelled LEGACY CLIENT-SIDE DISCOVERY / ACTOR UNVERIFIED. Original actor values kept in column B.', '', now, 'No Max or Gloria action had been performed by them when this correction ran']);
  Logger.log(JSON.stringify({ test: test, legacy: leg }));
}

/* ===================== Payment Opportunity Intelligence v1 =====================
 * Rule-based, no AI calls. Uses only what the merchant's own website says (plus category).
 * Every finding is stored as evidence with its URL, date and label. Website statements are
 * CREDIBLE INDICATION (the merchant says so; not independently verified). Anything deduced is INFERENCE.
 */
var OPP_VERSION = 1;
var PSP_LIST_ = [['Skrill','skrill'],['Neteller','neteller'],['Paysafe','paysafe(card)?'],['Trustly','trustly'],['Nuvei','nuvei'],['Stripe','stripe'],['Adyen','adyen'],['Worldpay','worldpay'],['Checkout.com','checkout\\.com'],['PayPal','paypal'],['MoonPay','moonpay'],['Banxa','banxa'],['Coinbase Commerce','coinbase commerce'],['CoinsPaid','coinspaid'],['BitPay','bitpay'],['Praxis','praxis cashier'],['PaymentIQ','paymentiq'],['MuchBetter','muchbetter'],['Jeton','jeton'],['AstroPay','astropay'],['Interac','interac'],['PIX','\\bpix\\b'],['Papara','papara']];
function oppSignals_(text) {
  var t = String(text || '').slice(0, 300000), has = function (rx) { var m = t.match(rx); return m ? m[0].slice(0, 80) : ''; };
  return {
    cryptoAccept: has(/\b(pay|deposit|withdraw|top[- ]?up|fund)\w*\s+(with|in|using|via)\s+(crypto(currenc(y|ies))?|bitcoin|btc|usdt|tether|usdc|ethereum|eth|litecoin)\b|\b(we|now)\s+accept\s+(crypto|bitcoin|usdt|cryptocurrenc)\w*|\bcrypto\s+(casino|deposits?|payments?\s+accepted)|\bbitcoin\s+casino\b/i),
    cryptoNegative: has(/\b(do(es)? not|don't|no longer)\s+(accept|support)\s+(crypto|bitcoin|cryptocurrenc)\w*/i),
    ramp: has(/\b(buy|sell)\s+(crypto|bitcoin|usdt|btc)\b|\bon-?ramp\b|\boff-?ramp\b|\bfiat[- ]to[- ]crypto\b|\bcrypto[- ]to[- ]fiat\b|\bcash\s*out\s+(to|into)\s+(your\s+)?(bank|fiat)\b/i),
    providers: PSP_LIST_.filter(function (p) { return new RegExp('\\b' + p[1], 'i').test(t); }).map(function (p) { return p[0]; }),
    friction: has(/\b(payment|deposit|withdrawal)s?\s+(issues?|problems?|delays?|declined|failures?)\b|\bdelayed\s+withdrawals?\b|\bwithdrawal\s+(times?|limits?)\s+(of|up to)\s+\d+\s*(business\s+)?days\b/i),
    crossBorder: has(/\bmulti[- ]?currenc(y|ies)\b|\bcross[- ]border\b|\b(available|operating|players|clients|customers)\s+in\s+\d{2,3}\+?\s+countries\b|\bworldwide\s+(payments?|customers|clients|players)\b|\blocal\s+payment\s+methods\b/i),
    subscription: has(/\b(subscriptions?|recurring\s+(billing|payments?)|monthly\s+plan|membership\s+fee)\b/i),
    platform: has(/\b(white[- ]?label|turnkey\s+(platform|solution)|b2b\s+(platform|solutions?)|platform\s+provider|aggregator|payment\s+(api|integration)|integrat(e|ion)\s+(with\s+)?(our|the)\s+api|liquidity\s+provider|prime\s+of\s+prime)\b/i),
    expansion: has(/\b(now\s+(live|available|launched)\s+in|launch(ed|es|ing)\s+in|expan(ds|ded|ding|sion)\s+(in)?to)\s+[A-Z][a-z]+/),
    onramp: has(/\b(buy|purchase)\s+(crypto|bitcoin|usdt|btc|eth)\b|\bon-?ramp\b|\bfiat[- ]to[- ]crypto\b/i),
    offramp: has(/\b(sell|cash\s*out|convert)\s+(your\s+)?(crypto|bitcoin|usdt|btc)\s*(to|into|for)?\s*(fiat|cash|bank|eur|usd)?\b|\boff-?ramp\b|\bcrypto[- ]to[- ]fiat\b/i),
    settlement: has(/\bsettle(ment|d|s)?\s+(in|to)\s+(usdt|usdc|crypto|stablecoins?)\b|\bstablecoin\s+(payouts?|settlement)\b|\bcrypto\s+payouts?\b/i),
    b2b: has(/\b(for|serving|trusted\s+by|powering|used\s+by)\s+(\d+\+?\s+)?(operators|brokers|merchants|casinos|sportsbooks|brands|exchanges|fintechs)\b/i),
    network: has(/\b\d{2,5}\+?\s+(operators|brands|casinos|brokers|merchants|clients|partners)\b/i)
  };
}
var OPP_CLASS_ = { A: 'DIRECT CRYPTO PAYMENT OPPORTUNITY', B: 'FIAT-TO-CRYPTO OPPORTUNITY', C: 'PLATFORM INTEGRATION OPPORTUNITY', D: 'PAYMENT INFRASTRUCTURE OPPORTUNITY', E: 'POTENTIAL — NEEDS VALIDATION', F: 'NO DEMONSTRATED FIT' };
function opportunity_(r) {
  var w = r.site || {}, o = w.opp, today = new Date().toISOString().slice(0, 10), u = r.domain ? 'https://' + r.domain + '/' : '';
  var ev = [], reasons = [], conflicts = [];
  var add = function (claim, label) { ev.push({ field: 'opportunity', claim: claim, label: label, url: u, date: r.lastChecked || r.lastResearched || today, source: 'opportunity' }); };
  if (!r.category) classify_(r);
  var relevant = /operator|forex|game developer|esports|software vendor/i.test(r.category || '');
  var cls;
  if (!o) {
    cls = relevant ? 'E' : 'F';
    reasons.push(r.researchStatus && !/evidence/.test(r.researchStatus) ? 'Website could not be researched (' + r.researchStatus + ')' : 'Website not yet researched for payment signals');
    reasons.push(relevant ? 'Category "' + r.category + '" is relevant, but no payment use case is established' : 'Category "' + (r.category || 'Unclassified') + '" is not a priority merchant type');
  } else {
    if (o.cryptoAccept) add('Website says: "' + o.cryptoAccept + '"', 'CREDIBLE INDICATION');
    if (o.cryptoNegative) { add('Website says: "' + o.cryptoNegative + '"', 'CONFLICTING INFORMATION'); conflicts.push('Website both mentions crypto and says it is not accepted'); }
    if (o.ramp) add('Website mentions buying/selling or cashing out crypto: "' + o.ramp + '"', 'CREDIBLE INDICATION');
    if (o.providers && o.providers.length) add('Payment providers named on website: ' + o.providers.join(', ') + ' (a dependency, not evidence of dissatisfaction)', 'CREDIBLE INDICATION');
    if (o.settlement) add('Crypto/stablecoin settlement signal: "' + o.settlement + '"', 'CREDIBLE INDICATION');
    if (o.onramp && o.offramp) add('Both buying and cashing out crypto are mentioned', 'CREDIBLE INDICATION');
    if (o.friction) add('Website mentions payment friction: "' + o.friction + '"', 'CREDIBLE INDICATION');
    if (o.crossBorder) add('Cross-border / multi-currency signal: "' + o.crossBorder + '"', 'CREDIBLE INDICATION');
    if (o.subscription) add('Recurring payments signal: "' + o.subscription + '"', 'CREDIBLE INDICATION');
    if (o.platform) add('Platform / integration signal: "' + o.platform + '"', 'CREDIBLE INDICATION');
    if (o.expansion) add('Expansion signal: "' + o.expansion + '"', 'CREDIBLE INDICATION');
    var cryptoNames = (w.crypto || []).filter(function (c) { return c !== 'Crypto'; });
    var infra = [o.providers && o.providers.length >= 2, !!o.friction, !!o.crossBorder, !!o.subscription, !!o.settlement].filter(Boolean).length;
    var pp = w.platformProbe || {}, platEv = [];
    if (pp.docs) platEv.push('API/developer documentation found at ' + pp.docs);
    if (o.b2b) platEv.push('Website describes serving businesses: "' + o.b2b + '"');
    if (o.network) platEv.push('Website states a merchant/operator network: "' + o.network + '"');
    if (pp.partners) platEv.push('Partner/integration page found at ' + pp.partners);
    var platformish = !!(o.platform || /software|platform|general it/i.test(r.category || ''));
    // Formal partner model needs evidence of serving MULTIPLE merchants. API docs prove technical capability only.
    var isPlatform = platformish && !!(o.b2b || o.network);
    var isCandidate = !isPlatform && platformish && !!pp.docs;
    r.entityType = isPlatform ? 'platform' : 'merchant';
    r.integration = isPlatform ? 'FORMAL PLATFORM PARTNER' : (isCandidate ? 'PLATFORM INTEGRATION CANDIDATE' : 'DIRECT MERCHANT INTEGRATION');
    r.integrationNote = 'Kaskade\'s API is public: integration is technically possible without approval. This shows feasibility, not commercial interest.';
    r.platform = isPlatform ? { evidence: platEv, docs: pp.docs || '', partners: pp.partners || '', network: o.network || '', at: today } : (o.platform ? { candidateOnly: true, note: 'Platform words on the website but no evidence of a product serving third-party merchants', at: today } : undefined);
    platEv.forEach(function (x) { add(x, 'CREDIBLE INDICATION'); });
    if (o.cryptoAccept && !o.cryptoNegative) { cls = 'A'; reasons.push('The merchant\'s website states it accepts or takes deposits in crypto'); }
    else if (o.ramp) { cls = 'B'; reasons.push('The website mentions buying, selling or cashing out crypto (fiat ↔ crypto need)'); }
    else if (isPlatform) { cls = 'C'; reasons.push('Platform serving third-party merchants: ' + platEv.join('; ')); }
    else if (infra >= 2) { cls = 'D'; reasons.push('Two or more payment-infrastructure signals: ' + [o.providers && o.providers.length >= 2 ? 'several payment providers' : '', o.friction ? 'payment friction' : '', o.crossBorder ? 'cross-border/multi-currency' : '', o.subscription ? 'recurring payments' : ''].filter(String).join(', ')); }
    else if (relevant || cryptoNames.length) { cls = 'E'; reasons.push(cryptoNames.length ? 'Crypto is mentioned (' + cryptoNames.join(', ') + ') but acceptance is not stated' : 'Relevant category "' + r.category + '", but the website shows no specific payment use case'); if (cryptoNames.length) add('Crypto terms appear on the website without an acceptance statement', 'INFERENCE'); }
    else { cls = 'F'; reasons.push('Website researched: no crypto, ramp, platform or payment-infrastructure evidence, and the category is not a priority'); }
    if (cls !== 'A' && cryptoNames.length && /operator|forex/i.test(r.category || '')) add('Gaming/Forex operator mentioning crypto may need on/off-ramp: unconfirmed', 'INFERENCE');
  }
  var sub = '';
  if (cls === 'E') {
    if (!r.domain || /blocked|unreachable/.test(r.researchStatus || '') || (r.recovery && r.recovery.status === 'review')) sub = 'E3';
    else if (o) sub = 'E2'; else sub = 'E1';
  }
  r.evidence = (r.evidence || []).filter(function (e) { return e.source !== 'opportunity'; }).concat(ev);
  r.opp = { sub: sub, subLabel: ({ E1: 'RESEARCH PENDING', E2: 'INSUFFICIENT EVIDENCE', E3: 'MANUAL INVESTIGATION' })[sub] || '', cls: cls, label: OPP_CLASS_[cls], reasons: reasons, conflicts: conflicts, version: OPP_VERSION, at: new Date().toISOString(), basis: o ? 'website ' + (r.lastChecked || r.lastResearched || '') : 'category only' };
  return r;
}
/** Run from the editor: classifies every lead from already-stored data. No web requests. */
function classifyOpportunities() {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), n = 0, counts = {};
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!v) continue;
    opportunity_(v); counts[v.opp.cls] = (counts[v.opp.cls] || 0) + 1;
    st.getRange(i + 1, 2).setValue(JSON.stringify(v)); n++;
  }
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'SYSTEM / AUTOMATED PROCESS', 'opportunity', n + ' leads classified ' + JSON.stringify(counts)]);
  Logger.log(JSON.stringify(counts));
  return counts;
}

var PARTNER_STAGES = ['Discovered', 'Technical Research', 'Max Approval', 'Partner Discussion', 'Technical Assessment', 'Agreement', 'Connected Merchants', 'Rejected'];
var PARTNER_MAX_ = { 'Partner Discussion': 1, 'Technical Assessment': 1, 'Agreement': 1, 'Connected Merchants': 1 };
/** Looks for real platform evidence: developer docs or partner/integration pages. At most 4 paths, fetched together once. */
function platformProbe_(domain) {
  var paths = ['/docs', '/developers', '/api', '/partners'], out = {};
  var res = fetchAllSafe_(paths.map(function (p) { return 'https://' + domain + p; }));
  res.forEach(function (r, i) {
    if (!r || r.error || r.getResponseCode() !== 200) return;
    var txt = r.getContentText().slice(0, 200000);
    if (i < 3 && !out.docs && /\b(endpoint|api reference|authentication|webhook|sdk|rest api|integration guide)\b/i.test(txt)) out.docs = 'https://' + domain + paths[i];
    if (i === 3 && /\b(partner|reseller|affiliate|integration)\b/i.test(txt)) out.partners = 'https://' + domain + paths[i];
  });
  return out;
}

/* ---- Official website recovery (no guessing assigned without proof) ----
 * Candidates are built only from the company's registered name. A candidate is ASSIGNED only when the page shows the
 * company's registered number from Companies House (UK companies must show it on their website). If only the name
 * matches, it goes to manual review and is NOT assigned. Every candidate keeps its URL, date, confidence and reason.
 */
function recoverWebsites_(trigger, n, onlyId) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), todo = [], today = new Date().toISOString().slice(0, 10), t0 = Date.now();
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]);
    if (!v || v.domain || v.file !== 'Live search' || (v.recovery && v.recovery.at)) continue;
    if (onlyId && String(v.id) !== String(onlyId)) continue;
    todo.push({ row: i + 1, v: v, pri: researchPri_(v) });
  }
  todo.sort(function (a, b) { return a.pri - b.pri; });
  var stats = { assigned: 0, review: 0, none: 0 }, done = 0;
  for (var k = 0; k < todo.length && done < n && Date.now() - t0 < rcfg_('RESEARCH_BUDGET_S', 150) * 1000; k++) {
    var r = todo[k].v, base = String(r.name || '').toLowerCase().replace(/&/g, ' and ').replace(/\b(limited|ltd|plc|llp|llc|inc|group|holdings?|the)\b\.?/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').trim();
    var words = base.split(/\s+/).filter(String);
    if (!words.length) { r.recovery = { status: 'none', at: today, note: 'Name too short to search' }; continue; }
    var slugs = [words.join(''), words.join('-')].filter(function (x, j, a) { return x.length >= 4 && a.indexOf(x) === j; });
    var tlds = /registry/.test(r.countrySource || '') || /united kingdom/i.test(r.country || '') ? ['.co.uk', '.com', '.uk'] : ['.com', '.net', '.io'];
    var cands = []; slugs.forEach(function (sl) { tlds.forEach(function (t) { cands.push(sl + t); }); });
    cands = cands.slice(0, 6);
    var res = fetchAllSafe_(cands.map(function (d) { return 'https://' + d + '/'; }));
    var num = ((r.evidence || []).map(function (e) { return e.claim; }).join(' ').match(/Active UK company (\w+)/) || [])[1] || '';
    var found = [];
    res.forEach(function (resp, j) {
      if (!resp || resp.error || resp.getResponseCode() >= 400) return;
      var html = resp.getContentText().slice(0, 400000), text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
      var title = ((html.match(/<title[^>]*>([^<]{0,140})/i) || [])[1] || '').trim();
      var nameHit = new RegExp('\\b' + words.slice(0, 3).join('\\s*') + '\\b', 'i').test(text);
      var numHit = num && new RegExp('\\b0*' + num.replace(/^0+/, '') + '\\b').test(text);
      if (numHit) found.push({ domain: cands[j], confidence: 'High', why: 'Page shows Companies House number ' + num + ' and the company name', url: 'https://' + cands[j] + '/', date: today, title: title });
      else if (nameHit) found.push({ domain: cands[j], confidence: 'Medium', why: 'Page title/text contains the company name "' + words.join(' ') + '" but no registration number was found', url: 'https://' + cands[j] + '/', date: today, title: title });
    });
    r.websiteCandidates = found;
    var hi = found.filter(function (f) { return f.confidence === 'High'; });
    if (hi.length === 1 && domainTaken_(rows, hi[0].domain)) { hi[0].why += ' (already assigned to another lead, sent to review)'; hi = []; }
    if (!num) found.forEach(function (f) { f.reviewPath = 'International: no registry number available, needs evidence review'; });
    if (hi.length === 1) {
      r.domain = hi[0].domain; r.domainSource = { method: 'registry number match', url: hi[0].url, date: today, confidence: 'High' };
      r.evidence = (r.evidence || []).concat([{ field: 'identity', claim: 'Official website ' + hi[0].domain + ': ' + hi[0].why, label: 'VERIFIED FACT', url: hi[0].url, date: today, source: 'recovery' }]);
      r.recovery = { status: 'assigned', at: today }; stats.assigned++;
    } else if (found.length) { r.recovery = { status: 'review', at: today }; stats.review++; }
    else { r.recovery = { status: 'none', at: today, note: 'No candidate website matched the company name' }; stats.none++; }
    opportunity_(r);
    rows[todo[k].row - 1][1] = JSON.stringify(r);
    st.getRange(todo[k].row, 1, 1, 4).setValues([['lead:' + r.id, JSON.stringify(r), trigger, Date.now()]]);
    done++;
  }
  if (!onlyId) sheet_('Runs', RUNS).appendRow([new Date().toISOString(), trigger, 'Website recovery', '', 'OK', done, stats.assigned, 0, 0, 'assigned ' + stats.assigned + ', needs review ' + stats.review + ', none found ' + stats.none, Math.round((Date.now() - t0) / 1000)]);
  return { ok: true, checked: done, stats: stats, remaining: Math.max(0, todo.length - done) };
}
/** Before a big change: copies the Store tab to a dated backup tab in the same private sheet. */
function backupStore() {
  var b = book_(), name = 'Store backup ' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  b.getSheetByName('Store').copyTo(b).setName(name);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), 'Administrator (editor)', 'backup', 'Store copied to "' + name + '"']);
  Logger.log('Backup tab: ' + name);
}

/* ---- Website review decisions: enforced here, not only in the page ---- */
var WEB_FIELDS_ = ['domain', 'domainSource', 'recovery', 'websiteCandidates', 'domainHistory'];
function websiteGuard_(prev, next, who) {
  if (!prev || !next || who.role === 'admin') return '';
  for (var i = 0; i < WEB_FIELDS_.length; i++) {
    var f = WEB_FIELDS_[i];
    if (JSON.stringify(prev[f] === undefined ? null : prev[f]) !== JSON.stringify(next[f] === undefined ? null : next[f]))
      return 'website fields can only be changed through the website review action by Max or an administrator';
  }
  return '';
}
function websiteDecision_(body, who, uname) {
  if (who.role !== 'admin' && who.role !== 'max') return { ok: false, error: 'Only Max or an administrator can confirm or reject a website.' };
  var decision = body.decision, reason = String(body.reason || '').slice(0, 300);
  if (decision !== 'confirm' && decision !== 'reject') return { ok: false, error: 'decision must be confirm or reject' };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), row = 0, r = null, k = 'lead:' + body.id;
    for (var i = 1; i < rows.length; i++) if (rows[i][0] === k) { row = i + 1; r = safeParse_(rows[i][1]); break; }
    if (!r) return { ok: false, error: 'Lead not found' };
    var c = (r.websiteCandidates || [])[Number(body.idx)] || null, prevDomain = r.domain || '', today = new Date().toISOString();
    if (decision === 'confirm') {
      if (!c) return { ok: false, error: 'Candidate not found' };
      for (var j = 1; j < rows.length; j++) {
        if (j + 1 === row || !/^lead:/.test(rows[j][0])) continue;
        var o = safeParse_(rows[j][1]);
        if (o && o.domain && o.domain.toLowerCase() === c.domain.toLowerCase()) return { ok: false, error: c.domain + ' is already the website of ' + (o.name || rows[j][0]) + '. Not assigned twice.' };
      }
      r.domainHistory = (r.domainHistory || []).concat([{ previous: prevDomain, next: c.domain, by: uname, role: who.role, at: today, reason: reason }]);
      r.domain = c.domain;
      r.domainSource = { method: 'human confirmation', url: c.url, evidence: c.why, confidence: 'Confirmed', by: uname, date: today.slice(0, 10) };
      r.recovery = { status: 'confirmed', at: today, by: uname, reason: reason };
      delete r.site; delete r.lastChecked;
    } else {
      r.recovery = { status: 'rejected', at: today, by: uname, reason: reason || 'No candidate is the official website' };
    }
    st.getRange(row, 1, 1, 4).setValues([[k, JSON.stringify(r), uname, Date.now()]]);
    sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', 'website ' + decision,
      k + ' · ' + (r.name || '') + ' · previous: ' + (prevDomain || 'none') + ' · proposed: ' + (c ? c.domain : 'n/a') + ' · reason: ' + (reason || '-')]);
    return { ok: true, lead: r };
  } finally { lock.releaseLock(); }
}

function domainTaken_(rows, d) {
  for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var o = safeParse_(rows[i][1]); if (o && o.domain && o.domain.toLowerCase() === d.toLowerCase()) return true; }
  return false;
}

/** Turns unattended website recovery on, only after a controlled batch was checked. */
function enableUnattendedRecovery() { PropertiesService.getScriptProperties().setProperty('RECOVERY_UNATTENDED', 'on'); Logger.log('Unattended recovery: on'); }
function disableUnattendedRecovery() { PropertiesService.getScriptProperties().deleteProperty('RECOVERY_UNATTENDED'); Logger.log('Unattended recovery: off'); }

/* ---- Historical-contact suppression (do-not-contact) ----
 * Every record imported from Max's files is SUPPRESSED until reviewed. New prospects that match one are suppressed too;
 * uncertain matches are suppressed as NEEDS REVIEW. Only the release action (Max or admin, reason required) lifts it.
 */
var SUP_STATUSES = ['EXISTING CUSTOMER', 'ACTIVE DISCUSSION', 'REJECTED', 'LOST OPPORTUNITY', 'DO NOT CONTACT', 'STATUS UNKNOWN'];
var OUTREACH_STAGES_ = { 'Outreach Approved': 1, 'Contacted': 1, 'Interested': 1, 'Sales Qualified': 1 };
var SUP_LIST_ = { historical: 1, customer: 1, active: 1, lost: 1, dnc: 1 };
function supNorm_(t) { return String(t || '').toLowerCase().replace(/&/g, ' and ').replace(/\b(limited|ltd|plc|llp|llc|inc|corp|corporation|gmbh|s\.?a|b\.?v|group|holdings?|the)\b\.?/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(); }
function supDom_(d) { return String(d || '').toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split(/[\/?#]/)[0]; }
function supPhone_(p) { var d = String(p || '').replace(/\D/g, ''); return d.length >= 7 ? d.slice(-9) : ''; }
function supEmails_(r) { var t = [r.email, r.contactEmail, (r.original ? JSON.stringify(r.original) : '')].join(' '); return (t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).map(function (e) { return e.toLowerCase(); }); }
function supPhones_(r) { var t = [r.phone, r.contactPhone, (r.original ? JSON.stringify(r.original) : '')].join(' '); return (t.match(/\+?\d[\d\s().-]{6,}\d/g) || []).map(supPhone_).filter(String); }
function isSupSource_(v) { return !!(v && (v.historical || SUP_LIST_[v.listType])); }
/** Status from the file only when the file says it clearly. Otherwise STATUS UNKNOWN: never guessed. */
function supStatus_(v) {
  var m = { customer: 'EXISTING CUSTOMER', active: 'ACTIVE DISCUSSION', lost: 'LOST OPPORTUNITY', dnc: 'DO NOT CONTACT' };
  if (m[v.listType]) return m[v.listType];
  var st = String(v.importStatus || '').toLowerCase();
  if (/do not contact|dnc|unsubscribe/.test(st)) return 'DO NOT CONTACT';
  if (/reject|declin|not interested/.test(st)) return 'REJECTED';
  if (/customer|client|onboarded|live|active merchant/.test(st)) return 'EXISTING CUSTOMER';
  if (/discussion|negotiat|in talks|ongoing|pipeline/.test(st)) return 'ACTIVE DISCUSSION';
  if (/lost|closed lost|churn/.test(st)) return 'LOST OPPORTUNITY';
  return 'STATUS UNKNOWN';
}
function supIndexV1_(rows) {
  var ix = { email: {}, phone: {}, domain: {}, name: {}, person: {}, list: [] };
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!isSupSource_(v)) continue;
    var ref = { id: v.id, name: v.name, status: (v.suppression && v.suppression.status) || supStatus_(v) };
    supEmails_(v).forEach(function (e) { ix.email[e] = ref; var dm = e.split('@')[1]; if (!/^(gmail|yahoo|outlook|hotmail|icloud|proton|aol|live)\./.test(dm)) ix.domain[dm] = ix.domain[dm] || ref; });
    supPhones_(v).forEach(function (p) { ix.phone[p] = ref; });
    if (v.domain) ix.domain[supDom_(v.domain)] = ref;
    var n = supNorm_(v.name); if (n) ix.name[n] = ref;
    if (v.contact) ix.person[supNorm_(v.contact)] = ref;
    ix.list.push({ n: n, ref: ref });
  }
  return ix;
}
var GENERIC_ = /\b(gaming|games?|casino|casinos|bet|bets|betting|sports?|group|global|international|intl|solutions?|technolog(y|ies)|tech|media|digital|payments?|pay|holdings?|services?|trading|capital|markets?|fx|forex|systems?|software|labs?|entertainment|interactive|online|ventures?|partners?|company|co|enterprises?|network|limited|synthetic|africa|europe|asia|uk|usa|eu)\b/g;
function coreName_(n, freq) { var t = String(n || '').replace(GENERIC_, ' ').replace(/\s+/g, ' ').trim(); if (freq) t = t.split(' ').filter(function (w) { return !freq[w]; }).join(' '); return t; }
/** Words used by many names in the index (e.g. a common brand suffix in Max's files) are treated as generic, so they cannot create matches on their own. */
function freqWords_(list) { var c = {}, out = {}, n = list.length; list.forEach(function (x) { var seen = {}; String(x.n || '').split(' ').forEach(function (w) { if (w && !seen[w]) { seen[w] = 1; c[w] = (c[w] || 0) + 1; } }); }); var lim = Math.max(5, Math.ceil(n * 0.02)); for (var w in c) if (c[w] >= lim) out[w] = 1; return out; }
function dice_(a, b) { var bg = function (t) { t = t.replace(/ /g, ''); var m = {}, n = 0; for (var i = 0; i < t.length - 1; i++) { var k = t.slice(i, i + 2); m[k] = (m[k] || 0) + 1; n++; } return [m, Math.max(1, n)]; };
  var A = bg(a), B = bg(b), o = 0; for (var k in A[0]) o += Math.min(A[0][k], B[0][k] || 0); return 2 * o / (A[1] + B[1]); }
/** Returns the suppression to apply to a record, or null when it does not match any historical contact. */
function suppressionForV1_(v, ix) {
  var today = new Date().toISOString().slice(0, 10);
  if (isSupSource_(v)) return { suppressed: true, status: supStatus_(v), reason: 'Imported from Max\'s historical contacts: suppressed until reviewed', source: (v.sources && v.sources[0] && v.sources[0].name) || v.source || 'Historical import', date: today, reviewer: '', history: [] };
  var hit = null, how = '';
  supEmails_(v).some(function (e) { if (ix.email[e]) { hit = ix.email[e]; how = 'same email ' + e; } return hit; });
  if (!hit) supPhones_(v).some(function (p) { if (ix.phone[p]) { hit = ix.phone[p]; how = 'same phone number'; } return hit; });
  if (!hit && v.domain && ix.domain[supDom_(v.domain)]) { hit = ix.domain[supDom_(v.domain)]; how = 'same domain ' + supDom_(v.domain); }
  if (!hit) supEmails_(v).some(function (e) { var d = e.split('@')[1]; if (ix.domain[d]) { hit = ix.domain[d]; how = 'email domain ' + d + ' matches a historical company'; } return hit; });
  var n = supNorm_(v.name);
  if (!hit && n && ix.name[n]) { hit = ix.name[n]; how = 'same company name'; }
  if (hit) return { suppressed: true, status: hit.status, reason: 'Matches historical contact "' + hit.name + '" (' + how + ')', matchedTo: hit.id, match: 'exact', source: 'Historical contact screening', date: today, reviewer: '', history: [] };
  var best = null;
  if (n) ix.list.forEach(function (x) { if (!x.n) return; var sc = dice_(n, x.n), f1 = n.split(' ')[0], f2 = x.n.split(' ')[0]; if (f1.length > 3 && f1 === f2) sc = Math.max(sc, 0.7); if (sc >= 0.6 && (!best || sc > best.sc)) best = { sc: sc, ref: x.ref }; });
  if (!best && v.contact && ix.person[supNorm_(v.contact)]) best = { sc: 0.6, ref: ix.person[supNorm_(v.contact)], person: true };
  if (best) return { suppressed: true, status: 'STATUS UNKNOWN', review: true, reason: 'Possible match with historical contact "' + best.ref.name + '" (' + (best.person ? 'same contact person' : Math.round(best.sc * 100) + '% name similarity') + '): needs manual review before any contact', matchedTo: best.ref.id, match: 'uncertain', source: 'Historical contact screening', date: today, reviewer: '', history: [] };
  return null;
}
/** Re-screens every non-historical record against the historical contacts. Never removes an existing suppression. */
function screenAll_(uname) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), ix = supIndex_(rows), n = 0, hist = 0, synth = 0, now = Date.now();
  var put = function (i, v) { st.getRange(i + 1, 2, 1, 3).setValues([[JSON.stringify(v), 'Screening', now]]); n++; };
  for (var i = 1; i < rows.length; i++) {
    if (!/^(lead|contact):/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!v) continue;
    if (isSupSource_(v)) { if (isSynthOnly_(v)) synth++; else hist++; if (!v.suppression) { v.suppression = suppressionFor_(v, ix); put(i, v); } continue; }
    if (v.suppression) continue;                                   // never removes or overrides an existing suppression or a human release
    var sp = suppressionFor_(v, ix);
    if (sp) { v.suppression = sp; put(i, v); }
  }
  var cfg = storeGet_('cfg:screening') || {};
  cfg.imported = hist > 0; cfg.historicalRecords = hist; cfg.syntheticRecords = synth; cfg.screenedAt = new Date().toISOString(); cfg.by = uname; if (!hist) cfg.complete = false;
  setStore_('cfg:screening', cfg, uname);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), uname, 'screen', 'historical records: ' + hist + (synth ? ' (+' + synth + ' synthetic test records)' : '') + ' · newly suppressed: ' + n]);
  return { ok: true, historical: hist + synth, real: hist, synthetic: synth, newlySuppressed: n, cfg: cfg };
}
function setStore_(k, v, who) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) if (rows[i][0] === k) { st.getRange(i + 1, 1, 1, 4).setValues([[k, JSON.stringify(v), who, Date.now()]]); return; }
  st.appendRow([k, JSON.stringify(v), who, Date.now()]);
}
function suppressionDecision_(body, who, uname, suppress) {
  if (who.role !== 'admin' && who.role !== 'max') return { ok: false, error: 'Only Max or an administrator can ' + (suppress ? 'change' : 'release') + ' a suppressed contact.' };
  var reason = String(body.reason || '').trim().slice(0, 300);
  if (reason.length < 5) return { ok: false, error: 'A reason is required.' };
  if (suppress && SUP_STATUSES.indexOf(body.status) < 0) return { ok: false, error: 'Unknown status' };
  var lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), k = 'lead:' + body.id, row = 0, r = null;
    for (var i = 1; i < rows.length; i++) if (rows[i][0] === k) { row = i + 1; r = safeParse_(rows[i][1]); break; }
    if (!r) return { ok: false, error: 'Lead not found' };
    var prev = r.suppression || { suppressed: false, history: [] }, now = new Date().toISOString();
    if (!suppress && !prev.suppressed) return { ok: false, error: 'This record is not suppressed.' };
    var h = (prev.history || []).concat([{ action: suppress ? 'suppress' : 'release', previousStatus: prev.status || '', status: suppress ? body.status : prev.status, by: uname, role: who.role, at: now, reason: reason }]);
    var ns = {}; for (var f in prev) ns[f] = prev[f];                         // keep every match detail (level, confidence, reasons, matchedKey)
    ns.suppressed = !!suppress; ns.status = suppress ? body.status : prev.status; ns.reason = suppress ? reason : prev.reason; ns.source = prev.source || 'Manual'; ns.date = prev.date || now.slice(0, 10);
    ns.reviewer = uname; ns.reviewedAt = now; ns.releaseReason = suppress ? '' : reason; ns.review = false; ns.history = h;
    r.suppression = ns;
    st.getRange(row, 1, 1, 4).setValues([[k, JSON.stringify(r), uname, Date.now()]]);
    sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', suppress ? 'suppress' : 'release suppression', k + ' · ' + (r.name || '') + ' · status: ' + (r.suppression.status || '') + ' · reason: ' + reason]);
    return { ok: true, lead: r };
  } finally { lock.releaseLock(); }
}

/* =====================================================================================
 * V3 Phase 1 — suppression matching v2, contacts, server-side imports
 * ===================================================================================== */
var FREE_MAIL_ = /^(gmail|googlemail|yahoo|ymail|outlook|hotmail|live|msn|icloud|me|mac|aol|proton|protonmail|pm|gmx|mail|yandex|zoho|qq|163|126|sina|naver|hey|fastmail|tutanota|web|t-online|orange|free|laposte|libero|seznam|wp|o2|btinternet|sky|comcast|verizon|att)\.[a-z.]+$/;
var SHARED_HOST_ = /(^|\.)(wixsite\.com|wordpress\.com|blogspot\.[a-z.]+|shopify\.com|myshopify\.com|github\.io|herokuapp\.com|netlify\.app|vercel\.app|linktr\.ee|facebook\.com|linkedin\.com|instagram\.com|t\.me|telegram\.me|carrd\.co|squarespace\.com|webflow\.io|google\.com|sites\.google\.com|notion\.site|medium\.com|substack\.com)$/;
var SLD2_ = /\.(co|com|org|net|gov|ac|ltd|plc|me)\.(uk|au|za|nz|br|mt|cy|jp|in|sg|hk|my|ph|tr|mx|ar|ng|ke|il|kr|tw|id|th|vn)$/;
/** Website → registrable domain ("https://www.shop.betco.co.uk/x" → "betco.co.uk"). Shared hosts keep their full host and are flagged. */
function normDomain_(d) {
  var h = String(d || '').toLowerCase().trim().replace(/^[a-z]+:\/\//, '').replace(/^www\d?\./, '').split(/[\/?#:\s]/)[0].replace(/\.$/, '');
  if (!h || h.indexOf('.') < 0) return { d: '', shared: false };
  if (SHARED_HOST_.test(h)) return { d: h, shared: true };
  var parts = h.split('.'), n = SLD2_.test(h) ? 3 : 2;
  return { d: parts.slice(-n).join('.'), shared: false };
}
function normEmail_(e) { e = String(e || '').toLowerCase().trim(); return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(e) ? e : ''; }
function emailDomain_(e) { var d = (e.split('@')[1] || ''); return { d: normDomain_(d).d, free: FREE_MAIL_.test(d) || FREE_MAIL_.test(normDomain_(d).d), shared: normDomain_(d).shared }; }
/** Phone → digits with international prefix removed; key is the last 9 digits (enough to be specific, robust to +44 / 0 prefixes). */
function normPhone_(p) { var d = String(p || '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, ''); d = d.replace(/\D/g, ''); return d.length >= 8 ? d.slice(-9) : ''; }
function normPerson_(n) { return String(n || '').toLowerCase().replace(/\b(mr|mrs|ms|dr|miss|sir)\.?\b/g, ' ').replace(/[^a-zÀ-ɏ ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
function recEmails_(r) { var out = [], t = [r.email, r.contactEmail].concat((r.contacts || []).map(function (c) { return c.email; })).join(' ') + ' ' + (r.original ? JSON.stringify(r.original) : '');
  (t.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).forEach(function (e) { e = normEmail_(e); if (e && out.indexOf(e) < 0) out.push(e); }); return out; }
function recPhones_(r) { var out = [], t = [r.phone, r.contactPhone].concat((r.contacts || []).map(function (c) { return c.phone; })).join(' ') + ' ' + (r.original ? JSON.stringify(r.original) : '');
  (t.match(/\+?\d[\d\s().-]{6,}\d/g) || []).forEach(function (p) { p = normPhone_(p); if (p && out.indexOf(p) < 0) out.push(p); }); return out; }

/** Index of every suppression source: historical companies (company keys) and historical contacts (person keys). */
function supIndex_(rows) {
  var ix = { email: {}, phone: {}, domain: {}, mailDomain: {}, name: {}, person: {}, list: [] };
  var add = function (m, k, ref) { if (k && !m[k]) m[k] = ref; };
  for (var i = 1; i < rows.length; i++) {
    var key = rows[i][0]; if (!/^(lead|contact):/.test(key)) continue;
    var v = safeParse_(rows[i][1]); if (!isSupSource_(v)) continue;
    var isContact = /^contact:/.test(key);
    var ref = { key: key, id: v.id, name: isContact ? (v.companyName || v.name) : v.name, person: isContact ? v.name : (v.contact || ''), status: (v.suppression && v.suppression.status) || supStatus_(v), country: v.country || '' };
    recEmails_(v).forEach(function (e) { add(ix.email, e, ref); var ed = emailDomain_(e); if (!ed.free && !ed.shared) add(ix.mailDomain, ed.d, ref); });
    recPhones_(v).forEach(function (p) { add(ix.phone, p, ref); });
    if (!isContact) { var nd = normDomain_(v.domain); if (nd.d && !nd.shared) add(ix.domain, nd.d, ref); var nn = supNorm_(v.name); if (nn) { add(ix.name, nn, ref); ix.list.push({ n: nn, ref: ref }); } }
    var pn = normPerson_(isContact ? v.name : v.contact); if (pn && pn.indexOf(' ') > 0) add(ix.person, pn, ref);
  }
  return ix;
}
/**
 * All matches between a record and the historical index, each with level, confidence and a specific reason.
 * exact (≥95): same email · same phone · same website domain
 * probable (75–90): corporate email domain = historical website/email domain · identical company name
 * uncertain (40–70): similar name · one name inside the other (parent/subsidiary) · same person at another company · identical name in another country
 */
function matchAll_(v, ix) {
  var m = [], push = function (level, conf, scope, why, ref) { m.push({ level: level, confidence: conf, scope: scope, reason: why, ref: ref }); };
  recEmails_(v).forEach(function (e) {
    if (ix.email[e]) push('exact', 100, 'contact', 'Same email address ' + e, ix.email[e]);
    var ed = emailDomain_(e);
    if (!ed.free && !ed.shared) { if (ix.domain[ed.d]) push('probable', 85, 'company', 'Email domain ' + ed.d + ' is the website of historical company ' + ix.domain[ed.d].name, ix.domain[ed.d]);
      else if (ix.mailDomain[ed.d] && !ix.email[e]) push('probable', 80, 'company', 'Email domain ' + ed.d + ' is used by a historical contact at ' + ix.mailDomain[ed.d].name, ix.mailDomain[ed.d]); }
  });
  recPhones_(v).forEach(function (p) { if (ix.phone[p]) push('exact', 95, 'contact', 'Same phone number (…' + p.slice(-4) + ')', ix.phone[p]); });
  var nd = normDomain_(v.domain);
  if (nd.d && !nd.shared && ix.domain[nd.d]) push('exact', 95, 'company', 'Same website domain ' + nd.d, ix.domain[nd.d]);
  if (nd.d && !nd.shared && ix.mailDomain[nd.d] && !ix.domain[nd.d]) push('probable', 80, 'company', 'Website ' + nd.d + ' is the email domain of a historical contact at ' + ix.mailDomain[nd.d].name, ix.mailDomain[nd.d]);
  var n = supNorm_(v.name);
  if (n && ix.name[n]) { var r0 = ix.name[n];
    if (v.country && r0.country && cn_(v.country) !== cn_(r0.country)) push('uncertain', 60, 'company', 'Same company name as ' + r0.name + ' but a different country (' + v.country + ' vs ' + r0.country + '): could be a sister company', r0);
    else push('probable', 80, 'company', 'Identical company name ' + r0.name, r0); }
  if (n && !ix.freq) ix.freq = freqWords_(ix.list);
  if (n) ix.list.forEach(function (x) {
    if (!x.n || x.n === n) return;
    var cn1 = coreName_(n, ix.freq), cn2 = coreName_(x.n, ix.freq); if (cn1.length < 4 || cn2.length < 4) return;   // ignore names that are only generic words
    var a = ' ' + n + ' ', b = ' ' + x.n + ' ', ca = ' ' + cn1 + ' ', cb = ' ' + cn2 + ' ';
    if (ca.indexOf(cb) >= 0 || cb.indexOf(ca) >= 0) { push('uncertain', 55, 'company', 'Name contains or is contained in historical company ' + x.ref.name + ' (possible parent or subsidiary)', x.ref); return; }
    var sc = dice_(cn1, cn2); if (sc >= 0.7) push('uncertain', Math.round(sc * 70), 'company', Math.round(sc * 100) + '% similar name to historical company ' + x.ref.name, x.ref);
  });
  var pn = normPerson_(v.contact || (v.companyId ? v.name : ''));
  if (pn && ix.person[pn]) { var rp = ix.person[pn];
    if (!m.some(function (x) { return x.ref.key === rp.key && x.level !== 'uncertain'; })) push('uncertain', 45, 'contact', 'Same person name (' + pn + ') as a historical contact at ' + rp.name + ': may have changed employer', rp); }
  var order = { exact: 0, probable: 1, uncertain: 2 };
  m.sort(function (a, b) { return order[a.level] - order[b.level] || b.confidence - a.confidence; });
  return m;
}
function cn_(c) { return String(c || '').toLowerCase().replace(/[^a-z]/g, '').replace(/^(uk|gb|greatbritain|england)$/, 'unitedkingdom'); }
/** Suppression to apply from the matches (strongest wins). Uncertain stays suppressed but flagged for review; it is never a confirmed duplicate. */
function suppressionFor_(v, ix) {
  var today = new Date().toISOString().slice(0, 10);
  if (isSupSource_(v)) return { suppressed: true, scope: (v.companyKey || v.companyId) ? 'contact' : 'company', level: 'source', confidence: 100, status: supStatus_(v), reason: 'Imported from Max\'s historical contacts: suppressed until reviewed', source: (v.sources && v.sources[0] && v.sources[0].name) || v.source || 'Historical import', date: today, reviewer: '', history: [], match: 'source' };
  if (!ix || !ix.email) return null;                                   // no index given: only the 'imported source' rule applies
  var ms = matchAll_(v, ix); if (!ms.length) return null;
  var top = ms[0];
  var companyHit = ms.filter(function (x) { return x.scope === 'company' && x.level !== 'uncertain'; })[0];
  return { suppressed: true, scope: companyHit ? 'company' : top.scope, level: top.level, confidence: top.confidence, status: top.level === 'uncertain' ? 'STATUS UNKNOWN' : top.ref.status,
    review: top.level !== 'exact', reason: (top.level === 'uncertain' ? 'Possible match, needs manual review: ' : top.level === 'probable' ? 'Probable match, please confirm: ' : 'Matches a historical contact: ') + top.reason,
    reasons: ms.slice(0, 5).map(function (x) { return x.level + ' ' + x.confidence + '%: ' + x.reason; }), matchedTo: top.ref.id, matchedKey: top.ref.key,
    match: top.level === 'exact' ? 'exact' : top.level, source: 'Historical contact screening', date: today, reviewer: '', history: [] };
}

/* ---- Server-side import (staged → validated → committed → screened). Resumable and idempotent. ---- */
var IMPROWS = ['batch', 'row', 'row_hash', 'status', 'mapped_json', 'raw_json', 'result', 'company_key', 'contact_key', 'error', 'updated'];
function canImport_(who) { return who.role === 'admin' || who.role === 'max'; }
function noImport_() { return { ok: false, error: 'Only Max or an administrator can import historical contacts.' }; }
function hex_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8).map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function detId_(t) { return parseInt(hex_(t).slice(0, 12), 16) % 9000000000000 + 1000000000000; }
function storeGet_(k) { var rows = sheet_('Store', STORE).getDataRange().getValues(); for (var i = 1; i < rows.length; i++) if (rows[i][0] === k) return safeParse_(rows[i][1]); return null; }
function storeSet_(k, v, who) { setStore_(k, v, who); }
function rowHash_(m) { var k = ['company_name', 'website', 'email', 'phone', 'contact_name', 'country'].map(function (f) { var x = String(m[f] || '').toLowerCase().trim(); if (f === 'website') x = normDomain_(x).d; if (f === 'phone') x = normPhone_(x); if (f === 'company_name') x = supNorm_(x); if (f === 'contact_name') x = normPerson_(x); return x; }).join('|'); return hex_(k).slice(0, 24); }
function validateRow_(m) {
  var errs = [], warns = [];
  if (!String(m.company_name || '').trim() && !String(m.website || '').trim() && !normEmail_(m.email)) errs.push('Needs a company name, website or email');
  if (m.email && !normEmail_(m.email)) warns.push('Email "' + String(m.email).slice(0, 60) + '" is not a valid address');
  if (m.website && !normDomain_(m.website).d) warns.push('Website "' + String(m.website).slice(0, 60) + '" is not a domain');
  if (m.phone && !normPhone_(m.phone)) warns.push('Phone "' + String(m.phone).slice(0, 30) + '" has too few digits');
  return { errors: errs, warnings: warns };
}
function importStage_(body, uname) {
  var bid = String(body.bid || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40); if (!bid) return { ok: false, error: 'bid required' };
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    var meta = storeGet_('imp:' + bid);
    if (!meta) {
      if (body.fileHash && !body.allowRepeat) {
        var rows0 = sheet_('Store', STORE).getDataRange().getValues();
        for (var i = 1; i < rows0.length; i++) if (/^imp:/.test(rows0[i][0])) { var o = safeParse_(rows0[i][1]); if (o && o.fileHash === body.fileHash && o.status !== 'cancelled') return { ok: false, duplicateFile: true, error: 'This exact file was already imported as batch ' + o.id + ' on ' + String(o.at).slice(0, 10) + '. Tick "import again" to re-check its rows; rows already imported are skipped.' }; }
      }
      meta = { id: bid, file: String(body.file || '').slice(0, 200), fileHash: body.fileHash || '', type: body.type || 'historical', source: String(body.source || '').slice(0, 120), synthetic: !!body.synthetic, by: uname, at: new Date().toISOString(), status: 'staging', staged: 0, invalid: 0 };
    }
    if (meta.status !== 'staging') return { ok: false, error: 'Batch ' + bid + ' is already ' + meta.status + '; start a new batch.' };
    var sh = sheet_('Import rows', IMPROWS), have = {}, data = sh.getDataRange().getValues();
    for (var j = 1; j < data.length; j++) if (data[j][0] === bid) have[data[j][1]] = 1;
    var add = [], now = new Date().toISOString();
    (body.rows || []).slice(0, 500).forEach(function (r) {
      var n = Number(r.n); if (!n || have[n]) return;                        // retry-safe: the same row number is never staged twice
      var m = r.mapped || {}, val = validateRow_(m);
      add.push([bid, n, rowHash_(m), val.errors.length ? 'invalid' : 'staged', JSON.stringify(m).slice(0, 45000), JSON.stringify(r.raw || {}).slice(0, 45000), val.warnings.join('; '), '', '', val.errors.join('; '), now]);
      have[n] = 1; meta.staged++; if (val.errors.length) meta.invalid++;
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, IMPROWS.length).setValues(add);
    storeSet_('imp:' + bid, meta, uname);
    return { ok: true, staged: meta.staged, invalid: meta.invalid, added: add.length, meta: meta };
  } finally { lock.releaseLock(); }
}
function importRows_(bid) { var sh = sheet_('Import rows', IMPROWS), d = sh.getDataRange().getValues(), out = []; for (var i = 1; i < d.length; i++) if (d[i][0] === bid) out.push({ sheetRow: i + 1, n: d[i][1], hash: d[i][2], status: d[i][3], mapped: safeParse_(d[i][4]) || {}, warn: d[i][6], company: d[i][7], contact: d[i][8], error: d[i][9], result: d[i][6] }); return out; }
function committedHashes_(exceptBid) { var sh = sheet_('Import rows', IMPROWS), d = sh.getDataRange().getValues(), h = {}; for (var i = 1; i < d.length; i++) if (d[i][0] !== exceptBid && /^(created|linked|review)/.test(d[i][3])) h[d[i][2]] = d[i][0]; return h; }
function rowRecord_(m, meta, bid, n) {
  var nm = String(m.company_name || '').trim() || normDomain_(m.website).d || (normEmail_(m.email) ? emailDomain_(normEmail_(m.email)).d : '');
  return { name: nm, domain: normDomain_(m.website).d, country: String(m.country || '').trim(), industry: String(m.industry || '').trim(), contact: String(m.contact_name || '').trim(), role: String(m.contact_role || '').trim(), email: normEmail_(m.email), phone: String(m.phone || '').trim(), notes: String(m.notes || '').trim(), importStatus: String(m.status || '').trim(), listType: meta.type, historical: meta.type === 'historical', batch: bid, row: n };
}
/** Company decision for one row: exact company match → link; probable/uncertain → keep separate + review; none → new. */
function companyDecision_(rec, cix) {
  var nd = normDomain_(rec.domain), nn = supNorm_(rec.name), ems = rec.email ? [rec.email] : [];
  if (nd.d && !nd.shared && cix.domain[nd.d]) return { action: 'link', level: 'exact', confidence: 95, reason: 'Same website domain ' + nd.d, key: cix.domain[nd.d].key, name: cix.domain[nd.d].name };
  for (var i = 0; i < ems.length; i++) { var ed = emailDomain_(ems[i]); if (!ed.free && !ed.shared && cix.domain[ed.d]) return { action: 'review', level: 'probable', confidence: 85, reason: 'Email domain ' + ed.d + ' is the website of ' + cix.domain[ed.d].name, key: cix.domain[ed.d].key, name: cix.domain[ed.d].name }; }
  if (nn && cix.name[nn]) { var c = cix.name[nn]; if (rec.country && c.country && cn_(rec.country) !== cn_(c.country)) return { action: 'review', level: 'uncertain', confidence: 60, reason: 'Same name as ' + c.name + ' but a different country', key: c.key, name: c.name };
    return { action: 'review', level: 'probable', confidence: 80, reason: 'Identical company name ' + c.name, key: c.key, name: c.name }; }
  if (!cix.freq) cix.freq = freqWords_(cix.list);
  var best = null, c1 = coreName_(nn, cix.freq); if (nn && c1.length >= 4) cix.list.forEach(function (x) { var c2 = coreName_(x.n, cix.freq); if (c2.length < 4) return; var a = ' ' + c1 + ' ', b = ' ' + c2 + ' '; var sc = (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) ? 0.79 : dice_(c1, c2); if (sc >= 0.7 && (!best || sc > best.sc)) best = { sc: sc, x: x }; });
  if (best) return { action: 'review', level: 'uncertain', confidence: Math.round(best.sc * 70), reason: Math.round(best.sc * 100) + '% similar to ' + best.x.name, key: best.x.key, name: best.x.name };
  return { action: 'new', level: '', confidence: 0, reason: 'No existing company matches', key: '' };
}
function companyIndex_(rows) { var ix = { domain: {}, name: {}, list: [] }; for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (!v) continue; var ref = { key: rows[i][0], name: v.name, country: v.country || '' }; var nd = normDomain_(v.domain); if (nd.d && !nd.shared && !ix.domain[nd.d]) ix.domain[nd.d] = ref; var nn = supNorm_(v.name); if (nn) { if (!ix.name[nn]) ix.name[nn] = ref; ix.list.push({ n: nn, key: ref.key, name: v.name }); } } return ix; }
function importPreview_(bid) {
  var meta = storeGet_('imp:' + bid); if (!meta) return { ok: false, error: 'Unknown batch' };
  var rows = sheet_('Store', STORE).getDataRange().getValues(), cix = companyIndex_(rows), done = committedHashes_(bid), seen = {}, sum = { rows: 0, invalid: 0, repeat: 0, link: 0, review: 0, 'new': 0, warnings: 0 }, list = [];
  importRows_(bid).forEach(function (r) {
    sum.rows++; var line = { n: r.n, company: r.mapped.company_name || r.mapped.website || r.mapped.email || '', warn: r.warn };
    if (r.warn) sum.warnings++;
    if (r.status === 'invalid') { sum.invalid++; line.action = 'invalid'; line.reason = r.error; }
    else if (done[r.hash] || seen[r.hash]) { sum.repeat++; line.action = 'skip-repeat'; line.reason = 'Same row already imported' + (done[r.hash] ? ' in batch ' + done[r.hash] : ' earlier in this file'); }
    else { var d = companyDecision_(rowRecord_(r.mapped, meta, bid, r.n), cix); sum[d.action]++; line.action = d.action; line.level = d.level; line.confidence = d.confidence; line.reason = d.reason; line.match = d.name || ''; }
    seen[r.hash] = 1; list.push(line);
  });
  meta.preview = sum; meta.previewAt = new Date().toISOString(); if (meta.status === 'staging') meta.status = 'validated';
  storeSet_('imp:' + bid, meta, meta.by);
  return { ok: true, summary: sum, rows: list.slice(0, 3000), meta: meta };
}
function importCommit_(bid, uname) {
  var meta = storeGet_('imp:' + bid); if (!meta) return { ok: false, error: 'Unknown batch' };
  if (meta.status === 'staging') return { ok: false, error: 'Preview the batch before committing.' };
  if (meta.status === 'validated') { meta.status = 'committing'; meta.committedBy = uname; meta.commitAt = new Date().toISOString(); storeSet_('imp:' + bid, meta, uname); sheet_('Activity', ACTIVITY).appendRow([new Date(), uname, 'import commit', 'batch ' + bid + ' · ' + meta.file + ' · ' + meta.staged + ' rows' + (meta.synthetic ? ' · SYNTHETIC TEST DATA' : '')]); }
  ensureWorker_();                                                            // continues on the server even if the browser closes
  var res = importWork_(bid, 150);
  return { ok: true, status: res.status, progress: res, meta: storeGet_('imp:' + bid) };
}
function ensureWorker_() { var has = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'importWorker'; }); if (!has) ScriptApp.newTrigger('importWorker').timeBased().everyMinutes(5).create(); }
/** Time-driven: finishes every committing batch, then screens it. Removes itself when nothing is left. */
function importWorker() {
  var t0 = Date.now(), rows = sheet_('Store', STORE).getDataRange().getValues(), open = [];
  for (var i = 1; i < rows.length; i++) if (/^imp:/.test(rows[i][0])) { var o = safeParse_(rows[i][1]); if (o && (o.status === 'committing' || o.status === 'committed')) open.push(o.id); }
  open.forEach(function (bid) { if (Date.now() - t0 < 240000) importWork_(bid, 240 - Math.round((Date.now() - t0) / 1000)); });
  if (!open.length || open.every(function (b) { var m = storeGet_('imp:' + b); return m && m.status === 'screened'; }))
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'importWorker') ScriptApp.deleteTrigger(t); });
}
function importWork_(bid, budgetS) {
  var lock = LockService.getScriptLock(); if (!lock.tryLock(5000)) return { status: 'busy' };
  try {
    var t0 = Date.now(), meta = storeGet_('imp:' + bid); if (!meta) return { status: 'unknown' };
    if (meta.status === 'committing') {
      var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), cix = companyIndex_(rows), done = committedHashes_(bid), ir = sheet_('Import rows', IMPROWS), seen = {}, now = function () { return new Date().toISOString(); };
      var list = importRows_(bid), left = 0, kix = {}, pend = [];
      for (var q = 1; q < rows.length; q++) kix[rows[q][0]] = q;              // one read of the Store per run, not one per row
      var has = function (key) { return kix[key] !== undefined; }, getK = function (key) { return kix[key] !== undefined && kix[key] >= 0 ? safeParse_(rows[kix[key]][1]) : null; };
      var flush = function () { if (pend.length) { st.getRange(st.getLastRow() + 1, 1, pend.length, 4).setValues(pend); pend = []; } };
      importRows_(bid).forEach(function (r) { if (/^(created|linked|review|skipped)/.test(r.status)) seen[r.hash] = 1; });
      for (var k = 0; k < list.length; k++) {
        var r = list[k]; if (r.status !== 'staged') continue;
        if (Date.now() - t0 > budgetS * 1000) { left++; continue; }
        if (done[r.hash] || seen[r.hash]) { ir.getRange(r.sheetRow, 4).setValue('skipped-repeat'); ir.getRange(r.sheetRow, 7).setValue('Same row already imported' + (done[r.hash] ? ' in batch ' + done[r.hash] : ' earlier in this file')); ir.getRange(r.sheetRow, 11).setValue(now()); continue; }
        var rec = rowRecord_(r.mapped, meta, bid, r.n), d = companyDecision_(rec, cix);
        var srcE = { name: (meta.source || 'Historical import') + ' (' + meta.type + ')', date: now().slice(0, 10), batch: bid, row: r.n, synthetic: !!meta.synthetic };
        var orig = { file: meta.file, row: r.n, values: r.mapped };
        var compKey;
        if (d.action === 'link') {
          compKey = d.key; flush(); var c = getK(compKey) || storeGet_(compKey);
          c.sources = (c.sources || [{ name: c.source, url: c.sourceUrl, date: c.added }]).concat([srcE]);
          if (meta.type === 'historical') c.historical = true; else if (!c.listType) c.listType = meta.type;
          c.importRows = (c.importRows || []).concat([{ batch: bid, row: r.n, values: r.mapped }]);
          if (!c.importStatus && rec.importStatus) c.importStatus = rec.importStatus;
          if (c.suppression && c.suppression.suppressed === false) { /* a human released it earlier: keep that decision, add a note */ c.suppression.history = (c.suppression.history || []).concat([{ action: 'new historical source', at: now(), by: 'Import ' + bid, reason: 'Appears again in ' + meta.file + ' row ' + r.n + '. Release kept; please re-check.' }]); c.suppression.recheck = true; }
          else if (!c.suppression) c.suppression = suppressionFor_(c, {});
          storeSet_(compKey, c, 'Import ' + bid); if (kix[compKey] >= 0) rows[kix[compKey]][1] = JSON.stringify(c);
        } else {
          var cid = detId_(bid + ':' + r.n); compKey = 'lead:' + cid;         // deterministic id: a retried row can never create a second company
          if (!has(compKey)) {
            var nrec = { id: cid, name: rec.name, domain: rec.domain, country: rec.country, countrySource: 'import', industry: rec.industry, contact: rec.contact, role: rec.role, email: rec.email, phone: rec.phone, notes: rec.notes, importStatus: rec.importStatus, source: srcE.name, sources: [srcE], file: 'Import', batch: bid, listType: meta.type, historical: meta.type === 'historical', synthetic: !!meta.synthetic,
              added: now().slice(0, 10), original: orig, stage: meta.type === 'lost' ? 'Nurture' : 'Discovered', stages: [{ stage: meta.type === 'lost' ? 'Nurture' : 'Discovered', at: now(), by: 'Import ' + bid, role: 'system' }], evidence: [] };
            if (d.action === 'review') nrec.dupCandidate = { key: d.key, name: d.name, level: d.level, confidence: d.confidence, reason: d.reason, status: 'open' };
            nrec.suppression = suppressionFor_(nrec, {});
            pend.push([compKey, JSON.stringify(nrec), 'Import ' + bid, Date.now()]); kix[compKey] = -1;
            var nn = supNorm_(nrec.name); if (nn && !cix.name[nn]) { cix.name[nn] = { key: compKey, name: nrec.name, country: nrec.country }; cix.list.push({ n: nn, key: compKey, name: nrec.name }); cix.freq = null; }
            if (nrec.domain && !cix.domain[nrec.domain]) cix.domain[nrec.domain] = { key: compKey, name: nrec.name };
          }
        }
        var conKey = '';
        if (rec.contact || rec.email || rec.phone) {
          var pid = detId_('c:' + bid + ':' + r.n); conKey = 'contact:' + pid;
          if (!has(conKey)) { var con = { id: pid, companyKey: compKey, companyName: rec.name, name: rec.contact, role: rec.role, email: rec.email, phone: rec.phone, listType: meta.type, historical: meta.type === 'historical', batch: bid, row: r.n, source: srcE.name, synthetic: !!meta.synthetic, original: orig, at: now() };
            con.suppression = suppressionFor_(con, {}); pend.push([conKey, JSON.stringify(con), 'Import ' + bid, Date.now()]); kix[conKey] = -1; }
        }
        flush();                                                              // record written before its row is marked done (crash-safe)
        var status = d.action === 'link' ? 'linked' : d.action === 'review' ? 'review-' + d.level : 'created';
        ir.getRange(r.sheetRow, 4).setValue(status); ir.getRange(r.sheetRow, 7, 1, 5).setValues([[(r.warn ? r.warn + ' · ' : '') + d.reason + (d.confidence ? ' (' + d.confidence + '%)' : ''), compKey, conKey, '', now()]]);
        seen[r.hash] = 1;
      }
      flush(); meta = storeGet_('imp:' + bid);
      if (!left) { delete meta.remaining; meta.status = 'committed'; meta.committedAt = now(); var c2 = { created: 0, linked: 0, review: 0, skipped: 0, invalid: 0 }; importRows_(bid).forEach(function (x) { var s0 = x.status.split('-')[0]; if (c2[s0] !== undefined) c2[s0]++; else if (s0 === 'skipped') c2.skipped++; }); meta.result = c2; }
      else meta.remaining = left;
      storeSet_('imp:' + bid, meta, 'Import worker');
      if (left) return { status: 'committing', remaining: left };
    }
    if (meta.status === 'committed' && Date.now() - t0 < budgetS * 1000) {
      var sc = screenAll_('Import worker · ' + bid);
      meta = storeGet_('imp:' + bid); meta.status = 'screened'; meta.screenedAt = new Date().toISOString(); meta.screen = { historical: sc.historical, newlySuppressed: sc.newlySuppressed };
      storeSet_('imp:' + bid, meta, 'Import worker');
      sheet_('Activity', ACTIVITY).appendRow([new Date(), 'SYSTEM (import worker)', 'screen', 'batch ' + bid + ' screened · newly suppressed ' + sc.newlySuppressed]);
    }
    return { status: meta.status, result: meta.result, screen: meta.screen };
  } finally { lock.releaseLock(); }
}
function importStatus_(bid) { var m = storeGet_('imp:' + bid); return m ? { ok: true, meta: m } : { ok: false, error: 'Unknown batch' }; }
function importRowsReport_(bid) { return { ok: true, rows: importRows_(bid).map(function (r) { return { row: r.n, status: r.status, company: r.mapped.company_name || r.mapped.website || '', result: r.result, error: r.error, companyKey: r.company, contactKey: r.contact }; }) }; }
/** Screening is complete only after a REAL (non-synthetic) historical batch has been screened and Max or admin signs it off. */
function screeningSignoff_(body, uname) {
  var reason = String(body.reason || '').trim(); if (reason.length < 5) return { ok: false, error: 'A reason is required.' };
  var rows = sheet_('Store', STORE).getDataRange().getValues(), real = [];
  for (var i = 1; i < rows.length; i++) if (/^imp:/.test(rows[i][0])) { var o = safeParse_(rows[i][1]); if (o && o.type === 'historical' && !o.synthetic && o.status === 'screened') real.push(o.id); }
  if (!real.length) return { ok: false, error: 'No real historical file has been imported and screened yet. Screening cannot be signed off.' };
  var cfg = storeGet_('cfg:screening') || {}; cfg.complete = true; cfg.signedOffBy = uname; cfg.signedOffAt = new Date().toISOString(); cfg.batches = real; cfg.reason = reason;
  setStore_('cfg:screening', cfg, uname); sheet_('Activity', ACTIVITY).appendRow([new Date(), uname, 'screening signoff', real.join(', ') + ' · ' + reason]);
  return { ok: true, cfg: cfg };
}
/** Records an outreach action done by a person (nothing is sent). Re-checks suppression of the company and contact first. */
function outreachLog_(body, who, uname) {
  var k = 'lead:' + body.id, r = storeGet_(k); if (!r) return { ok: false, error: 'Lead not found' };
  if (['Outreach Approved', 'Contacted', 'Interested', 'Sales Qualified', 'Activated'].indexOf(r.stage) < 0) return { ok: false, error: 'Outreach can only be recorded after Max approves outreach.' };
  var rows = sheet_('Store', STORE).getDataRange().getValues(), fresh = r.suppression && r.suppression.suppressed ? r.suppression : recheck_(k, r, r, rows);
  if (fresh && fresh.suppressed) { if (!r.suppression || !r.suppression.suppressed) { r.suppression = fresh; storeSet_(k, r, 'Suppression re-check'); } sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', 'outreach blocked', k + ' · ' + fresh.reason]); return { ok: false, suppressed: true, error: 'Blocked: ' + fresh.reason }; }
  if (body.contactKey) { var c = storeGet_(body.contactKey); if (c && c.suppression && c.suppression.suppressed) return { ok: false, suppressed: true, error: 'Blocked: this contact is suppressed (' + c.suppression.status + ').' }; }
  var entry = { at: new Date().toISOString(), by: uname, role: who.role, channel: String(body.channel || '').slice(0, 40), summary: String(body.summary || '').slice(0, 500), contactKey: body.contactKey || '' };
  r.outreach = (r.outreach || []).concat([entry]); storeSet_(k, r, uname);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', 'outreach recorded', k + ' · ' + entry.channel + ' · ' + entry.summary.slice(0, 120)]);
  return { ok: true, lead: r };
}
/** Builds contact:<id> records from the existing single-contact fields. The company's own fields are left untouched. */
function contactMigration_(apply, uname) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), have = {}, plan = [];
  for (var i = 1; i < rows.length; i++) if (/^contact:/.test(rows[i][0])) { var c = safeParse_(rows[i][1]); if (c && c.migratedFrom) have[c.migratedFrom] = 1; }
  for (var j = 1; j < rows.length; j++) {
    if (!/^lead:/.test(rows[j][0])) continue; var v = safeParse_(rows[j][1]); if (!v || have[rows[j][0]]) continue;
    if (!(v.contact || v.email || v.phone)) continue;
    plan.push({ from: rows[j][0], company: v.name, name: v.contact || '', role: v.role || '', email: normEmail_(v.email), phone: v.phone || '' });
  }
  if (!apply) return { ok: true, count: plan.length, plan: plan.slice(0, 1000) };
  var add = plan.map(function (p) { var id = detId_('m:' + p.from); return ['contact:' + id, JSON.stringify({ id: id, companyKey: p.from, companyName: p.company, name: p.name, role: p.role, email: p.email, phone: p.phone, migratedFrom: p.from, at: new Date().toISOString() }), 'Contact migration', Date.now()]; });
  if (add.length) st.getRange(st.getLastRow() + 1, 1, add.length, 4).setValues(add);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), uname, 'contact migration', add.length + ' contact records created; company fields unchanged']);
  return { ok: true, created: add.length };
}

/** True when every historical source of the record came from a synthetic test batch. */
function isSynthOnly_(v) { if (v.synthetic) return true; var hs = (v.sources || []).filter(function (s) { return s && s.batch; }); return hs.length > 0 && hs.every(function (s) { return s.synthetic; }) && !v.listTypeReal; }

/** Fresh suppression check for an outreach step. A human release is respected: only NEW matches (other records, not the one released against) re-suppress. */
function recheck_(k, v, prev, rows) {
  var cur = (prev && prev.suppression) || v.suppression;
  if (cur && cur.suppressed) return null;                                         // already suppressed: stageCheck blocks
  if (!cur) { var f = suppressionFor_(v, supIndex_(rows)); return f && f.suppressed ? f : null; }
  var ix = supIndex_(rows.filter(function (r, i) { return i === 0 || r[0] !== k; }));   // released: ignore the record's own historical source
  var ms = matchAll_(v, ix).filter(function (m) { return m.ref.key !== cur.matchedKey && m.ref.key !== k && m.level !== 'uncertain'; });
  if (!ms.length) return null;
  var h = (cur.history || []).concat([{ action: 're-suppressed', at: new Date().toISOString(), by: 'Outreach re-check', reason: 'New match after release: ' + ms[0].reason }]);
  return { suppressed: true, scope: ms[0].scope, level: ms[0].level, confidence: ms[0].confidence, status: ms[0].ref.status, review: true, reason: 'New match found at outreach approval (after an earlier release): ' + ms[0].reason, reasons: ms.slice(0, 5).map(function (x) { return x.level + ' ' + x.confidence + '%: ' + x.reason; }), matchedTo: ms[0].ref.id, matchedKey: ms[0].ref.key, match: ms[0].level, source: 'Outreach re-check', date: new Date().toISOString().slice(0, 10), reviewer: '', history: h };
}

/* ===================== Source Validation queue (temporary, per discovery batch) =====================
 * Holds a batch out of Gloria's queue until each record is checked: current Companies House status, official website
 * (assigned only on a registry-number match), business type, direct-merchant vs platform, payment-use-case evidence.
 * Unknowns stay UNKNOWN. Volume is never inferred. Uncertain records are flagged for manual review.
 */
var HOLD_OK_ = { 'Discovered': 1, 'Potential Fit': 1, 'Insufficient Information': 1, 'Rejected': 0 };
var VTYPES_ = [
  ['Gambling operator', /\b(online casino|sportsbook|sports betting|place (a |your )?bets?|bingo site|poker room|lottery operator|licensed by the (uk )?gambling commission|gambling commission licen[cs]e|remote operating licen[cs]e)\b/i],
  ['Affiliate / review site', /\b(best (online )?casinos|casino reviews?|bonus codes?|free spins? (offers|bonuses)|affiliate (programme|program|marketing)|we (review|compare) (casinos|bookmakers))\b/i],
  ['Platform provider (B2B)', /\b(white[- ]label (platform|solution|casino|sportsbook)|turnkey (platform|solution)|b2b (platform|solutions?|services?) for|for (operators|studios|game developers|publishers) (to|who)|platform (for|that powers)|our (api|sdk) (lets|allows|enables)|integrat(e|ion) with (your|our) (platform|games))\b/i],
  ['Software supplier / dev services', /\b(game development services|outsourc(e|ing)|co-development|work[- ]for[- ]hire|porting services|art services|we build games for|our clients|for clients)\b/i],
  ['Consultancy / agency', /\b(consultancy|consulting|marketing agency|creative agency|pr agency|advisory)\b/i],
  ['Game developer / publisher', /\b(our games?|indie (game )?studio|game studio|games studio|wishlist (now )?on steam|available on (steam|the app store|google play|nintendo switch|playstation|xbox)|play (it )?now|upcoming game)\b/i]
];
var PAYUSE_ = [
  ['in-game purchases / top-ups', /\b(in-game purchases?|in-app purchases?|top[- ]?up|virtual currency|gems|coins pack|battle pass|season pass|microtransactions?)\b/i],
  ['direct web store', /\b(web ?shop|webstore|online store|buy (now|direct)|checkout|merch store)\b/i],
  ['creator / player payouts', /\b(payouts?|withdraw(al)?s?|cash ?out|creator (fund|earnings)|revenue share|rewards? paid)\b/i],
  ['crypto / web3', /\b(crypto|bitcoin|usdt|stablecoin|web3|nft|blockchain|token)\b/i],
  ['subscriptions', /\b(subscription|subscribe|membership|patreon)\b/i],
  ['international audience', /\b(worldwide|global (audience|players)|available in \d+ (languages|countries)|localized)\b/i]
];
function holdBatch_(batch, ids, reason, who) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), want = {}, n = 0;
  ids.forEach(function (i) { want['lead:' + i] = 1; });
  for (var i = 1; i < rows.length; i++) {
    if (!want[rows[i][0]]) continue; var v = safeParse_(rows[i][1]); if (!v || v.hold) continue;
    v.hold = { queue: 'Source Validation', batch: batch, reason: reason, at: new Date().toISOString(), by: who };
    st.getRange(i + 1, 2, 1, 3).setValues([[JSON.stringify(v), 'Source validation', Date.now()]]); n++;
  }
  sheet_('Activity', ACTIVITY).appendRow([new Date(), who, 'source validation hold', batch + ' · ' + n + ' records held out of Gloria\'s queue']);
  return n;
}
/** One Companies House profile, refreshed now. */
function chProfile_(num) {
  var key = PropertiesService.getScriptProperties().getProperty('CH_KEY'); if (!key || !num) return null;
  var r = UrlFetchApp.fetch('https://api.company-information.service.gov.uk/company/' + num, { headers: { 'Authorization': 'Basic ' + Utilities.base64Encode(key + ':') }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return { error: 'HTTP ' + r.getResponseCode() };
  var j = JSON.parse(r.getContentText()), a = j.registered_office_address || {}, acc = j.accounts || {};
  return { status: j.company_status || '', type: j.type || '', created: j.date_of_creation || '', sic: j.sic_codes || [], insolvency: !!j.has_insolvency_history, liquidated: !!j.has_been_liquidated,
    accountsType: (acc.last_accounts || {}).type || '', accountsOverdue: !!acc.overdue, lastAccounts: (acc.last_accounts || {}).made_up_to || '', address: [a.address_line_1, a.locality, a.postal_code].filter(String).join(', '),
    url: 'https://find-and-update.company-information.service.gov.uk/company/' + num };
}
function chNum_(r) { var m = (r.sourceUrl || '').match(/company\/(\w+)/) || ((r.evidence || []).map(function (e) { return e.claim; }).join(' ').match(/UK company (\w+)/)); return m ? m[1] : ''; }
/** Reviews the held records of a batch in chunks. Safe to re-run: records already reviewed are skipped. */
function sourceValidationRun_(batch, budgetS, who) {
  var t0 = Date.now(), today = new Date().toISOString().slice(0, 10), st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), todo = [];
  for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (v && v.hold && v.hold.batch === batch && !(v.validation && v.validation.done)) todo.push(i); }
  var done = 0;
  for (var k = 0; k < todo.length && Date.now() - t0 < budgetS * 1000; k++) {
    var row = todo[k], r = safeParse_(rows[row][1]), num = chNum_(r), ev = [], add = function (field, claim, label, url) { ev.push({ field: field, claim: claim, label: label, url: url || '', date: today, source: 'source validation' }); };
    var V = { done: true, at: new Date().toISOString(), by: who, batch: batch, checks: {} };
    // 1. registration
    var ch = num ? chProfile_(num) : null;
    if (ch && !ch.error) {
      V.checks.registration = ch; add('registration', 'Companies House status today: ' + ch.status + ' · ' + ch.type + ' · incorporated ' + ch.created + ' · SIC ' + ch.sic.join(', ') + (ch.lastAccounts ? ' · last accounts ' + ch.lastAccounts + ' (' + ch.accountsType + ')' : ' · no accounts filed yet') + (ch.accountsOverdue ? ' · ACCOUNTS OVERDUE' : '') + (ch.insolvency ? ' · INSOLVENCY HISTORY' : ''), 'VERIFIED FACT', ch.url);
    } else { V.checks.registration = { error: ch ? ch.error : (num ? 'Companies House key not set' : 'No company number') }; add('registration', 'Current registration status: UNKNOWN (' + V.checks.registration.error + ')', 'UNKNOWN'); }
    // 2. official website (registry-number match only)
    if (!r.domain && !(r.recovery && r.recovery.at)) { try { recoverWebsites_('Source validation', 1, r.id); } catch (e) {} r = safeParse_(st.getRange(row + 1, 2, 1, 1).getValues()[0][0]) || r; }
    var site = null;
    if (r.domain) {
      try { var resp = UrlFetchApp.fetch('https://' + r.domain + '/', { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': UA } });
        if (resp.getResponseCode() < 400) { var html = resp.getContentText().slice(0, 600000); site = { text: html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 200000), title: ((html.match(/<title[^>]*>([^<]{0,140})/i) || [])[1] || '').trim(), desc: ((html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,300})/i) || [])[1] || '').trim() }; }
        else V.checks.website = { error: 'HTTP ' + resp.getResponseCode() }; } catch (e) { V.checks.website = { error: String(e.message || e).slice(0, 80) }; }
    }
    if (site) { V.checks.website = { domain: r.domain, title: site.title, description: site.desc, source: (r.domainSource || {}).method || 'existing' }; add('website', 'Official website ' + r.domain + ': "' + (site.desc || site.title).slice(0, 160) + '"', (r.domainSource && r.domainSource.confidence) === 'High' || /confirm/.test((r.domainSource || {}).method || '') ? 'VERIFIED FACT' : 'CREDIBLE INDICATION', 'https://' + r.domain + '/'); }
    else if (!r.domain) { V.checks.website = { status: (r.recovery && r.recovery.status) || 'none', candidates: (r.websiteCandidates || []).length }; add('website', 'Official website: UNKNOWN' + ((r.websiteCandidates || []).length ? ' (' + r.websiteCandidates.length + ' possible site(s) waiting in Website review)' : ' (none found that shows the company number)'), 'UNKNOWN'); }
    // 3. business type
    var types = [], blob = site ? (site.title + ' ' + site.desc + ' ' + site.text) : '';
    if (site) VTYPES_.forEach(function (t) { var m = blob.match(t[1]); if (m) types.push({ t: t[0], hit: m[0] }); });
    var sicType = (ch && ch.sic || []).indexOf('92000') >= 0 ? 'Gambling operator' : (ch && ch.sic || []).indexOf('58210') >= 0 ? 'Game developer / publisher' : '';
    var type = 'UNKNOWN', conf = 'Low', why = [];
    if (types.length) { type = types[0].t; conf = types.length === 1 || types[0].t === sicType ? 'High' : 'Medium'; why.push('website says "' + types[0].hit + '"'); if (types.length > 1) why.push('also mentions: ' + types.slice(1).map(function (x) { return x.t + ' ("' + x.hit + '")'; }).join('; ')); }
    else if (sicType) { type = sicType + ' (registry code only)'; conf = 'Low'; why.push('Companies House SIC code only; the code is self-declared and not verified'); }
    V.type = type; V.typeConfidence = conf; V.typeBasis = why.join('; ');
    add('business_type', 'Business type: ' + type + ' (' + conf + ' confidence; ' + (why.join('; ') || 'no evidence') + ')', conf === 'High' ? 'CREDIBLE INDICATION' : 'INFERENCE');
    // 4. merchant vs platform
    V.kind = /Platform provider/.test(type) ? 'Platform-partner candidate' : /Software supplier|Consultancy/.test(type) ? 'Supplier (not a direct merchant)' : /Affiliate/.test(type) ? 'Affiliate (not a direct merchant)' : /operator|developer/i.test(type) && site ? 'Direct merchant prospect' : 'UNKNOWN';
    // 5. payment use case
    var pu = []; if (site) PAYUSE_.forEach(function (p) { var m = site.text.match(p[1]); if (m) pu.push({ use: p[0], hit: m[0] }); });
    V.paymentUse = pu; add('payment_use_case', pu.length ? 'Payment-use-case signals on website: ' + pu.map(function (x) { return x.use + ' ("' + x.hit + '")'; }).join('; ') : 'Payment use case: UNKNOWN' + (site ? ' (website names none)' : ' (no website)'), pu.length ? 'CREDIBLE INDICATION' : 'UNKNOWN');
    add('volume', 'Monthly processing volume: UNKNOWN (not inferred)', 'UNKNOWN');
    // 6. outcome
    var active = ch && ch.status === 'active', red = ch && (ch.insolvency || ch.liquidated || ch.accountsOverdue), dormant = ch && /dormant/i.test(ch.accountsType);
    var out, reason, next;
    if (ch && ch.status && !active) { out = 'Unsuitable'; reason = 'Company is ' + ch.status + ' at Companies House'; next = 'None'; }
    else if (dormant) { out = 'Unsuitable'; reason = 'Last accounts filed as dormant: no trading'; next = 'Re-check in 6 months'; }
    else if (/Affiliate|Consultancy/.test(type) && conf !== 'Low') { out = 'Unsuitable'; reason = type + ': does not take payments from players/customers itself'; next = 'None'; }
    else if (active && site && conf !== 'Low' && /operator|Platform provider|developer/i.test(type) && (pu.length || /Platform provider|operator/.test(type)) && !red) {
      out = 'Suitable'; reason = type + ' with ' + (pu.length ? 'payment-use-case signals (' + pu.map(function (x) { return x.use; }).join(', ') + ')' : 'a business model that collects payments');
      next = /Platform/.test(type) ? 'Gloria: confirm the platform serves third-party merchants, then route to the partner path' : 'Gloria: confirm how they take payments today, payment pain points and monthly volume (currently UNKNOWN)'; }
    else { out = 'Uncertain'; reason = !active ? 'Current Companies House status could not be confirmed' : !site ? 'No verified official website, so business model and payments cannot be checked' : red ? 'Registry red flags (' + [ch.insolvency ? 'insolvency history' : '', ch.liquidated ? 'liquidated' : '', ch.accountsOverdue ? 'accounts overdue' : ''].filter(String).join(', ') + ')' : conf === 'Low' ? 'Website does not make the business type clear' : 'Business type found but no payment-use-case evidence';
      next = !site ? 'Manual review: find and confirm the official website (Website review tab)' : 'Manual review of the website'; }
    V.outcome = out; V.reason = reason; V.nextAction = next; V.review = out === 'Uncertain';
    r.validation = V;
    r.evidence = (r.evidence || []).filter(function (e) { return e.source !== 'source validation'; }).concat(ev);
    if (out === 'Suitable') { r.hold.state = 'reviewed · suitable, awaiting manual approval'; V.recommend = 'Gloria Review'; }   // never moves to Gloria by itself
    else if (out === 'Unsuitable') { r.hold.state = 'reviewed · unsuitable'; }
    else { r.hold.state = 'reviewed · needs manual review'; }
    st.getRange(row + 1, 2, 1, 3).setValues([[JSON.stringify(r), 'Source validation', Date.now()]]);
    done++;
  }
  var remaining = todo.length - done;
  sheet_('Activity', ACTIVITY).appendRow([new Date(), who, 'source validation', batch + ' · reviewed ' + done + ' · remaining ' + remaining]);
  return { reviewed: done, remaining: remaining };
}
function validationStatus_(batch) {
  var rows = sheet_('Store', STORE).getDataRange().getValues(), out = { total: 0, reviewed: 0, outcome: {}, kind: {}, type: {}, records: [] };
  for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (!v) continue;
    var inB = (v.hold && v.hold.batch === batch) || (v.validation && v.validation.batch === batch); if (!inB) continue; out.total++;
    var V = v.validation; if (!V) continue; out.reviewed++;
    out.outcome[V.outcome] = (out.outcome[V.outcome] || 0) + 1; out.kind[V.kind] = (out.kind[V.kind] || 0) + 1; out.type[V.type] = (out.type[V.type] || 0) + 1;
    out.records.push({ id: v.id, name: v.name, status: (V.checks.registration || {}).status || 'UNKNOWN', website: v.domain || '', type: V.type, conf: V.typeConfidence, kind: V.kind, pay: (V.paymentUse || []).map(function (x) { return x.use; }).join(', '), outcome: V.outcome, reason: V.reason, next: V.nextAction }); }
  return { ok: true, batch: batch, summary: out };
}

/* ===================== V3 Phase 2 — lifecycle migration PREVIEW (read-only on records) =====================
 * Writes one row per record to a "Lifecycle migration preview" tab. Changes no record.
 * Lifecycle: Discovered · Researching · Qualified · Outreach Approved · Contacted · Interested · Sales Qualified · Activated · Nurture · Lost · Suppressed
 */
var LC_MAP_ = {
  'Discovered': ['Discovered', ''], 'Potential Fit': ['Researching', 'Potential fit (legacy)'], 'Insufficient Information': ['Researching', 'Insufficient information'],
  'Research Qualified': ['Qualified', 'Research qualified'], 'Gloria Review': ['Qualified', 'Gloria Review'], 'Gloria Validated': ['Qualified', 'Gloria Validated'], 'Max Approval': ['Qualified', 'Max Approval'],
  'Outreach Approved': ['Outreach Approved', ''], 'Contacted': ['Contacted', ''], 'Interested': ['Interested', ''], 'Sales Qualified': ['Sales Qualified', ''], 'Activated': ['Activated', ''],
  'Nurture': ['Nurture', ''], 'Rejected': ['Lost', 'Rejected']
};
function lifecyclePreview_(v) {
  var st = v.stage || '', m = LC_MAP_[st], amb = [], lc = m ? m[0] : '', sub = m ? m[1] : '';
  if (!m) amb.push('Unknown legacy stage "' + st + '"');
  if (st === 'Potential Fit' && v.opp && /^[ABCD]$/.test(v.opp.cls)) amb.push('Payment opportunity class ' + v.opp.cls + ' may support a more advanced state; kept at Researching for review');
  if (st === 'Rejected') { var why = v.rejectionReason || (v.max && v.max.reason) || (v.gloria && v.gloria.reason) || (v.autoRejected ? 'Automatic rejection (eligibility rules)' : ''); sub = 'Rejected' + (why ? ': ' + why : ''); if (!why) amb.push('Rejected with no recorded reason'); }
  if (v.entityType === 'platform' && st === 'Activated') amb.push('Platform partner marked Activated: platforms are never activated merchants');
  if (v.suppression && v.suppression.suppressed) { sub = (lc || st) + (sub ? ' · ' + sub : '') + ' (suppressed: ' + (v.suppression.status || '') + ')'; if (OUTREACH_STAGES_[st] || st === 'Activated') amb.push('Suppressed record is already at ' + st + ': needs a human decision'); lc = 'Suppressed'; }
  if (v.hold) sub = (sub ? sub + ' · ' : '') + 'held: ' + v.hold.queue;
  var classification = v.entityType === 'platform' ? 'Formal platform partner' : v.integration === 'PLATFORM INTEGRATION CANDIDATE' ? 'Platform integration candidate' : 'Direct merchant';
  return { legacyStage: st, lifecycle: amb.length && !m ? '' : lc, substatus: sub, classification: classification, partnerStage: v.entityType === 'platform' ? (v.partnerStage || 'Discovered') : '', ambiguous: amb.length > 0, ambiguity: amb.join('; '), migrate: amb.length ? 'NO: manual decision' : 'yes' };
}
function lifecycleMigrationPreview(tabName) {
  var rows = sheet_('Store', STORE).getDataRange().getValues(), out = [['Record', 'Name', 'Legacy stage (kept as legacyStage)', 'Proposed lifecycle', 'Substatus', 'Classification', 'Partner stage', 'Ambiguous', 'Ambiguity', 'Would migrate automatically', 'Synthetic test record']], sum = {}, amb = 0;
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (!v) continue;
    var p = lifecyclePreview_(v), syn = isSynthOnly_(v) || !!v.batch && !!v.synthetic;
    out.push([rows[i][0], v.name || '', p.legacyStage, p.lifecycle, p.substatus, p.classification, p.partnerStage, p.ambiguous ? 'YES' : '', p.ambiguity, p.migrate, syn ? 'yes' : '']);
    if (!syn) { var key = (p.legacyStage || '(none)') + ' → ' + (p.lifecycle || '?'); sum[key] = (sum[key] || 0) + 1; if (p.ambiguous) amb++; }
  }
  var b = book_(), name = tabName || 'Lifecycle migration preview', sh = b.getSheetByName(name); if (sh) b.deleteSheet(sh); sh = b.insertSheet(name);
  sh.getRange(1, 1, out.length, out[0].length).setValues(out); sh.setFrozenRows(1);
  // Reconciliation: every record exactly once, before (legacy stage) vs after (lifecycle), synthetic excluded
  var keys = {}, dupKeys = 0, before = {}, after = {}, real = 0, synth = 0, ambN = 0, unm = 0;
  for (var j = 1; j < out.length; j++) { var o = out[j]; if (keys[o[0]]) dupKeys++; keys[o[0]] = 1; if (o[10] === 'yes') { synth++; continue; } real++;
    before[o[2] || '(none)'] = (before[o[2] || '(none)'] || 0) + 1; var af = o[9] === 'yes' ? o[3] : 'Stays at legacy stage (manual decision)'; after[af] = (after[af] || 0) + 1; if (o[7] === 'YES') ambN++; if (!o[3]) unm++; }
  var rec = [['Reconciliation', 'Count'], ['Store rows read (lead records)', out.length - 1], ['Duplicate record keys', dupKeys], ['Synthetic test records (excluded from totals)', synth], ['Production records counted', real], ['Ambiguous (not migrated automatically)', ambN], ['Unmapped legacy stages', unm], ['', ''], ['BEFORE: legacy stage', 'Records']];
  Object.keys(before).sort().forEach(function (k) { rec.push([k, before[k]]); }); var bt = 0; Object.keys(before).forEach(function (k) { bt += before[k]; }); rec.push(['Total before', bt]); rec.push(['', '']); rec.push(['AFTER: proposed lifecycle', 'Records']);
  Object.keys(after).sort().forEach(function (k) { rec.push([k, after[k]]); }); var at = 0; Object.keys(after).forEach(function (k) { at += after[k]; }); rec.push(['Total after', at]); rec.push(['', '']); rec.push(['Totals match', bt === at && bt === real ? 'YES' : 'NO']);
  var rn = name + ' · reconciliation', rs = b.getSheetByName(rn); if (rs) b.deleteSheet(rs); rs = b.insertSheet(rn); rs.getRange(1, 1, rec.length, 2).setValues(rec);
  Logger.log('PREVIEW ' + JSON.stringify({ rows: out.length - 1, ambiguous: amb, mapping: sum }));
  return { rows: out.length - 1, ambiguous: amb, mapping: sum };
}

function openValidation_() { var rows = sheet_('Store', STORE).getDataRange().getValues(), b = {}; for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (v && v.hold && v.hold.queue === 'Source Validation' && !(v.validation && v.validation.done)) b[v.hold.batch] = 1; } return Object.keys(b); }
/** The only way out of Source Validation into Gloria's queue: Max or admin, with a reason. */
function validationRelease_(body, who, uname) {
  var reason = String(body.reason || '').trim(); if (reason.length < 5) return { ok: false, error: 'A reason is required.' };
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), k = 'lead:' + body.id;
  for (var i = 1; i < rows.length; i++) { if (rows[i][0] !== k) continue; var v = safeParse_(rows[i][1]); if (!v || !v.hold) return { ok: false, error: 'Not in Source Validation.' };
    var now = new Date().toISOString(), h = v.hold; v.holdHistory = (v.holdHistory || []).concat([{ released: now, by: uname, role: who.role, reason: reason, hold: h }]); delete v.hold;
    if (body.toGloria) { v.stages = (v.stages || []).concat([{ stage: 'Gloria Review', at: now, by: uname, role: who.role, reason: reason }]); v.stage = 'Gloria Review'; }
    st.getRange(i + 1, 2, 1, 3).setValues([[JSON.stringify(v), uname, Date.now()]]);
    sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', 'source validation release', k + ' · ' + (v.name || '') + (body.toGloria ? ' → Gloria Review' : '') + ' · ' + reason]);
    return { ok: true, lead: v }; }
  return { ok: false, error: 'Lead not found' };
}
var QUAL_STAGES_ = { 'Gloria Validated': 1, 'Max Approval': 1, 'Outreach Approved': 1, 'Contacted': 1, 'Interested': 1, 'Sales Qualified': 1, 'Activated': 1 };
/** Source-level quality: discovery counts from Runs, outcomes from the records themselves. */
function sourceReport_() {
  var R = {}, key = function (src, preset) { var k = src + ' · ' + (preset || '-'); if (!R[k]) R[k] = { source: k, runs: 0, discovered: 0, added: 0, duplicates: 0, excluded: 0, records: 0, identified: 0, operators: 0, platforms: 0, unsuitable: 0, qualified: 0, held: 0 }; return R[k]; };
  lastRows_('Runs', 2000).forEach(function (r) { if (!/^(Daily schedule|Editor run|Manual)/.test(String(r[1])) || !/Wikidata|Companies House/.test(String(r[2]))) return; var o = key(r[2], r[3]); o.runs++; o.discovered += Number(r[5]) || 0; o.added += Number(r[6]) || 0; o.excluded += Number(r[7]) || 0; o.duplicates += Number(r[8]) || 0; });
  var rows = sheet_('Store', STORE).getDataRange().getValues();
  for (var i = 1; i < rows.length; i++) { if (!/^lead:/.test(rows[i][0])) continue; var v = safeParse_(rows[i][1]); if (!v || v.file !== 'Live search') continue;
    var src = /Companies House/.test(v.source || '') ? 'UK Companies House' : /Wikidata/.test(v.source || '') ? 'Wikidata' : (v.source || 'Other'); var o = key(src, v.preset); o.records++;
    var Vd = v.validation || {}, ds = v.domainSource || {};
    if (v.domain && (/registry|confirm/i.test(ds.method || '') || ds.confidence === 'High' || v.researchStatus === 'evidence')) o.identified++;
    if ((Vd.type === 'Gambling operator' && Vd.typeConfidence !== 'Low') || ((v.site || {}).licences || []).length) o.operators++;
    if (v.entityType === 'platform' || v.integration === 'PLATFORM INTEGRATION CANDIDATE' || Vd.kind === 'Platform-partner candidate') o.platforms++;
    if (Vd.outcome === 'Unsuitable' || v.stage === 'Rejected') o.unsuitable++;
    if (QUAL_STAGES_[v.stage]) o.qualified++;
    if (v.hold) o.held++; }
  var list = Object.keys(R).map(function (k) { var o = R[k]; o.duplicateRate = o.discovered ? Math.round(o.duplicates / o.discovered * 100) : 0; return o; });
  return { ok: true, at: new Date().toISOString(), sources: list, note: 'discovered/duplicates/excluded come from scheduled and manual discovery runs; the other columns are counted from the current records. "Identified" means an official website confirmed by registry number, human confirmation or research evidence. "Operators" need a licence on the website or a website-confirmed gambling business; registry codes alone do not count.' };
}
