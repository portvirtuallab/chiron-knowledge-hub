/**
 * CHIRON Knowledge Hub → Clientify bridge (Google Apps Script)
 * ------------------------------------------------------------
 * Receives the two forms of chiron-knowledge-hub.html:
 *   - "profile"  (Create your profile)
 *   - "support"  (Ask the CHIRON team)
 * and creates or updates the contact in Clientify by email, with CHIRON tags and fields.
 * Optionally keeps a copy of every submission in a Google Sheet.
 *
 * The Clientify API key NEVER goes in the web page. It lives in
 * Project settings → Script properties:
 *   CLIENTIFY_TOKEN   (required)  your Clientify API key
 *   SHEET_ID          (optional)  ID of a Google Sheet for a backup copy
 *   NOTIFY_EMAIL      (optional)  who gets support requests and "approve this teacher" emails (default: TEAM_EMAIL below)
 *   CHIRON_PINS       centre codes: one per Open Lab centre, e.g. GENOVA-7K4M2Q=Università di Genova; ECAT-9T3XWP=Institut eCAT
 *                     A teacher who registers with a centre code gets access at once. Codes under MIN_CENTRE_CODE characters are ignored.
 *   MEMBERS_FOLDER_ID (optional)  Drive folder of the members library (default below)
 *   PROGRAMME_ID      (optional)  Google Sheet with the year programme shown in "Next sessions" (default below)
 *   GOALS_EN          (automatic) English translations of the programme goals
 *   TOKEN_SECRET      (automatic) created on first login, do not share
 *
 * Members area: access = the Clientify tag "chiron". A teacher signs in with their email and a 6-digit code sent to it.
 *   Register with a centre code  → email confirmed with the 6-digit code → tags "chiron" + "open lab" added automatically.
 *   Register without one         → tag "chiron-pending"; the team gets an email with a link to approve.
 *   To give or remove access by hand: add or remove the tag "chiron" in Clientify (takes effect within 10 minutes).
 * The library is read live from the Drive folder: each subfolder is a category, each file a resource.
 * Adding a file to the folder publishes it; no code changes needed.
 * Folders named OLDS, or with "(antiguo)" or "(old)" in the name, are never shown.
 */

const CLIENTIFY_API = 'https://api.clientify.net/v1';

/* Existing Clientify tags and fields (checked 5 Nov 2026). Change names here if Valeria renames anything. */
const TAGS = {
  member:   'chiron',          // HAS ACCESS to the members library. Only added with a centre code, by approval, or by hand
  pending:  'chiron-pending',  // registered without a centre code, waiting for approval
  openLab:  'open lab',        // added when the teacher registers with a centre code
  active:   'pvl-teacher',     // "I use PVL with students this year"
  tot:      'done-pvl-tot',    // "I completed the Training of Trainers" (alternative existing tag: pvltotcompleted)
  request:  'chiron-request'   // "Ask the CHIRON team" form (new tag, created on first use)
};
const FIELDS = {
  pvlCategory:  'Port Virtual Lab Category',   // multiselect: Open Lab | Chiron
  contactType:  'Type of contact (new)',       // multiselect: ... Teacher ...
  centre:       'Center / University',          // text
  language:     'Idioma',                       // dropdown: Spanish | English | Italian | French | Portuguese
  privacy:      'I have read and accept the Privacy Policy of Escola Europea', // checkbox
  marketing:    'Willing to receive our marketing emails, surveys or polls',    // checkbox
  areas:        'CHIRON – Teaching areas',      // multiselect (new)
  directory:    'CHIRON – Show in directory',   // checkbox (new)
  topics:       'CHIRON – Topics of interest'   // text (new)
};
const MEMBERS_FOLDER_DEFAULT = '1_LNIzX8FxBup8eNVCVicJpOMuW81DfFx';   // "CHIRON – Members library"
const PROGRAMME_DEFAULT = '1w8ZLDIdiGO3HbUm-pn62oMwoIbkyIFecwZ1mEtCDJKg';        // "Programme_CHIRON_2027"
const SESSION_DAYS = 30;
const TEAM_EMAIL = 'teachers@escolaeuropea.eu';          // used when NOTIFY_EMAIL is not set
const TEAM_CC = 'international@escolaeuropea.eu';        // copy of every email to the team
const HUB_URL    = 'https://portvirtuallab.github.io/chiron-knowledge-hub/';
const WEBAPP_URL = 'https://script.google.com/macros/s/AKfycbxUzDDNqI9FAH2CP-tb1TAHmf5BAFfeHC4PLDBxN6bb6og2bjhk4MLBMTbA9q5E3kzk/exec';
const EMAIL_RE   = /^[^@\s|]+@[^@\s|]+\.[^@\s|]+$/;       // no "|": it separates the parts of signed tokens

/* Extra links that are not files in the folder (YouTube videos, big recordings). Add rows freely. */
const EXTRA_LINKS = [
  {category:'Interactive activities', title:'Dispatcher PRO: guided dispatch practice (English)', url:'https://dispatcher-pro-chiron-v2.marmonzo.chatgpt.site/en/', kind:'Web page'},
  {category:'Interactive activities', title:'Dispatcher PRO: práctica guiada (español)', url:'https://dispatcher-pro-chiron-v2.marmonzo.chatgpt.site/', kind:'Web page'}
  // {category:'Recordings', title:'…', url:'https://www.youtube.com/watch?v=…', kind:'Video'},
];

/* Library folders that teachers must not see (old versions, drafts). */
const HIDDEN_FOLDER = /^\s*olds?\s*$|\((antiguo|old)\)/i;

const LANG_MAP = {'English':'English','Español':'Spanish','Català':'Spanish','Italiano':'Italian','Português':'Portuguese','Français':'French'};

/* ============================ entry points ============================ */

function doPost(e) {
  try {
    if (e.parameter && e.parameter.approve) return approve_(e.parameter.approve);   // button on the approval page
    const d = JSON.parse(e.postData.contents || '{}');
    if (d.action === 'code')    return json_(requestCode_(d));
    if (d.action === 'verify')  return json_(verifyCode_(d));
    if (d.action === 'library') return json_(library_(d));
    if (d.action === 'programme') return json_(publicProgramme_());        // public: the sessions on the hub page
    if (d.action === 'register')  return json_(registerLink_(d));         // members only: the form of one session
    if (d.action === 'approval') return json_(approvalInfo_(d.token));   // the hub page asks who is waiting
    if (d.action === 'approve')  return json_(approveByToken_(d.token)); // someone pressed Approve on the hub page
    if (d.action)               return json_({ok:false, error:'unknown action'});
    if (d.website) return json_({ok:true});                       // honeypot: bots fill it, people don't
    if (!EMAIL_RE.test(String(d.email || '').trim())) return json_({ok:false, error:'invalid email'});
    if (!d.privacy) return json_({ok:false, error:'privacy not accepted'});

    if (d.form === 'support') { backup_(d); handleSupport_(d); return json_({ok:true}); }
    return json_(register_(d));
  } catch (err) {
    console.error(err);
    return json_({ok:false, error:'server_error'});                // details stay in the script log
  }
}

function doGet(e) {
  if (e && e.parameter && e.parameter.approve) return approvalPage_(e.parameter.approve);
  return json_({ok:true, service:'CHIRON → Clientify', version:'email-access'});
}

/* ============================ handlers ============================ */

function handleProfile_(d) {
  const pvl = [].concat(d.pvl || []);
  const cf = [
    {field: FIELDS.contactType, value: 'Teacher'},
    {field: FIELDS.centre,      value: d.centre || ''},
    {field: FIELDS.areas,       value: [].concat(d.area || []).join(',')},
    {field: FIELDS.directory,   value: !!d.dir},
    {field: FIELDS.topics,      value: d.interests || ''},
    {field: FIELDS.privacy,     value: true}
  ];
  if (d.news) cf.push({field: FIELDS.marketing, value: true});   // only ever switch ON, never overwrite an existing yes with no

  const tags = [];                                               // access tags are added later, never from what the form says
  if (pvl.includes('Active PVL user')) tags.push(TAGS.active);
  if (pvl.includes('ToT completed'))   tags.push(TAGS.tot);

  const id = upsertContact_(d, cf, tags);
  addNote_(id, 'CHIRON profile',
    `Profile from the CHIRON Knowledge Hub\n` +
    `Role: ${d.role || '-'} · Teaches at: ${d.inst || '-'}\nCountry: ${d.country || '-'}\n` +
    `Areas: ${[].concat(d.area || []).join(', ') || '-'}\nPVL: ${pvl.join(', ') || '-'}\n` +
    `Topics: ${d.interests || '-'}\nShow in directory: ${d.dir ? 'yes' : 'no'} · Newsletter: ${d.news ? 'yes' : 'no'}`);
  return id;
}

function handleSupport_(d) {
  const cf = [
    {field: FIELDS.centre,  value: d.centre || ''},
    {field: FIELDS.privacy, value: true}
  ];
  if (LANG_MAP[d.lang]) cf.push({field: FIELDS.language, value: LANG_MAP[d.lang]});
  const id = upsertContact_(d, cf, [TAGS.request]);
  const text = `Request from the CHIRON Knowledge Hub (Ask the CHIRON team)\n` +
    `Centre: ${d.centre || '-'}\nCourse: ${d.course || '-'}\nScenario: ${d.scenario || '-'}\nLanguage: ${d.lang || '-'}\n\n${d.need || ''}`;
  addNote_(id, 'CHIRON request', text);

  mailTeam_(`CHIRON request – ${d.centre || d.name}`, `${d.name} <${d.email}>\n\n${text}`, d.email);
  return id;
}

/* ============================ members area ============================ */

const CODE_MINUTES      = 15;
const MAX_CODES         = 4;     // codes sent to one email in 15 minutes
const MAX_CODES_TOTAL   = 100;   // codes sent in 1 hour, all emails together
const MAX_TRIES         = 5;     // wrong attempts before a code stops working
const MIN_CENTRE_CODE   = 6;     // shorter centre codes are ignored: they are too easy to guess
const MAX_BAD_PER_EMAIL = 5;     // wrong centre codes in 15 minutes
const MAX_BAD_TOTAL     = 40;    // wrong centre codes in 1 hour, all emails together
const MAX_TEAM_MAILS    = 40;    // emails to the team in 1 hour
const APPROVE_DAYS      = 30;

/** Centre codes: "CODE=Centre; CODE=Centre" (also separated by commas or new lines). Spaces, hyphens and capitals do not matter. */
function centreCodes_() {
  const map = {};
  String(prop_('CHIRON_PINS') || '').split(/[;,\n]+/).forEach(entry => {
    const [code, ...centre] = entry.split('=');
    const key = normCode_(code);
    if (key.length >= MIN_CENTRE_CODE) map[key] = centre.join('=').trim() || '(no centre name)';
  });
  return map;
}
const normCode_  = c => String(c || '').replace(/[\s-]+/g, '').toLowerCase();
const normEmail_ = e => String(e || '').trim().toLowerCase();

/** "Create your profile": saves the contact, then either sends the 6-digit code (valid centre code) or asks the team to approve. */
function register_(d) {
  d.email = normEmail_(d.email);
  let centre = '';
  if (normCode_(d.centrecode)) {
    const kEmail = key_('badcentre', d.email), kTotal = 'badcentre:total';
    if (count_(kEmail) >= MAX_BAD_PER_EMAIL || count_(kTotal) >= MAX_BAD_TOTAL) return {ok:false, error:'too_many'};
    const codes = centreCodes_(), c = normCode_(d.centrecode);
    if (!Object.prototype.hasOwnProperty.call(codes, c)) { bump_(kEmail, 900); bump_(kTotal, 3600); return {ok:false, error:'bad_centre_code'}; }
    centre = codes[c];
  }
  backup_(d);
  const id = handleProfile_(d);
  if (centre) {
    CacheService.getScriptCache().put(key_('reg', d.email), JSON.stringify({id:id, centre:centre}), 3600);
    const sent = sendCode_(d.email, d.name);
    return sent.ok ? {ok:true, next:'code'} : sent;
  }
  if (!isMember_(getContact_(id))) {
    addTag_(id, TAGS.pending);
    const link = HUB_URL + '#approve=' + encodeURIComponent(sign_(['approve', id, d.email, Date.now() + APPROVE_DAYS * 864e5].join('|')));
    mailTeam_(`CHIRON: approve ${d.name}?`,
      `${d.name} <${d.email}> registered in the CHIRON Knowledge Hub and is waiting for approval.\n\n` +
      `Centre: ${d.centre || '-'}\nCountry: ${d.country || '-'}\nSays their centre has Open Lab: ${[].concat(d.pvl || []).includes('Open Lab') ? 'yes' : 'no'}\n\n` +
      `To give access, open this link and press Approve (valid ${APPROVE_DAYS} days):\n${link}\n\nTo refuse, do nothing.`, d.email);
  }
  return {ok:true, next:'pending'};
}

/** Step 1 of signing in. The answer is the same whether or not the email has access, so nobody can use it to look up our contacts. */
function requestCode_(d) {
  const email = normEmail_(d.email);
  if (!EMAIL_RE.test(email)) return {ok:false, error:'bad_email'};
  const k = key_('asked', email);
  if (count_(k) >= MAX_CODES) return {ok:false, error:'too_many'};
  bump_(k, 900);
  const contact = findContactByEmail_(email);
  if (isMember_(contact) || CacheService.getScriptCache().get(key_('reg', email))) {
    const sent = sendCode_(email, contact && contact.first_name);
    if (!sent.ok) return sent;
  }
  return {ok:true};
}

function sendCode_(email, name) {
  const kOne = key_('sent', email), kAll = 'sent:total';
  if (count_(kOne) >= MAX_CODES || count_(kAll) >= MAX_CODES_TOTAL) return {ok:false, error:'too_many'};
  bump_(kOne, 900); bump_(kAll, 3600);
  const code = String(parseInt(Utilities.getUuid().slice(0, 8), 16) % 1000000).padStart(6, '0');
  CacheService.getScriptCache().put(key_('code', email), JSON.stringify({code:code, tries:0}), CODE_MINUTES * 60);
  MailApp.sendEmail({to: email, name: 'CHIRON – Port Virtual Lab', replyTo: TEAM_EMAIL,
    subject: `${code} is your CHIRON code`,
    body: `Hello${name ? ' ' + String(name).trim().split(/\s+/)[0] : ''},\n\nYour code to open the CHIRON members library is:\n\n${code}\n\n` +
          `It works for ${CODE_MINUTES} minutes. If you did not ask for it, ignore this email.\n\nThe CHIRON team\n${HUB_URL}`});
  return {ok:true};
}

/** Step 2: checks the 6-digit code. If the teacher registered with a centre code, this is when access is granted. */
function verifyCode_(d) {
  const email = normEmail_(d.email), cache = CacheService.getScriptCache(), kCode = key_('code', email), kReg = key_('reg', email);
  const lock = LockService.getScriptLock(); lock.waitLock(10000);      // one attempt at a time, so tries cannot be skipped
  try {
    const raw = cache.get(kCode);
    if (!raw) return {ok:false, error:'code_expired'};
    const rec = JSON.parse(raw);
    if (String(d.code || '').replace(/\D/g, '') !== rec.code) {
      rec.tries++;
      if (rec.tries >= MAX_TRIES) { cache.remove(kCode); return {ok:false, error:'code_expired'}; }
      cache.put(kCode, JSON.stringify(rec), CODE_MINUTES * 60);
      return {ok:false, error:'bad_code'};
    }
    cache.remove(kCode);
  } finally { lock.releaseLock(); }

  let contact;
  const reg = JSON.parse(cache.get(kReg) || 'null');
  if (reg) {
    contact = getContact_(reg.id);
    grant_(contact, reg.centre);
    cache.remove(kReg);
  } else {
    contact = findContactByEmail_(email);
    if (!isMember_(contact)) return {ok:false, error:'no_access'};
  }
  cache.put(key_('member', email), '1', 600);
  console.log(`Members sign-in: ${email}${reg ? ' (new, centre code of ' + reg.centre + ')' : ''}`);
  const exp = Date.now() + SESSION_DAYS * 864e5;
  return {ok:true, token: sign_(email + '|' + exp), name: contact.first_name || '', exp: exp};
}

/** Gives access: tag "chiron" (must work), and with a centre code also "open lab". */
function grant_(contact, centre) {
  api_('post', `/contacts/${contact.id}/tags/`, {name: TAGS.member});
  if (centre) {
    addTag_(contact.id, TAGS.openLab);
    try { api_('put', `/contacts/${contact.id}/`, {custom_fields: [{field: FIELDS.pvlCategory, value: 'Chiron,Open Lab'}]}); } catch (e) { console.warn('category', e); }
  }
  addNote_(contact.id, 'CHIRON access', centre ? `Access given automatically with the centre code of ${centre}` : 'Access approved by the CHIRON team');
  removeTag_(contact.id, TAGS.pending);
}

/* Approval link in the team's email. Opening it only shows who is waiting: access is given when someone presses the button,
   because mail scanners open links by themselves. The link opens the hub page, not this script: Google shows
   "file cannot be opened" on script links when the browser is signed in to several Google accounts. */
function readApproval_(token) {
  const p = readSigned_(token);
  if (!p || p.length !== 4 || p[0] !== 'approve' || !(Number(p[3]) > Date.now())) return null;
  return {id: p[1], email: p[2]};
}
function approvalPage_(token) {
  const a = readApproval_(token);
  if (!a) return page_('This link is not valid', '<p>It may have expired. You can still give access by adding the tag <b>chiron</b> to the contact in Clientify.</p>');
  const c = getContact_(a.id);
  const who = `<p><b>${html_((c.first_name || '') + ' ' + (c.last_name || ''))}</b><br>${html_(a.email)}</p>`;
  if (isMember_(c)) return page_('Already approved', who);
  return page_('Give access to CHIRON?', who + `<form method="post" action="${WEBAPP_URL}" target="_top"><input type="hidden" name="approve" value="${html_(token)}"><button>Approve</button></form>`);
}
function approvalInfo_(token) {
  const a = readApproval_(token);
  if (!a) return {ok:false, error:'bad_link'};
  const c = getContact_(a.id);
  return {ok:true, name:((c.first_name || '') + ' ' + (c.last_name || '')).trim(), email:a.email, approved:isMember_(c)};
}
function approveByToken_(token) {
  const a = readApproval_(token);
  if (!a) return {ok:false, error:'bad_link'};
  const c = getContact_(a.id);
  if (!isMember_(c)) {
    grant_(c, '');
    MailApp.sendEmail({to: a.email, name: 'CHIRON – Port Virtual Lab', replyTo: TEAM_EMAIL, subject: 'You now have access to the CHIRON library',
      body: `Hello${c.first_name ? ' ' + c.first_name : ''},\n\nYour access to the CHIRON members library is ready. Open the page below, press Members and write this email address. We will send you a code to sign in.\n\n${HUB_URL}\n\nThe CHIRON team`});
  }
  return {ok:true, email:a.email};
}
function approve_(token) {
  const r = approveByToken_(token);
  if (!r.ok) return page_('This link is not valid', '<p>It may have expired.</p>');
  return page_('Access given', `<p>${html_(r.email)} can now open the CHIRON library. We have sent them an email.</p>`);
}
function page_(title, body) {
  return HtmlService.createHtmlOutput(`<style>body{font:17px/1.5 system-ui,sans-serif;color:#0b2d63;max-width:520px;margin:12vh auto;padding:0 20px}button{font:inherit;font-weight:700;background:#e84e1b;color:#fff;border:0;border-radius:99px;padding:12px 28px;cursor:pointer}</style><h1>${html_(title)}</h1>${body}`)
    .setTitle('CHIRON').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
const html_ = t => String(t).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

function mailTeam_(subject, body, replyTo) {
  const k = 'team:total';
  if (count_(k) >= MAX_TEAM_MAILS) { console.warn('team mail limit', subject); return; }
  bump_(k, 3600);
  try { MailApp.sendEmail({to: prop_('NOTIFY_EMAIL') || TEAM_EMAIL, cc: TEAM_CC, replyTo: replyTo, subject: subject.replace(/\s+/g, ' ').slice(0, 200), body: body}); }
  catch (e) { console.error('team mail', e); }
}

/* Counters and cache keys. Emails are hashed so that any length works as a key. */
const key_   = (kind, email) => kind + ':' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, email));
const count_ = k => Number(CacheService.getScriptCache().get(k) || 0);
const bump_  = (k, seconds) => CacheService.getScriptCache().put(k, String(count_(k) + 1), seconds);

/** '' if the signed-in person still has access, or the error to send back. */
function noAccess_(token) {
  const email = verify_(token);
  if (!email) return 'session_expired';
  const cache = CacheService.getScriptCache(), kMember = key_('member', email);
  if (!cache.get(kMember)) {                                       // access ends within 10 minutes of removing the tag
    let member = true;                                             // if Clientify is down, people already signed in keep their access
    try { member = isMember_(findContactByEmail_(email)); } catch (e) { console.warn('Clientify unavailable, access not re-checked', e); }
    if (!member) return 'no_access';
    cache.put(kMember, '1', 600);
  }
  return '';
}
function library_(d) {
  const problem = noAccess_(d.token);
  if (problem) return {ok:false, error:problem};
  const cache = CacheService.getScriptCache();
  const hit = cache.get('library');
  if (hit) return {ok:true, items: JSON.parse(hit)};
  const root = DriveApp.getFolderById(prop_('MEMBERS_FOLDER_ID') || MEMBERS_FOLDER_DEFAULT);
  const items = [];
  const add = (f, category) => {
    const name = f.getName(), ext = (name.match(/\.([a-z0-9]+)$/i) || [,''])[1].toUpperCase();
    const item = {category: category, title: name.replace(/\.[a-z0-9]+$/i, ''), kind: kindOf_(ext, f.getMimeType()),
                  url: f.getUrl(), size: f.getSize(), updated: f.getLastUpdated().toISOString()};
    if (item.kind === 'Slides' && ext !== 'KEY') {                  // presentations are always offered as PDF: Google converts them
      item.kind = 'PDF'; item.size = 0; item.converted = true;
      item.url = 'https://docs.google.com/presentation/d/' + f.getId() + '/export/pdf';
    }
    items.push(item);
  };
  const top = root.getFiles(); while (top.hasNext()) add(top.next(), 'Library');
  const subs = root.getFolders();
  const addFolder = (s, category) => {                             // files in inner folders belong to the top folder's category
    if (HIDDEN_FOLDER.test(s.getName())) return;
    const files = s.getFiles(); while (files.hasNext()) add(files.next(), category);
    const inner = s.getFolders(); while (inner.hasNext()) addFolder(inner.next(), category);
  };
  while (subs.hasNext()) { const s = subs.next(); addFolder(s, s.getName()); }
  EXTRA_LINKS.forEach(l => {                                       // skipped when the folder already has a file with that title
    if (!items.some(i => i.category === l.category && i.title === l.title)) items.push(Object.assign({size:0, updated:''}, l));
  });
  const bare = i => i.category + '|' + i.title.replace(/^\d+\.\d+\s+/, '').toLowerCase();
  const pdfs = items.filter(i => i.kind === 'PDF' && !i.converted).map(bare);
  const list = items.filter(i => !i.converted || !pdfs.includes(bare(i)));   // the folder already has that presentation as PDF
  list.sort((a,b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title));
  cache.put('library', JSON.stringify(list), 600);                 // 10 min: new files show up within 10 minutes
  return {ok:true, items: list};
}

/* ============================ programme ============================ */

const MONTHS_ES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];

/** Reads the programme sheet. Columns are found by their heading (Mes, Fecha prevista, Sesión, Objetivo docente, Estado,
    Enlace de registro), in any order. The registration link stays here: see publicProgramme_ and registerLink_.
    Only what the page shows is sent. "Confirmado" in Estado removes the "provisional" note; "Cancelado" hides the session. */
function programme_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('programme-links');
  if (hit) return JSON.parse(hit);
  const ss = SpreadsheetApp.openById(prop_('PROGRAMME_ID') || PROGRAMME_DEFAULT), tz = ss.getSpreadsheetTimeZone();
  const rows = ss.getSheets()[0].getDataRange().getValues();
  const plain = v => String(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const head = rows.findIndex(r => r.some(c => plain(c) === 'mes') && r.some(c => plain(c) === 'sesion'));
  if (head < 0) throw new Error('programme: headings not found');
  const col = re => rows[head].findIndex(c => re.test(plain(c)));
  const cMonth = col(/^mes$/), cDate = col(/^fecha/), cTitle = col(/^sesion$/), cGoal = col(/^objetivo/), cState = col(/^estado$/), cLink = col(/^enlace/);
  const year = Number((rows.slice(0, head).join(' ').match(/CHIRON (20\d\d)/) || [])[1]) || new Date().getFullYear();
  const pad = n => String(n).padStart(2, '0');
  const readDate = v => {
    if (v instanceof Date) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
    const s = plain(v); let m = s.match(/^(\d{1,2})[\/.-](\d{1,2})(?:[\/.-](\d{4}))?$/);
    if (m && m[2] >= 1 && m[2] <= 12) return (m[3] || year) + '-' + pad(m[2]) + '-' + pad(m[1]);
    m = s.match(/(\d{1,2}) (?:de )?([a-z]+)/);
    return m && MONTHS_ES.indexOf(m[2]) >= 0 ? year + '-' + pad(MONTHS_ES.indexOf(m[2]) + 1) + '-' + pad(m[1]) : '';
  };
  const list = [], ids = {};
  let month = 0;
  rows.slice(head + 1).forEach(r => {
    month = MONTHS_ES.indexOf(plain(r[cMonth])) + 1 || month;       // merged month cells: only the first row has the name
    const title = String(r[cTitle]).trim(), state = cState < 0 ? '' : plain(r[cState]);
    if (!title || /^cancel/.test(state)) return;
    const date = cDate < 0 ? '' : readDate(r[cDate]);
    if (!date && !month) return;
    let id = plain(title).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'session';
    ids[id] = (ids[id] || 0) + 1;
    if (ids[id] > 1) id += '-' + ids[id];
    const link = cLink < 0 ? '' : (String(r[cLink]).match(/https:\/\/[^\s"'<>]+/) || [''])[0];   // a link, or the embed code that contains it
    list.push({id: id, link: link, title: title, goal: cGoal < 0 ? '' : String(r[cGoal]).trim(), date: date,
               month: date ? date.slice(0, 7) : year + '-' + pad(month), confirmed: /^confirm/.test(state)});
  });
  const goals = toEnglish_(list.map(s => s.goal));
  list.forEach((s, i) => { s.goal = goals[i]; });
  list.sort((a,b) => a.month.localeCompare(b.month) || (a.date || '9').localeCompare(b.date || '9'));
  const out = {ok:true, sessions: list};
  cache.put('programme-links', JSON.stringify(out), 600);                // 10 min: changes in the sheet show up within 10 minutes
  return out;
}
/** What anyone can see: whether registration is open, never the link. */
function publicProgramme_() {
  return {ok:true, sessions: programme_().sessions.map(s => ({id: s.id, title: s.title, goal: s.goal, date: s.date, month: s.month,
    confirmed: s.confirmed, open: !!s.link}))};
}
/** The registration form of one session, only for people signed in with access. */
function registerLink_(d) {
  const problem = noAccess_(d.token);
  if (problem) return {ok:false, error:problem};
  const s = programme_().sessions.find(x => x.id === d.id);
  return s && s.link ? {ok:true, link: s.link} : {ok:false, error:'not_open'};
}
/** The sheet is written in Spanish and the page is in English. One sentence at a time (together, Google can merge two of them).
    Translations are kept in the script property GOALS_EN, so each sentence is translated once. If it fails, the Spanish text is shown. */
function toEnglish_(texts) {
  const props = PropertiesService.getScriptProperties();
  let old = {};
  try { old = JSON.parse(props.getProperty('GOALS_EN') || '{}'); } catch (e) {}
  const now = {};
  const out = texts.map(s => {
    if (!s) return '';
    try { return now[s] = old[s] || LanguageApp.translate(s, 'es', 'en').trim() || s; }
    catch (e) { console.warn('translate', e); return s; }
  });
  const json = JSON.stringify(now);
  if (json !== JSON.stringify(old)) try { props.setProperty('GOALS_EN', json); } catch (e) { console.warn('GOALS_EN', e); }
  return out;
}

function kindOf_(ext, mime) {
  if (/^video\//.test(mime) || ['MP4','MOV'].includes(ext)) return 'Video';
  if (['PPTX','PPT','KEY'].includes(ext) || /presentation/.test(mime)) return 'Slides';
  if (ext === 'PDF') return 'PDF';
  if (['DOCX','DOC'].includes(ext) || /document/.test(mime)) return 'Document';
  if (['XLSX','XLS','CSV'].includes(ext) || /spreadsheet/.test(mime)) return 'Spreadsheet';
  if (ext === 'HTML') return 'Web page';
  return ext || 'File';
}

function secret_() {
  const props = PropertiesService.getScriptProperties();
  let s = props.getProperty('TOKEN_SECRET');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); props.setProperty('TOKEN_SECRET', s); }
  return s;
}
function sign_(payload) {
  const sig = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret_()));
  return Utilities.base64EncodeWebSafe(payload) + '.' + sig;
}
/** Parts of a signed token, or null if the signature is wrong. */
function readSigned_(token) {
  try {
    const [p, sig] = String(token || '').split('.');
    const payload = Utilities.newBlob(Utilities.base64DecodeWebSafe(p)).getDataAsString();
    const good = Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(payload, secret_()));
    return sig === good ? payload.split('|') : null;
  } catch (e) { return null; }
}
function verify_(token) {
  const p = readSigned_(token);
  return p && p.length === 2 && Number(p[1]) > Date.now() ? p[0] : null;
}

/* ============================ Clientify ============================ */

function upsertContact_(d, customFields, tags) {
  const email = String(d.email).trim().toLowerCase();
  const [first, ...rest] = String(d.name || '').trim().split(/\s+/);
  const existing = findContactByEmail_(email);
  const body = {custom_fields: customFields
    .filter(f => f.value !== '' && f.value !== undefined)
    .map(f => ({field: f.field, value: typeof f.value === 'boolean' ? (f.value ? 'True' : 'False') : String(f.value)}))};

  let id;
  if (existing) {
    id = existing.id;
    api_('put', `/contacts/${id}/`, body);                        // never overwrites name or email of an existing contact
  } else {
    const created = api_('post', '/contacts/', Object.assign(body, {
      first_name: first || email, last_name: rest.join(' '),
      email: email,
      contact_source: 'CHIRON Knowledge Hub'
    }));
    id = created.id;
  }
  tags.forEach(t => addTag_(id, t));
  return id;
}

/** The contact with this email. If there are duplicates, the one with access. */
function findContactByEmail_(email) {
  const r = api_('get', '/contacts/?query=' + encodeURIComponent(email));
  const list = ((r && r.results) || []).filter(c => (c.emails || []).some(x => String(x.email).toLowerCase() === email));
  return list.find(c => Array.isArray(c.tags) && isMember_(c)) || list[0] || null;
}
const getContact_ = id => api_('get', `/contacts/${id}/`);
const tagName_ = t => String(t && t.name !== undefined ? t.name : t).trim().toLowerCase();
function isMember_(contact) {
  if (!contact) return false;
  const tags = Array.isArray(contact.tags) ? contact.tags : (getContact_(contact.id).tags || []);
  return tags.some(t => tagName_(t) === TAGS.member);
}
function addTag_(id, name) {
  try { api_('post', `/contacts/${id}/tags/`, {name: name}); } catch (e) { console.warn('tag', name, e); }
}
function removeTag_(id, name) {                                    // tidy-up only: access does not depend on it
  try {
    const r = api_('get', `/contacts/${id}/tags/`), list = Array.isArray(r) ? r : (r.results || []);
    const t = list.find(x => tagName_(x) === name);
    if (t) api_('delete', `/contacts/${id}/tags/${t.id}/`);
  } catch (e) { console.warn('remove tag', name, e); }
}

function addNote_(id, title, text) {
  try { api_('post', `/contacts/${id}/note/`, {name: title, comment: text}); }
  catch (e) { console.warn('note', e); }
}

function api_(method, path, payload) {
  const token = prop_('CLIENTIFY_TOKEN');
  if (!token) throw new Error('CLIENTIFY_TOKEN is missing in Script properties');
  const opts = {method: method, muteHttpExceptions: true, contentType: 'application/json',
                headers: {Authorization: 'Token ' + token, Accept: 'application/json'}};
  if (payload) opts.payload = JSON.stringify(payload);
  const res = UrlFetchApp.fetch(CLIENTIFY_API + path, opts);
  const code = res.getResponseCode(), txt = res.getContentText();
  if (code >= 300) throw new Error(`Clientify ${method.toUpperCase()} ${path} → ${code}: ${txt.slice(0, 300)}`);
  return txt ? JSON.parse(txt) : {};
}

/* ============================ helpers ============================ */

function backup_(d) {
  const id = prop_('SHEET_ID'); if (!id) return;
  const sh = SpreadsheetApp.openById(id).getSheets()[0];
  if (sh.getLastRow() === 0) sh.appendRow(['Date','Form','Name','Email','Centre','Country','Role','Teaches at','Areas','PVL','Topics','Directory','Newsletter','Course','Scenario','Language','Need']);
  sh.appendRow([new Date(), d.form, d.name, d.email, d.centre, d.country, d.role, d.inst,
    [].concat(d.area || []).join(', '), [].concat(d.pvl || []).join(', '), d.interests,
    d.dir ? 'yes' : '', d.news ? 'yes' : '', d.course, d.scenario, d.lang, d.need]);
}
const prop_ = k => PropertiesService.getScriptProperties().getProperty(k);
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/* ============================ tests (run from the editor) ============================ */

/** Step 1: checks the token works. Run it and look at the log. */
function testConnection() {
  const r = api_('get', '/contacts/?query=international@escolaeuropea.eu');
  console.log('OK. Contacts found for your own email: ' + ((r && r.count) || 0));
}

/** Step 3: checks who would have access and what the library shows. Sends nothing and changes nothing. */
function testAccess() {
  const codes = centreCodes_();
  console.log('Centre codes: ' + Object.keys(codes).length + ' (' + Object.values(codes).join(', ') + ')');
  console.log('Team emails go to: ' + (prop_('NOTIFY_EMAIL') || TEAM_EMAIL) + ', cc ' + TEAM_CC + ' · emails left today: ' + MailApp.getRemainingDailyQuota());
  const email = 'international@escolaeuropea.eu';
  console.log(email + ' has access: ' + isMember_(findContactByEmail_(email)));
  CacheService.getScriptCache().remove('library');
  CacheService.getScriptCache().put(key_('member', email), '1', 60);
  const r = library_({token: sign_(email + '|' + (Date.now() + 60000))});
  CacheService.getScriptCache().remove('programme-links');
  console.log(programme_().sessions.map(s => `${s.date || s.month} | ${s.confirmed ? 'confirmed' : 'provisional'} | ${s.title} | ${s.goal} | ${s.link ? 'registration open' : 'coming soon'}`).join('\n'));
  console.log(r.ok ? r.items.map(i => `${i.category} | ${i.kind} | ${i.title}`).join('\n') : r.error);
}

/** Step 2: creates/updates ONE test contact. Check it in Clientify, then delete it there. */
function testProfile() {
  const id = handleProfile_({form:'profile', name:'Test CHIRON', email:'test.chiron+demo@escolaeuropea.eu',
    centre:'Escola Europea (TEST)', country:'Spain', role:'Teacher', inst:'Vocational training (VET)',
    area:['Maritime','Customs'], pvl:['Open Lab','Active PVL user'], interests:'debrief, assessment',
    dir:true, news:false, privacy:true});
  console.log('Test contact id: ' + id);
}
