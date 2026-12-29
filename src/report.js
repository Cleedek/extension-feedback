// Problem reports from inside an extension: saved in D1 (env.DB), counted per site.
// Each new report also goes to the inbox (inbox.js), so it shows in the summary email
// every 3 days, where busy sites (5+ reports) are pointed out. No email right away.

import { EXTENSIONS, EMAIL, clean } from './shared.js';
import { keep, DASHBOARD } from './inbox.js';

export const PROBLEMS = {
  no_subs: 'Subtitles don’t show',
  bad_translation: 'Translation is wrong',
  timing: 'Subtitles are out of sync',
  other: 'Something else',
};
// "Does the player have a CC or Subtitles button?", asked when subtitles don't show (content.js in Subtitle Overlay).
// It tells our bug (on) apart from a video without subtitles (none) or with them painted into the picture (burned).
export const CC = {
  on: 'yes, and they are on',
  wontTurnOn: "yes, but they won't turn on",
  none: 'no, the video has no subtitles',
  burned: 'the subtitles are in the picture',
  unknown: "doesn't know",
};
// What exactly, for the other problems: a few chips, several may be picked. What each says in the email.
export const DETAILS = {
  bad_translation: { wrongLanguage: 'a different language', nonsense: "doesn't make sense", caps: 'strange capital letters',
    terms: 'technical terms', names: 'names and titles', missing: 'parts missing' },
  timing: { late: 'they come late', early: 'they come early', drift: 'they drift apart over time', gone: 'they vanish and come back' },
  other: { vanish: 'subtitles disappear', inTheWay: 'they get in the way', slow: 'it slows the video down',
    switches: 'the language switches', elsewhere: 'something else' },
};
// Which translator was chosen, and why the last translation or improvement on that page failed
// (background.js in Subtitle Overlay, fail). "google-" before a code: Google's step failed, not the AI's.
export const TRANSLATORS = { google: 'Google', gemini: 'Gemini', claude: 'Claude', openai: 'OpenAI', local: 'Local model' };
export const ERRORS = {
  'no-key': 'no API key', 'bad-key': 'API key not accepted', 'no-model': 'no model chosen', limit: 'too many requests or limit used up',
  'no-credit': 'no credit left', region: 'not available in their country', offline: 'no connection', unreachable: "local model doesn't answer",
  refused: 'local model refused the extension', timeout: 'no answer in time', 'no-lines': 'no translated lines came back', other: 'something else',
};
// A model's name as the extension sends it (it already swaps unknown names for 'other').
const MODEL = /^[a-z0-9][a-z0-9.:_-]{0,59}$/i;

// 'google-limit' -> 'Google: too many requests…', 'http-500' -> 'HTTP 500'. '' for anything else.
export function errorText(code) {
  const m = /^(google-)?(.+)$/.exec(typeof code === 'string' ? code : '');
  if (!m) return '';
  const text = Object.hasOwn(ERRORS, m[2]) ? ERRORS[m[2]] : /^http-[1-5]\d\d$/.test(m[2]) ? m[2].replace('http-', 'HTTP ') : '';
  return text && (m[1] ? 'Google: ' : '') + text;
}

const SITE = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;

// 1.0.19 -> 1000019, so versions compare as numbers. Anything else -> null.
export function versionNum(v) {
  const m = /^(\d{1,3})\.(\d{1,3})(?:\.(\d{1,3}))?$/.exec(String(v || ''));
  return m ? Number(m[1]) * 1e6 + Number(m[2]) * 1e3 + Number(m[3] || 0) : null;
}

const bit = (v) => (v === true ? 1 : v === false ? 0 : null);

export async function saveReport(data, env, now = Date.now()) {
  const ext = EXTENSIONS[data?.ext] ? data.ext : '';
  const site = clean(data?.site, 253).toLowerCase().replace(/^www\./, '');
  const problem = PROBLEMS[data?.problem] ? data.problem : '';
  const dedupe = clean(data?.key, 64);
  if (!ext || !problem || !SITE.test(site) || !/^[a-f0-9]{16,64}$/.test(dedupe)) return { error: 'fields' };

  const version = clean(data?.version, 20);
  const cc = problem === 'no_subs' && CC[data?.cc] ? data.cc : null;
  const allowed = DETAILS[problem] || {};
  const details = [...new Set(Array.isArray(data?.details) ? data.details : [])].filter((k) => typeof k === 'string' && allowed[k]).join(',') || null;
  // The extension checks the address before sending; one that still looks wrong is dropped, not the report.
  const typed = clean(data?.email, 254);
  const email = EMAIL.test(typed) ? typed : '';
  // Only from newer versions; anything unexpected is left out, the report still counts.
  const translator = typeof data?.translator === 'string' && Object.hasOwn(TRANSLATORS, data.translator) ? data.translator : null;
  const model = translator && translator !== 'google' && MODEL.test(clean(data?.model, 100)) ? clean(data.model, 100) : null;
  const failure = errorText(data?.error) ? data.error : null;
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO reports (created_at, ext, site, problem, video, site_subs, version, version_num, browser, os, ui_lang, translate_to, note, cc, details, translator, model, error, auto_captions, dedupe)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(now, ext, site, problem, bit(data?.checks?.video), bit(data?.checks?.siteSubs), version, versionNum(version),
    clean(data?.browser, 60), clean(data?.os, 30), clean(data?.lang, 12), clean(data?.translateTo, 12),
    clean(data?.note, 1000) || null, cc, details, translator, model, failure, bit(data?.autoCaptions), dedupe).run();
  const added = (res?.meta?.changes ?? 1) > 0;
  if (added) await inboxReport(env, { ext, site, problem, version, data, cc, details, email, translator, model, failure }, now);
  return { ok: true, duplicate: !added };
}

const yesNo = (v) => (v === true ? 'yes' : v === false ? 'no' : 'unknown');

async function inboxReport(env, { ext, site, problem, version, data, cc, details, email, translator, model, failure }, now) {
  const marked = await env.DB.prepare('SELECT status FROM sites WHERE ext = ? AND site = ?').bind(ext, site).first();
  if (marked?.status === 'ignored') return;
  const note = clean(data?.note, 1000);
  const tech = [['Version', version], ['Browser', clean(data?.browser, 60)], ['System', clean(data?.os, 30)],
    ['Extension language', clean(data?.lang, 12)], ['Translates to', clean(data?.translateTo, 12)]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  const body = [
    note ? `"${note}"` : '(no message written)',
    '',
    `Site: ${site}`,
    `Problem: ${PROBLEMS[problem]}`,
    `Video found: ${yesNo(data?.checks?.video)}`,
    `Subtitles from the site: ${yesNo(data?.checks?.siteSubs)}`,
    ...(cc ? [`Player has a CC button: ${CC[cc]}`] : []),
    ...(details ? [`What exactly: ${details.split(',').map((k) => DETAILS[problem][k]).join(', ')}`] : []),
    ...(typeof data?.autoCaptions === 'boolean' ? [`Automatic captions: ${yesNo(data.autoCaptions)}`] : []),
    ...(translator ? [`Translator: ${TRANSLATORS[translator]}${model ? ` (${model})` : ''}`] : []),
    ...(failure ? [`Last error: ${errorText(failure)} (${failure})`] : []),
    ...tech,
    '',
    email ? `Wants to hear when it's fixed: ${email}` : 'Sent from the problem report inside the extension. There is no email address to reply to.',
    `Dashboard: ${DASHBOARD}#${encodeURIComponent(site)}`,
  ].join('\n');
  try {
    await keep(env, { kind: 'report', ext, tag: PROBLEMS[problem], site, note, subject: `${EXTENSIONS[ext]} problem: ${PROBLEMS[problem]} on ${site}`, body, replyTo: email }, now);
  } catch (error) { console.error('report inbox failed', error?.message); }
}
