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
  if (body.action === 'qstatus') { var q = qcfg_(); return out_({ ok: true, open: !!q.approved, reply: q.approved ? (q.reply || '') : '', privacy: q.approved ? (q.privacy || '') : '' }); }
  if (body.action === 'apply') { if (!qcfg_().approved) return out_({ ok: false, error: 'This questionnaire is not open yet.' }); return out_(apply_(body.form || {})); }
  const who = auth_(body);
  if (!who) return out_({ ok: false, error: 'unauthorised' });
  const uname = who.name;
  switch (body.action) {
    case 'ping': return out_({ ok: true, sheet: book_().getName(), now: Date.now(), user: who, version: 2, env: env_() });
    case 'pull': return out_(pull_(Number(body.since) || 0));
    case 'push': return out_(push_(uname, body.items || [], who));
    case 'research': return out_(research_(uname, body));
    case 'runs': return out_({ ok: true, runs: runs_(60), connectors: connectors_() });
    case 'discover':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can start discovery.' });
      return out_(runDiscovery_('Manual · ' + uname));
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
  var props = PropertiesService.getScriptProperties();
  var key = String(body.key || '');
  if (!key) return null;
  var u = users_()[hash_(key)];
  return u ? { name: u.name, role: u.role } : null;
}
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
  var st = v.researchStatus;
  if (!st) return !v.lastResearched || !!v.researchAttempt; // never researched, or an old run that hung
  if (st === 'temp-fail') return !v.nextResearch || Date.parse(v.nextResearch) <= now;
  if ((st === 'evidence' || st === 'no-evidence') && !(v.site && v.site.opp)) return true; // one-time refresh: researched before payment signals existed
  if (st === 'evidence' || st === 'no-evidence') return v.lastChecked && (now - Date.parse(v.lastChecked)) > rcfg_('RECHECK_DAYS', 30) * 864e5;
  return false;
}
function researchPri_(v) {
  var c = v.category || '', o = v.opp || {}, w = (v.site || {}).opp || {};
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
    if (researchDue_(v, now)) todo.push({ row: i + 1, v: v, pri: researchPri_(v) });
  }
  todo.sort(function (a, b) { return a.pri - b.pri; });
  var batch = rcfg_('RESEARCH_BATCH', 5), budget = rcfg_('RESEARCH_BUDGET_S', 150) * 1000, t0 = Date.now();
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
      if (w) { applySite_(r, w); r.researchTries = 0; delete r.nextResearch; }
      else { r.lastResearched = today; r.evidence.push({ field: 'website', claim: note, label: 'UNKNOWN', url: 'https://' + r.domain + '/', date: today, source: 'website' }); }
      if (status === 'no-evidence') r.evidence.push({ field: 'website', claim: 'Website reachable, but it names no licences, payment methods, crypto or platforms', label: 'UNKNOWN', url: 'https://' + r.domain + '/', date: today, source: 'website' });
      classify_(r); opportunity_(r);
      stats[status]++; done++; save(t);
    };
  for (var s0 = 0; s0 < Math.min(todo.length, n) && Date.now() - t0 < budget; s0 += batch) {
    var B = todo.slice(s0, Math.min(s0 + batch, n, todo.length));
    B.forEach(function (t) { t.v.researchAttempt = today; save(t); }); // marked first: a hang can't block the next run
    var robots = fetchAllSafe_(B.map(function (t) { return 'https://' + t.v.domain + '/robots.txt'; }));
    var go = [];
    B.forEach(function (t, j) { var rb = robots[j]; if (rb && !rb.error && rb.getResponseCode() === 200 && robotsBlocked_(rb.getContentText())) finish_(t, 'blocked', null, 'This site asks automated tools not to read it (robots.txt). Not checked.'); else go.push(t); });
    var pages = go.length ? fetchAllSafe_(go.map(function (t) { return 'https://' + t.v.domain + '/'; })) : [];
    go.forEach(function (t, j) {
      var r = pages[j];
      if (!r || r.error) { var msg = r && r.error || 'no response'; finish_(t, /dns|address unavailable|not found|invalid/i.test(msg) ? 'unreachable' : 'temp-fail', null, 'Website did not respond: ' + msg.slice(0, 100)); return; }
      var code = r.getResponseCode();
      if (code === 401 || code === 403) { finish_(t, 'blocked', null, 'The website refused automated access (HTTP ' + code + '). Not bypassed; check it by hand.'); return; }
      if (code === 404 || code === 410) { finish_(t, 'unreachable', null, 'The website returned HTTP ' + code + '.'); return; }
      if (code === 429 || code >= 500) { finish_(t, 'temp-fail', null, 'The website is temporarily unavailable (HTTP ' + code + ').'); return; }
      var html = r.getContentText().slice(0, 600000);
      if (/captcha|cf-challenge|are you a robot/i.test(html) && html.length < 20000) { finish_(t, 'blocked', null, 'The site shows a bot check. Not bypassed; check it by hand.'); return; }
      var w = parseSite_(t.v.domain, html, 'https://' + t.v.domain);
      if (t.v.site && t.v.site.hash === w.hash && t.v.site.opp) { t.v.lastChecked = today; t.v.researchStatus = t.v.researchStatus || 'evidence'; delete t.v.researchAttempt; stats.unchanged++; save(t); done++; return; }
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
function hourlyResearch(e) { var tg = e && e.triggerUid ? 'Hourly research' : 'Editor run'; researchBatch_(tg, rcfg_('RESEARCH_PER_RUN', 30)); if (PropertiesService.getScriptProperties().getProperty('RECOVERY_UNATTENDED') === 'on') recoverWebsites_(tg + ' · recovery', rcfg_('RECOVERY_PER_RUN', 15)); }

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
    var added = 0, excl = 0, dup = 0;
    (res || []).forEach(function (r) {
      var c = String(r.country || '').toLowerCase();
      if (c === 'united states' || c === 'united states of america' || OFAC_.indexOf(c) >= 0 || (compOn && COMP_RX_.test([r.name, r.industry, r.domain].join(' ')))) { excl++; return; }
      var nn = norm_(r.name), dd = dom_(r.domain);
      if (!nn || names[nn] || (dd && doms[dd])) { dup++; return; }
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
      classify_(rec); opportunity_(rec); newLeads.push(rec); added++;
    });
    summary.found += (res || []).length; summary.added += added; summary.excluded += excl; summary.duplicates += dup;
    if (!res) summary.failures.push(src + '/' + preset + ': ' + err);
    runs.appendRow([new Date().toISOString(), trigger, src === 'ch' ? 'UK Companies House' : 'Wikidata', preset, res ? 'OK' : (/NOT CONNECTED/.test(err) ? 'NOT CONNECTED' : 'FAILED'), (res || []).length, added, excl, dup, err, Math.round((Date.now() - t0) / 1000)]);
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
function recoverWebsites_(trigger, n) {
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), todo = [], today = new Date().toISOString().slice(0, 10), t0 = Date.now();
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]);
    if (!v || v.domain || v.file !== 'Live search' || (v.recovery && v.recovery.at)) continue;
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
  sheet_('Runs', RUNS).appendRow([new Date().toISOString(), trigger, 'Website recovery', '', 'OK', done, stats.assigned, 0, 0, 'assigned ' + stats.assigned + ', needs review ' + stats.review + ', none found ' + stats.none, Math.round((Date.now() - t0) / 1000)]);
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
function supIndex_(rows) {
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
function dice_(a, b) { var bg = function (t) { t = t.replace(/ /g, ''); var m = {}, n = 0; for (var i = 0; i < t.length - 1; i++) { var k = t.slice(i, i + 2); m[k] = (m[k] || 0) + 1; n++; } return [m, Math.max(1, n)]; };
  var A = bg(a), B = bg(b), o = 0; for (var k in A[0]) o += Math.min(A[0][k], B[0][k] || 0); return 2 * o / (A[1] + B[1]); }
/** Returns the suppression to apply to a record, or null when it does not match any historical contact. */
function suppressionFor_(v, ix) {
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
  var st = sheet_('Store', STORE), rows = st.getDataRange().getValues(), ix = supIndex_(rows), n = 0, hist = 0;
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]); if (!v) continue;
    if (isSupSource_(v)) { hist++; if (!v.suppression) { v.suppression = suppressionFor_(v, ix); st.getRange(i + 1, 2).setValue(JSON.stringify(v)); n++; } continue; }
    if (v.suppression) continue;
    var sp = suppressionFor_(v, ix);
    if (sp) { v.suppression = sp; st.getRange(i + 1, 2).setValue(JSON.stringify(v)); n++; }
  }
  var cfg = { imported: hist > 0, historicalRecords: hist, screenedAt: new Date().toISOString(), by: uname };
  setStore_('cfg:screening', cfg, uname);
  sheet_('Activity', ACTIVITY).appendRow([new Date(), uname, 'screen', 'historical contacts: ' + hist + ' · newly suppressed: ' + n]);
  return { ok: true, historical: hist, newlySuppressed: n, cfg: cfg };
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
    r.suppression = { suppressed: !!suppress, status: suppress ? body.status : prev.status, reason: suppress ? reason : prev.reason, source: prev.source || 'Manual', date: prev.date || now.slice(0, 10), reviewer: uname, reviewedAt: now, releaseReason: suppress ? '' : reason, matchedTo: prev.matchedTo, match: prev.match, history: h };
    st.getRange(row, 1, 1, 4).setValues([[k, JSON.stringify(r), uname, Date.now()]]);
    sheet_('Activity', ACTIVITY).appendRow([new Date(), uname + ' (' + who.role + ')', suppress ? 'suppress' : 'release suppression', k + ' · ' + (r.name || '') + ' · status: ' + (r.suppression.status || '') + ' · reason: ' + reason]);
    return { ok: true, lead: r };
  } finally { lock.releaseLock(); }
}
