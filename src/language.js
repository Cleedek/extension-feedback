// "My language was missing" on the page after removing an extension (bye.js), and what happens next.
// Snap Translate asks the same about the language of the text in the picture ("It couldn't read text in
// the language I need"): its free Quick translator can't read every alphabet yet.
// Each answer is kept (which language, plus an email only if they left one) so the dashboard shows which
// languages people miss most. When Filip marks one released, everyone who left an email for it gets one
// short email in the language they saw the page in, and their address is deleted.

import { EXTENSIONS, clean } from './shared.js';
import { versionNum } from './report.js';
import { LANG } from './language-strings.js';

// The chips: the most spoken languages (Ethnologue 2026, all speakers) that Subtitle Overlay doesn't have yet,
// in that order, each named in itself. Left out: Hebrew (Filip's decision), Arabic and Chinese varieties
// (Arabic and Chinese cover their subtitles) and Nigerian Pidgin (hardly any written subtitles).
// Russian left the list with 1.2.1, which has it.
export const MISSING = [
  ['ur', 'اردو'], ['mr', 'मराठी'], ['te', 'తెలుగు'],
  ['sw', 'Kiswahili'], ['ha', 'Hausa'], ['pa', 'ਪੰਜਾਬੀ'], ['ta', 'தமிழ்'],
  ['am', 'አማርኛ'], ['jv', 'Basa Jawa'], ['gu', 'ગુજરાતી'], ['kn', 'ಕನ್ನಡ'], ['yo', 'Yorùbá'],
];
// Languages each extension already has, as the first part of a browser code. The page never preselects
// these, nor Hebrew. Subtitle Overlay: lib/settings.js LANGUAGES (its interface has the same ones).
export const HAVE = {
  'subtitle-overlay': ['vi', 'cs', 'en', 'sk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'hu', 'uk', 'nl', 'sv', 'da', 'no', 'nb', 'nn',
    'fi', 'el', 'tr', 'ro', 'hr', 'zh', 'ja', 'ko', 'th', 'id', 'ms', 'tl', 'fil', 'hi', 'bn', 'ar', 'fa', 'prs', 'he', 'iw',
    'ru', 'bg', 'sr', 'ca', 'sl', 'lt', 'lv', 'et'],
};
// Where the email's "Install it again" leads.
export const STORE = {
  'subtitle-overlay': 'https://chromewebstore.google.com/detail/subtitle-overlay/kfiihdconjdcclppmdhopeejkbmkkalo',
  'snap-translate': 'https://chromewebstore.google.com/detail/snap-translate/pdahepnkecgdmkflhciplolgmbaaedhi',
};
// Snap Translate's chips: languages people often meet in pictures that Quick can't read yet
// (not in SNAP_QUICK_READS, its lib/settings.js). The AI translators read them all already.
// Japanese and Chinese left the list: Quick reads them since 1.3.1.
export const READ_MISSING = [
  ['ko', '한국어'], ['ru', 'Русский'], ['uk', 'Українська'],
  ['th', 'ไทย'], ['ar', 'العربية'], ['hi', 'हिन्दी'],
];
// Per extension: the reason's key in the list (bye.js), its chips, whether the browser's own language is
// preselected (yes for the interface language, no for the language in a picture, which is usually foreign),
// and which texts in language-strings.js it uses for the reason, the card's title and the email's body.
export const ASK = {
  'subtitle-overlay': { reason: 'language', chips: MISSING, preselect: true, label: 'reason', title: 'promiseTitle', body: 'body' },
  'snap-translate': { reason: 'readLang', chips: READ_MISSING, preselect: false, label: 'readReason', title: 'readPromiseTitle', body: 'bodyRead' },
};
export const OTHER = 'other';
export const MAX_TYPED = 60;
// Emails sent per click on the dashboard, to stay well under a Worker's limit on outgoing calls.
// More waiting? The button says so and another click sends the next ones.
const PER_CLICK = 40;

// A page language has this reason only when all its texts are translated.
const KEYS = ['reason', 'readReason', 'which', 'other', 'otherPlaceholder', 'promiseTitle', 'readPromiseTitle', 'promiseText', 'sentLang'];
const MAIL_KEYS = ['subject', 'hello', 'body', 'bodyRead', 'cta', 'thanks', 'foot'];
export const langDone = (code) => !!LANG[code] && KEYS.every((k) => LANG[code][k]) && MAIL_KEYS.every((k) => LANG[code].mail?.[k]);

// What was picked on the page: a chip, or "Another language" with what they typed. Null when nothing usable.
export function pickedLanguage(data, ext) {
  if ((ASK[ext]?.chips || []).some(([code]) => code === data?.language)) return { key: data.language, typed: '' };
  if (data?.language !== OTHER) return null;
  const typed = clean(data?.languageOther, MAX_TYPED).replace(/\s+/g, ' ');
  return typed ? { key: `${OTHER}:${typed.toLowerCase()}`, typed } : null;
}

// The language's name in English, for Filip's email and the dashboard.
export function englishName(key, typed) {
  if (key.startsWith(`${OTHER}:`)) return `"${typed || key.slice(OTHER.length + 1)}" (typed)`;
  return `${nameIn('en', key)} (${key})`;
}

// The language's name in another language ("perština" in Czech), or the code if the runtime can't say.
function nameIn(locale, code) {
  try { return new Intl.DisplayNames([locale, 'en'], { type: 'language' }).of(code) || code; }
  catch { return code; }
}

export async function saveLanguage(env, { ext, picked, pageLang, email, version }, now = Date.now()) {
  await env.DB.prepare(
    `INSERT INTO language_requests (created_at, ext, lang_key, typed, page_lang, email, version) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
  ).bind(now, ext, picked.key, picked.typed || null, pageLang || null, email || null, version || null).run();
}

// For the dashboard: per language, how many asked, how many wait for the email, how many got it.
export async function languageData(env, ext) {
  const [rows, released] = await env.DB.batch([
    env.DB.prepare(
      `SELECT lang_key, COUNT(*) AS total, SUM(email IS NOT NULL) AS waiting, SUM(notified_at IS NOT NULL) AS notified,
         MAX(created_at) AS last_at, MAX(typed) AS typed
       FROM language_requests WHERE ext = ? GROUP BY lang_key ORDER BY waiting DESC, total DESC, last_at DESC LIMIT 200`,
    ).bind(ext),
    env.DB.prepare(`SELECT lang_key, version, released_at FROM languages WHERE ext = ?`).bind(ext),
  ]);
  const native = Object.fromEntries(ASK[ext]?.chips || []);
  const rel = Object.fromEntries(released.results.map((r) => [r.lang_key, r]));
  return rows.results.map((r) => ({
    key: r.lang_key, name: englishName(r.lang_key, r.typed), native: native[r.lang_key] || '',
    total: r.total, waiting: r.waiting || 0, notified: r.notified || 0, lastAt: r.last_at,
    released: rel[r.lang_key] ? { version: rel[r.lang_key].version, at: rel[r.lang_key].released_at } : null,
  }));
}

// The one email, in the language the page was shown in (English if that one isn't translated).
export function languageMail({ ext, key, typed, pageLang, version }) {
  const code = langDone(pageLang) ? pageLang : 'en';
  const m = LANG[code].mail;
  const language = key.startsWith(`${OTHER}:`) ? (typed || key.slice(OTHER.length + 1)) : nameIn(code, key);
  const fill = (text) => text.replace('{name}', EXTENSIONS[ext]).replace('{language}', language).replace('{version}', version);
  const store = STORE[ext];
  return {
    subject: fill(m.subject),
    text: [m.hello, '', fill(m[ASK[ext]?.body || 'body']), '', ...(store ? [`${m.cta}: ${store}`, ''] : []), m.thanks, 'Filip', '', '---', m.foot].join('\n'),
  };
}

// "Released, notify" on the dashboard: remembers the version and sends the waiting emails, at most
// PER_CLICK at a time. An address that fails stays, so the next click tries it again.
export async function releaseLanguage(env, body, now = Date.now()) {
  const ext = EXTENSIONS[body?.ext] ? body.ext : '';
  const key = clean(body?.key, MAX_TYPED + OTHER.length + 1);
  const version = clean(body?.version, 20);
  if (!ext || !key || !versionNum(version)) return { error: 'fields' };
  const known = await env.DB.prepare(`SELECT 1 FROM language_requests WHERE ext = ? AND lang_key = ? LIMIT 1`).bind(ext, key).first();
  if (!known) return { error: 'unknown' };

  await env.DB.prepare(
    `INSERT INTO languages (ext, lang_key, version, released_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (ext, lang_key) DO UPDATE SET version = ?3, released_at = ?4`,
  ).bind(ext, key, version, now).run();

  const { results } = await env.DB.prepare(
    `SELECT id, email, typed, page_lang FROM language_requests WHERE ext = ? AND lang_key = ? AND email IS NOT NULL ORDER BY created_at LIMIT ?`,
  ).bind(ext, key, PER_CLICK).all();
  const done = new Set();
  let sent = 0, failed = 0, lastError = '';
  for (const row of results) {
    const address = row.email.toLowerCase();
    if (!done.has(address)) {
      // Not the address, only the error: the address must never end up in the logs.
      try {
        const mail = languageMail({ ext, key, typed: row.typed, pageLang: row.page_lang, version });
        await env.EMAIL.send({ to: row.email, from: env.FROM, subject: mail.subject, text: mail.text });
        sent++;
      } catch (error) {
        console.error('language mail failed', error?.message);
        // The code only (like E_SENDER_NOT_VERIFIED), so the dashboard can say what to fix.
        lastError = String(error?.code || error?.message || 'unknown').slice(0, 80);
        failed++;
        continue;
      }
      done.add(address);
    }
    // Sent now, or the same address asked twice and got it a moment ago: forget the address.
    // The same answer is in the inbox too (bye.js): the message stays, the address goes. Only this language's
    // answer, so someone also waiting for another language, or for a reply to something else, keeps theirs.
    await env.DB.batch([
      env.DB.prepare(`UPDATE language_requests SET email = NULL, notified_at = ? WHERE id = ?`).bind(now, row.id),
      env.DB.prepare(
        `UPDATE inbox SET body = replace(body, reply_to, '(deleted)'), reply_to = NULL
         WHERE ext = ? AND kind = 'uninstall' AND reply_to = ? AND instr(body, ?) > 0`,
      ).bind(ext, row.email, `\nLanguage: ${englishName(key, row.typed)}\n`),
    ]);
  }
  const left = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM language_requests WHERE ext = ? AND lang_key = ? AND email IS NOT NULL`,
  ).bind(ext, key).first();
  return { ok: true, sent, failed, left: left?.n || 0, ...(failed ? { lastError } : {}) };
}
