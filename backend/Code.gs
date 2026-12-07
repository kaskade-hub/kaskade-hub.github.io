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
  return out_({ ok: true, service: 'Kaskade Hub team sync' });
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
    case 'ping': return out_({ ok: true, sheet: book_().getName(), now: Date.now(), user: who, version: 2 });
    case 'pull': return out_(pull_(Number(body.since) || 0));
    case 'push': return out_(push_(uname, body.items || [], who));
    case 'research': return out_(research_(uname, body));
    case 'runs': return out_({ ok: true, runs: runs_(60), connectors: connectors_() });
    case 'discover':
      if (who.role !== 'admin' && who.role !== 'max') return out_({ ok: false, error: 'Only Max or an administrator can start discovery.' });
      return out_(runDiscovery_('Manual · ' + uname));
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
    let saved = 0;
    var rejected = [], audit = [];
    items.slice(0, MAX_ITEMS).forEach(function (it) {
      const k = String(it.k || '').slice(0, 200);
      if (!/^(q|lead|cfg):/.test(k)) return;
      const val = JSON.stringify(it.v === undefined ? null : it.v);
      if (val.length > MAX_VALUE) { rejected.push(k + ': too large'); return; }
      if (k === 'cfg:questionnaire' && who.role !== 'max' && who.role !== 'admin') { rejected.push(k + ': only Max can approve the questionnaire'); return; }
      if (/^cfg:(email|imports|review)$/.test(k) && who.role !== 'admin') { rejected.push(k + ': administrator only'); return; }
      if (/^q:/.test(k) && who.role === 'gloria' && !/^q:gloria:/.test(k)) { rejected.push(k + ': Gloria can only save her own merchant validation forms'); return; }
      if (/^lead:/.test(k)) {
        var prev = index[k] ? safeParse_(rows[index[k] - 1][1]) : null;
        var why = stageCheck_(prev, it.v, who);
        if (why) { rejected.push(k + ': ' + why); return; }
        var ps = prev && prev.stage, ns = it.v && it.v.stage;
        if (ns && ns !== ps) audit.push([new Date(), user + ' (' + who.role + ')', 'stage', k + ' · ' + (it.v.name || '') + ' · ' + (ps || 'new') + ' → ' + ns]);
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
  const id = SHEET_ID || PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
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
const CH_SIC = { igaming: '92000', forex: '66120', gaming: '58210,62012', crypto: '66190', payments: '66190' };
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
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const title = ((html.match(/<title[^>]*>([^<]{0,140})/i) || [])[1] || '').trim();
  const desc = ((html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,300})/i) || html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']{0,300})/i) || [])[1] || '').trim();
  const find = function (list) { return list.filter(function (x) { return new RegExp('\\b' + x[1] + '\\b', 'i').test(text); }).map(function (x) { return x[0]; }); };
  return [{
    domain: d, title: title, src: 'Website check',
    payments: find([['Visa', 'visa'], ['Mastercard', 'mastercard'], ['Skrill', 'skrill'], ['Neteller', 'neteller'], ['PayPal', 'paypal'], ['Apple Pay', 'apple pay'], ['Google Pay', 'google pay'], ['Bank transfer', 'bank transfer|wire transfer'], ['Paysafecard', 'paysafecard'], ['Trustly', 'trustly'], ['PIX', 'pix'], ['UPI', 'upi'], ['GCash', 'gcash']]),
    crypto: find([['Bitcoin', 'bitcoin|btc'], ['USDT', 'usdt|tether'], ['USDC', 'usdc'], ['Ethereum', 'ethereum'], ['Crypto', 'crypto|cryptocurrency']]),
    licences: find([['Malta (MGA)', 'mga|malta gaming authority'], ['Curaçao', 'cura[cç]ao|gaming curacao'], ['UK Gambling Commission', 'gambling commission'], ['Isle of Man', 'isle of man'], ['Kahnawake', 'kahnawake'], ['Anjouan', 'anjouan'], ['CySEC', 'cysec'], ['FCA', 'financial conduct authority|fca'], ['ASIC', 'asic'], ['FSCA', 'fsca'], ['FSA Seychelles', 'seychelles'], ['Vanuatu (VFSC)', 'vfsc|vanuatu']]),
    signals: find([['Mentions payment problems', 'payment issues|withdrawal delays|deposit problems'], ['Hiring', 'careers|we.?re hiring|join our team'], ['Affiliate program', 'affiliate'], ['Multi-currency', 'multi.?currency|currencies']]),
    platforms: find([['API', 'api'], ['White label', 'white.?label'], ['Platform provider', 'platform provider|turnkey|b2b platform'], ['SoftSwiss', 'softswiss'], ['EveryMatrix', 'everymatrix'], ['Pragmatic Play', 'pragmatic play'], ['Evolution', 'evolution gaming'], ['MetaTrader', 'metatrader|mt4|mt5'], ['cTrader', 'ctrader'], ['B2Broker', 'b2broker']]),
    usCustomers: /\b(united states|usa)\b/i.test(text),
    description: desc, url: r.getHeaders && (base + '/'), checked: new Date().toISOString().slice(0, 10),
    note: 'Homepage read once, politely. Keywords only; no personal data kept.'
  }];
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
  var pa = prev && prev.max && prev.max.approval, na = next.max && next.max.approval;
  if (na && na !== pa && who.role !== 'max' && who.role !== 'admin') return 'only Max can record his approval';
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
function hourlyResearch(e) { researchBatch_(e && e.triggerUid ? 'Hourly research' : 'Editor run', 8); }
/** Reads the homepages of leads not yet researched (Tier A first). Each lead is saved as soon as it's done. */
function researchBatch_(trigger, n) {
  var store = sheet_('Store', STORE), rows = store.getDataRange().getValues(), todo = [];
  for (var i = 1; i < rows.length; i++) {
    if (!/^lead:/.test(rows[i][0])) continue;
    var v = safeParse_(rows[i][1]);
    if (!v || !v.domain || v.lastResearched || v.researchAttempt || v.file !== 'Live search') continue;
    todo.push({ row: i + 1, v: v, pri: /igaming|forex/.test(v.preset || '') ? 0 : 1 });
  }
  todo.sort(function (a, b) { return a.pri - b.pri; });
  var t0 = Date.now(), done = 0, failed = 0, today = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  for (var k = 0; k < todo.length && done + failed < n; k++) {
    if (Date.now() - t0 > 240000) break;
    var r = todo[k].v; r.evidence = r.evidence || [];
    r.researchAttempt = today; // marked first, so a site that hangs can't block the next run
    store.getRange(todo[k].row, 1, 1, 4).setValues([['lead:' + r.id, JSON.stringify(r), trigger, Date.now()]]);
    try { applySite_(r, site_(r.domain)[0]); done++; } catch (e) { r.lastResearched = today; r.evidence.push({ field: 'website', claim: 'Website check failed or timed out: ' + String(e.message || e).slice(0, 120), label: 'UNKNOWN', url: 'https://' + r.domain, date: today }); failed++; }
    store.getRange(todo[k].row, 1, 1, 4).setValues([['lead:' + r.id, JSON.stringify(r), trigger, Date.now()]]);
  }
  sheet_('Runs', RUNS).appendRow([new Date().toISOString(), trigger, 'Website research', '', failed && !done ? 'FAILED' : 'OK', done + failed, done, 0, 0, failed ? failed + ' site(s) unreachable or blocked' : '', Math.round((Date.now() - t0) / 1000)]);
  return { ok: true, researched: done, failed: failed, remaining: Math.max(0, todo.length - done - failed) };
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
      newLeads.push(rec); added++;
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
  if (w.blocked) { r.evidence.push({ field: 'website', claim: w.note, label: 'UNKNOWN', url: u, date: d }); return; }
  r.site = w;
  if (w.title || w.description) r.evidence.push({ field: 'business', claim: 'Website describes itself as: ' + (w.title + (w.description ? ' — ' + w.description : '')).slice(0, 260), label: 'CREDIBLE INDICATION', url: u, date: d });
  if (w.licences && w.licences.length) r.evidence.push({ field: 'legitimacy', claim: 'Licences named on the website: ' + w.licences.join(', ') + ' (not checked against the regulator)', label: 'CREDIBLE INDICATION', url: u, date: d });
  if (w.crypto && w.crypto.length) r.evidence.push({ field: 'product', claim: 'Website mentions ' + w.crypto.join(', '), label: 'CREDIBLE INDICATION', url: u, date: d });
  if (w.payments && w.payments.length) r.evidence.push({ field: 'need', claim: 'Payment methods named: ' + w.payments.join(', '), label: 'CREDIBLE INDICATION', url: u, date: d });
  if (w.platforms && w.platforms.length) r.evidence.push({ field: 'integration', claim: 'Platform/API terms on website: ' + w.platforms.join(', '), label: 'INFERENCE', url: u, date: d });
  (w.signals || []).forEach(function (sg) { r.evidence.push({ field: /payment/i.test(sg) ? 'need' : 'signal', claim: sg, label: 'INFERENCE', url: u, date: d }); });
  if (w.usCustomers) r.evidence.push({ field: 'eligibility', claim: 'Website mentions the United States: check whether US customers are served (flag for Max/compliance; not a rejection)', label: 'INFERENCE', url: u, date: d });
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
