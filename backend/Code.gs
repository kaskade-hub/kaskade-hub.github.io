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
  props.setProperty('SHEET_ID', book_().getId()); // remembered, so pasting a new version keeps the link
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
    case 'research': return out_(research_(String(body.user || 'Unknown').slice(0, 40), body));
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
const CH_SIC = { igaming: '92000', forex: '66120,64999', gaming: '58210,62012', crypto: '66190', payments: '66190,64999' };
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
  const find = function (list) { return list.filter(function (x) { return new RegExp('\\b' + x[1] + '\\b', 'i').test(text); }).map(function (x) { return x[0]; }); };
  return [{
    domain: d, title: title, src: 'Website check',
    payments: find([['Visa', 'visa'], ['Mastercard', 'mastercard'], ['Skrill', 'skrill'], ['Neteller', 'neteller'], ['PayPal', 'paypal'], ['Apple Pay', 'apple pay'], ['Google Pay', 'google pay'], ['Bank transfer', 'bank transfer|wire transfer'], ['Paysafecard', 'paysafecard'], ['Trustly', 'trustly'], ['PIX', 'pix'], ['UPI', 'upi'], ['GCash', 'gcash']]),
    crypto: find([['Bitcoin', 'bitcoin|btc'], ['USDT', 'usdt|tether'], ['USDC', 'usdc'], ['Ethereum', 'ethereum'], ['Crypto', 'crypto|cryptocurrency']]),
    licences: find([['Malta (MGA)', 'mga|malta gaming authority'], ['Curaçao', 'cura[cç]ao|gaming curacao'], ['UK Gambling Commission', 'gambling commission'], ['Isle of Man', 'isle of man'], ['Kahnawake', 'kahnawake'], ['Anjouan', 'anjouan'], ['CySEC', 'cysec'], ['FCA', 'financial conduct authority|fca'], ['ASIC', 'asic'], ['FSCA', 'fsca'], ['FSA Seychelles', 'seychelles'], ['Vanuatu (VFSC)', 'vfsc|vanuatu']]),
    signals: find([['Mentions payment problems', 'payment issues|withdrawal delays|deposit problems'], ['Hiring', 'careers|we.?re hiring|join our team'], ['Affiliate program', 'affiliate'], ['Multi-currency', 'multi.?currency|currencies']]),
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
