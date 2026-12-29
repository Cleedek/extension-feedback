// The dashboard at /admin: the inbox (every message, uninstall answer and problem report, see inbox.js),
// problem reports per site, by week, and a way to mark a site fixed in a version
// (reports from older versions stop counting then).
// Behind a password (env.ADMIN_PASSWORD), asked by the browser itself.

import { EXTENSIONS, clean } from './shared.js';
import { PROBLEMS, CC, DETAILS, versionNum, TRANSLATORS, errorText } from './report.js';
import { languageData, releaseLanguage, STORE } from './language.js';
import { digest, lastDigest, DIGEST_EVERY } from './inbox.js';
import { reviewData, setReview } from './review.js';
import { sendReply, onlyForLanguage, langOf } from './reply.js';

const WEEK = 7 * 24 * 3600 * 1000;
const WEEKS = 12;

async function same(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(x, y)
    : new Uint8Array(x).every((v, i) => v === new Uint8Array(y)[i]);
}

async function allowed(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const m = /^Basic\s+(.+)$/i.exec(request.headers.get('Authorization') || '');
  if (!m) return false;
  let pass = '';
  try { pass = atob(m[1]).split(':').slice(1).join(':'); } catch { return false; }
  return same(pass, env.ADMIN_PASSWORD);
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

export async function admin(request, env) {
  if (!(await allowed(request, env))) {
    return new Response('Password needed', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Problem reports", charset="UTF-8"' } });
  }
  const url = new URL(request.url);
  if (url.pathname === '/admin' || url.pathname === '/admin/') {
    return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' } });
  }
  if (url.pathname === '/admin/api/data' && request.method === 'GET') return json(await data(env, url.searchParams.get('ext')));
  if (url.pathname === '/admin/api/site' && request.method === 'POST') {
    // Same-site check: the page sends this header, a form on another site cannot.
    if (request.headers.get('X-Admin') !== '1') return json({ error: 'header' }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
    return json(await setSite(env, body));
  }
  // "Released, notify" for a missing language: sends the waiting emails (language.js).
  if (url.pathname === '/admin/api/language' && request.method === 'POST') {
    if (request.headers.get('X-Admin') !== '1') return json({ error: 'header' }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
    return json(await releaseLanguage(env, body));
  }
  // Inbox: mark an item answered (or not), or send the summary email now.
  if (url.pathname === '/admin/api/inbox' && request.method === 'POST') {
    if (request.headers.get('X-Admin') !== '1') return json({ error: 'header' }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
    if (body?.digest) return json(await digest(env, Date.now(), { force: true }));
    if (!Number.isInteger(body?.id)) return json({ error: 'fields' }, 400);
    await env.DB.prepare('UPDATE inbox SET replied_at = ? WHERE id = ?').bind(body.replied ? Date.now() : null, body.id).run();
    return json({ ok: true });
  }
  // Inbox: send the answer written on the dashboard (reply.js).
  if (url.pathname === '/admin/api/reply' && request.method === 'POST') {
    if (request.headers.get('X-Admin') !== '1') return json({ error: 'header' }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
    const res = await sendReply(env, body);
    return json(res, res.error ? 400 : 200);
  }
  // Reviews of the Mac apps (review.js): list them, approve or reject.
  if (url.pathname === '/admin/api/reviews' && request.method === 'GET') return json(await reviewData(env));
  if (url.pathname === '/admin/api/review' && request.method === 'POST') {
    if (request.headers.get('X-Admin') !== '1') return json({ error: 'header' }, 403);
    let body;
    try { body = await request.json(); } catch { return json({ error: 'json' }, 400); }
    const res = await setReview(env, body);
    return json(res, res.error ? 400 : 200);
  }
  return new Response('Not found', { status: 404 });
}

export async function data(env, extParam, now = Date.now()) {
  const ext = EXTENSIONS[extParam] ? extParam : 'subtitle-overlay';
  const start = now - WEEKS * WEEK;
  const [sites, weekly, recent, decided, latest] = await env.DB.batch([
    env.DB.prepare(
      `SELECT r.site, COUNT(*) AS total,
         SUM(r.created_at >= ?2) AS d7, SUM(r.created_at >= ?3) AS d30,
         SUM(s.fixed_num IS NOT NULL AND r.version_num >= s.fixed_num) AS after_fix,
         SUM(r.site_subs = 0) AS no_site_subs, SUM(r.video = 0) AS no_video,
         MAX(r.created_at) AS last_at, MIN(r.created_at) AS first_at
       FROM reports r LEFT JOIN sites s ON s.ext = r.ext AND s.site = r.site
       WHERE r.ext = ?1 GROUP BY r.site ORDER BY d7 DESC, total DESC LIMIT 300`,
    ).bind(ext, now - WEEK, now - 30 * 24 * 3600 * 1000),
    env.DB.prepare(
      `SELECT site, problem, CAST((created_at - ?2) / ?3 AS INTEGER) AS w, COUNT(*) AS n
       FROM reports WHERE ext = ?1 AND created_at >= ?2 GROUP BY site, problem, w`,
    ).bind(ext, start, WEEK),
    env.DB.prepare(
      `SELECT created_at, site, problem, video, site_subs, version, browser, os, ui_lang, translate_to, note, cc, details, translator, model, error, auto_captions
       FROM reports WHERE ext = ? ORDER BY created_at DESC LIMIT 100`,
    ).bind(ext),
    env.DB.prepare(`SELECT site, status, fixed_version, fixed_at, note FROM sites WHERE ext = ?`).bind(ext),
    env.DB.prepare(`SELECT version FROM reports WHERE ext = ? AND version_num IS NOT NULL ORDER BY version_num DESC LIMIT 1`).bind(ext),
  ]);
  const languages = await languageData(env, ext);
  // People waiting for an answer come first, so the limit never cuts them off, however old they are.
  const { results: inbox } = await env.DB.prepare(
    `SELECT id, created_at, kind, tag, site, note, subject, body, reply_to, replied_at FROM inbox WHERE ext = ?
     ORDER BY (reply_to IS NOT NULL AND replied_at IS NULL) DESC, created_at DESC LIMIT 500`,
  ).bind(ext).all();
  inbox.sort((a, b) => b.created_at - a.created_at);
  const { results: waiting } = await env.DB.prepare(
    `SELECT ext, COUNT(*) AS n FROM inbox WHERE reply_to IS NOT NULL AND replied_at IS NULL GROUP BY ext`,
  ).all();
  const digestAt = await lastDigest(env);
  return {
    ext, toReply: Object.fromEntries(waiting.map((w) => [w.ext, w.n])), extensions: EXTENSIONS, problems: PROBLEMS, cc: CC, details: DETAILS, now, languages, weeks: WEEKS, start, week: WEEK,
    inbox: inbox.map((i) => (i.reply_to ? { ...i, lang: langOf(i), waitsForLanguage: onlyForLanguage(i) } : i)), store: STORE[ext] || '', digestAt, nextDigest: digestAt ? digestAt + DIGEST_EVERY : null,
    sites: sites.results, weekly: weekly.results,
    recent: recent.results.map((r) => ({ ...r, translator: TRANSLATORS[r.translator] || '', errorText: errorText(r.error) })), decided: decided.results,
    latestVersion: latest.results[0]?.version || '',
  };
}

export async function setSite(env, body, now = Date.now()) {
  const ext = EXTENSIONS[body?.ext] ? body.ext : '';
  const site = clean(body?.site, 253);
  const status = ['open', 'fixed', 'ignored'].includes(body?.status) ? body.status : '';
  const fixedVersion = clean(body?.fixedVersion, 20);
  const num = status === 'fixed' ? versionNum(fixedVersion) : null;
  if (!ext || !site || !status || (status === 'fixed' && !num)) return { error: 'fields' };
  await env.DB.prepare(
    `INSERT INTO sites (ext, site, status, fixed_version, fixed_num, fixed_at, note) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT (ext, site) DO UPDATE SET status = ?3, fixed_version = ?4, fixed_num = ?5, fixed_at = ?6, note = ?7,
       alerted_at = CASE WHEN ?3 = 'fixed' THEN NULL ELSE alerted_at END`,
  ).bind(ext, site, status, num ? fixedVersion : null, num, num ? now : null, clean(body?.note, 500) || null).run();
  return { ok: true };
}

// ---------- the page ----------

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Extension feedback</title>
<style>
:root {
  color-scheme: dark;
  --bg: oklch(0.17 0.008 290); --panel: oklch(0.215 0.010 290); --panel-2: oklch(0.25 0.012 290);
  --line: oklch(0.30 0.012 290); --text: oklch(0.95 0.006 290); --muted: oklch(0.72 0.014 290);
  --accent: oklch(0.62 0.20 293); --accent-tint: oklch(0.33 0.09 293); --accent-text: oklch(0.88 0.06 293);
  --good: oklch(0.84 0.13 150); --warn: oklch(0.84 0.14 80); --bad: oklch(0.74 0.16 22);
  --mono: ui-monospace, "SF Mono", Menlo, monospace;
}
@media (prefers-color-scheme: light) { :root {
  color-scheme: light;
  --bg: oklch(0.985 0.003 290); --panel: oklch(0.965 0.005 290); --panel-2: oklch(0.935 0.008 290);
  --line: oklch(0.90 0.008 290); --text: oklch(0.24 0.014 290); --muted: oklch(0.46 0.016 290);
  --accent: oklch(0.52 0.22 293); --accent-tint: oklch(0.93 0.04 293); --accent-text: oklch(0.42 0.17 293);
  --good: oklch(0.52 0.14 150); --warn: oklch(0.56 0.15 70); --bad: oklch(0.55 0.20 25);
} }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--text); font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 28px max(16px, env(safe-area-inset-left)) 64px; display: grid; gap: 22px; }
header { display: flex; justify-content: space-between; align-items: end; gap: 16px; flex-wrap: wrap; }
h1 { margin: 0; font-size: 26px; letter-spacing: -0.01em; }
h2 { margin: 0; font-size: 15px; }
.muted { color: var(--muted); }
select, input, button, textarea { font: inherit; color: inherit; }
select, input, textarea { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 6px 9px; }
button { background: var(--panel-2); border: 0; border-radius: 8px; padding: 6px 11px; cursor: pointer; }
button:hover { filter: brightness(1.12); }
button.primary { background: var(--accent); color: #fff; }
button:focus-visible, select:focus-visible, input:focus-visible, tr:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 12px; }
.tile { background: var(--panel); border-radius: 12px; padding: 14px 16px; display: grid; gap: 2px; }
.tile b { font-size: 26px; font-variant-numeric: tabular-nums; }
.tile span { color: var(--muted); font-size: 12.5px; }
.card { background: var(--panel); border-radius: 14px; padding: 16px; display: grid; gap: 12px; min-width: 0; }
.chart { width: 100%; height: 170px; display: block; }
.chart text { fill: var(--muted); font: 11px var(--mono); }
.tbl { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; min-width: 760px; }
th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--line); vertical-align: middle; }
th { font-size: 11.5px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); font-weight: 600; }
td.num { font-variant-numeric: tabular-nums; text-align: right; }
th.num { text-align: right; }
tbody tr { cursor: pointer; }
tbody tr:hover, tbody tr.sel { background: var(--panel-2); }
.site { font-weight: 600; }
.chip { display: inline-block; font-size: 11.5px; font-weight: 600; border-radius: 99px; padding: 2px 8px; white-space: nowrap; }
.chip.open { background: var(--accent-tint); color: var(--accent-text); }
.chip.fixed { color: var(--good); border: 1px solid currentColor; }
.chip.ignored { color: var(--muted); border: 1px solid var(--line); }
.chip.again { color: var(--bad); border: 1px solid currentColor; }
.chip.new { color: var(--warn); border: 1px solid currentColor; }
.spark { display: block; }
.detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; }
@media (max-width: 820px) { .detail { grid-template-columns: 1fr; } }
.form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.form input[name=version] { width: 90px; }
.form input[name=note] { flex: 1 1 200px; }
.list { display: grid; gap: 8px; max-height: 420px; overflow: auto; }
.rep { background: var(--panel-2); border-radius: 10px; padding: 9px 11px; display: grid; gap: 4px; font-size: 13px; }
.rep .meta { color: var(--muted); font: 11.5px/1.4 var(--mono); }
.rep q { quotes: none; white-space: pre-wrap; }
.bars { display: grid; gap: 6px; }
.bar { display: grid; grid-template-columns: 170px 1fr 34px; gap: 8px; align-items: center; font-size: 13px; }
.bar i { display: block; height: 8px; border-radius: 99px; background: var(--accent); }
.bar b { text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; }
.empty { padding: 30px; text-align: center; color: var(--muted); }
.legend { display: flex; gap: 14px; font-size: 12px; color: var(--muted); flex-wrap: wrap; }
.lang-native { color: var(--muted); margin-left: 8px; display: inline-block; }
.lang-form { display: flex; gap: 6px; justify-content: flex-end; align-items: center; flex-wrap: wrap; }
.lang-form input { width: 84px; padding: 4px 8px; }
.tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.tabs button[aria-pressed=true] { background: var(--accent); color: #fff; }
.tabs button span { opacity: .75; margin-left: 4px; font-variant-numeric: tabular-nums; }
.msg { background: var(--panel-2); border-radius: 10px; padding: 11px 13px; display: grid; gap: 6px; }
.msg.done { opacity: .6; }
.msg .top { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.msg q { quotes: none; white-space: pre-wrap; overflow-wrap: anywhere; }
.msg details summary { cursor: pointer; color: var(--muted); font-size: 12.5px; }
.msg pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 12px/1.5 var(--mono); margin: 6px 0 0; color: var(--muted); }
.msg .acts { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.msg a.btn { background: var(--accent); color: #fff; border-radius: 8px; padding: 5px 11px; text-decoration: none; font-size: 13px; }
.msg .acts button { font-size: 13px; padding: 5px 11px; }
.msg .compose { display: grid; gap: 8px; background: var(--panel); border-radius: 10px; padding: 12px; }
.msg .compose label { display: grid; gap: 4px; font-size: 12.5px; color: var(--muted); }
.msg .compose input, .msg .compose textarea { background: var(--bg); color: var(--text); font-size: 14px; width: 100%; }
.msg .compose input[name=version] { width: 110px; }
.msg .compose textarea { min-height: 230px; resize: vertical; line-height: 1.5; }
.msg .compose textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.chip.kind { background: var(--panel); color: var(--text); }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div><h1>Extension feedback</h1><p class="muted" id="sub">Loading…</p></div>
    <label>Extension <select id="ext"></select></label>
  </header>
  <div class="card" id="reviews">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
      <h2>App reviews</h2>
      <span class="muted" id="reviewInfo"></span>
    </div>
    <p class="muted" style="margin:0">From the review page the Mac apps open. Nothing shows on cleedek.com until you approve it. Publish every genuine one, good or bad; reject only spam and abuse.</p>
    <div class="tabs" id="reviewTabs" role="group" aria-label="Show reviews"></div>
    <div class="list" id="reviewList" style="max-height:none"></div>
  </div>
  <div class="card" id="inbox">
    <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center">
      <h2>Inbox</h2>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="muted" id="digestInfo"></span><button id="digestNow">Send summary now</button></div>
    </div>
    <div class="tabs" id="tabs" role="group" aria-label="Show"></div>
    <p class="muted" id="msgsState" style="margin:0" role="status"></p>
    <div class="list" id="msgs" style="max-height:none"></div>
    <button id="moreMsgs" hidden>Show more</button>
  </div>
  <h2 style="margin:8px 0 -8px">Problem reports</h2>
  <div class="tiles" id="tiles"></div>
  <div class="card">
    <h2>Reports per week</h2>
    <div class="legend" id="legend"></div>
    <svg class="chart" id="chart" role="img" aria-label="Reports per week"></svg>
  </div>
  <div class="card" id="detailCard" hidden></div>
  <div class="card">
    <h2>Sites</h2>
    <p class="muted" style="margin:0">After you mark a site fixed in a version, only reports from that version or newer count in "Now" and in the summary email. Click a row for details.</p>
    <div class="tbl"><table>
      <thead><tr><th>Site</th><th>Status</th><th>Last 12 weeks</th><th class="num">7 days</th><th class="num">30 days</th><th class="num">All</th><th class="num">Now</th><th class="num">No site subs</th><th>Last</th></tr></thead>
      <tbody id="rows"></tbody>
    </table></div>
  </div>
  <div class="card">
    <h2>Missing languages</h2>
    <p class="muted" style="margin:0">From "My language was missing" on the page after removing the extension. When a language is out, write the version and press Released: everyone waiting gets one email in the language they saw the page in, and their address is deleted.</p>
    <div class="tbl"><table>
      <thead><tr><th>Language</th><th class="num">Asked</th><th class="num">Waiting for email</th><th class="num">Emailed</th><th>Status</th><th>Last asked</th><th></th></tr></thead>
      <tbody id="langRows"></tbody>
    </table></div>
    <p class="muted" id="langMsg" style="margin:0" aria-live="polite"></p>
  </div>
  <div class="card">
    <h2>Latest reports</h2>
    <div class="list" id="recent"></div>
  </div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const COLORS = { no_subs: 'var(--accent)', bad_translation: 'var(--warn)', timing: 'var(--good)', other: 'var(--muted)' };
let D = null, selected = decodeURIComponent(location.hash.slice(1));
const ago = (ms) => { const d = Math.floor((D.now - ms) / 864e5); return d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago'; };
const dateOf = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

async function load() {
  const ext = $('ext').value || 'subtitle-overlay';
  const res = await fetch(location.origin + '/admin/api/data?ext=' + encodeURIComponent(ext), { cache: 'no-store' });
  D = await res.json();
  // How many people wait for an answer, next to each extension's name.
  $('ext').innerHTML = Object.entries(D.extensions).map(([k, v]) => '<option value="' + k + '">' + esc(v) + (D.toReply[k] ? ' (' + D.toReply[k] + ' to reply)' : '') + '</option>').join('');
  $('ext').value = D.ext;
  // Opens on the people waiting for an answer, when there are any.
  if (tabFor !== D.ext) { tabFor = D.ext; tab = D.toReply[D.ext] ? 'reply' : 'people'; shown = 30; writing = 0; }
  render();
}
$('ext').addEventListener('change', () => { selected = ''; load(); });

function decision(site) { return D.decided.find((d) => d.site === site) || { status: 'open' }; }
function weeksOf(site) {
  const w = Array(D.weeks).fill(0);
  for (const r of D.weekly) if (!site || r.site === site) if (r.w >= 0 && r.w < D.weeks) w[r.w] += r.n;
  return w;
}

function render() {
  const total7 = D.sites.reduce((n, s) => n + s.d7, 0);
  const newSites = D.sites.filter((s) => s.first_at >= D.now - 7 * 864e5).length;
  const again = D.sites.filter((s) => decision(s.site).status === 'fixed' && s.after_fix > 0).length;
  $('sub').textContent = D.sites.length + ' sites, newest version seen ' + (D.latestVersion || 'none yet');
  $('tiles').innerHTML = [
    [total7, 'reports in the last 7 days'],
    [D.sites.filter((s) => s.d7 > 0).length, 'sites with reports this week'],
    [newSites, 'new sites this week'],
    [again, 'fixed sites reported again'],
  ].map(([n, l]) => '<div class="tile"><b>' + n + '</b><span>' + l + '</span></div>').join('');
  $('legend').innerHTML = Object.entries(D.problems).map(([k, v]) => '<span><i style="background:' + COLORS[k] + '"></i>' + esc(v) + '</span>').join('');
  drawChart($('chart'), selected || null);
  renderRows();
  renderDetail();
  renderRecent();
  renderLanguages();
  renderInbox();
}

const KINDS = { feedback: 'Message', uninstall: 'Uninstall', report: 'Problem report' };
let tab = 'people', tabFor = '', shown = 30, writing = 0;
const drafts = {}; // what Filip wrote so far, by message: the list is drawn again after every click
// The prepared text. Czech for people who used it in Czech, English for everyone else; Filip edits it before sending.
function draft(i, version) {
  const cs = /^cs/.test(i.lang || ''), name = D.extensions[D.ext], gone = i.kind === 'uninstall';
  const v = version || '…';
  const about = i.site || '';
  const link = gone && D.store ? (cs ? 'Znovu si ho můžeš přidat tady: ' : 'You can add it again here: ') + D.store
    : cs ? 'Chrome rozšíření aktualizuje sám.' : 'Chrome updates the extension by itself.';
  return cs ? {
    subject: name + ': opraveno ve verzi ' + v,
    text: ['Ahoj,', '', 'díky za zprávu' + (about ? ' o ' + about : '') + '. Je to opravené v ' + name + ' ' + v + '.', '', link, '', 'Kdyby to pořád nefungovalo, stačí odpovědět na tenhle e-mail.', '', 'Filip'].join('\\n'),
  } : {
    subject: name + ': fixed in version ' + v,
    text: ['Hi,', '', 'thanks for letting me know' + (about ? ' about ' + about : '') + '. It is fixed in ' + name + ' ' + v + '.', '', link, '', 'If it still does not work, just reply to this email.', '', 'Filip'].join('\\n'),
  };
}
function composeHtml(i) {
  const d = drafts[i.id] || { version: D.latestVersion, ...draft(i, D.latestVersion) };
  const other = i.lang && !/^(en|cs)/.test(i.lang);
  return '<form class="compose"><label>Fixed in version<input name="version" value="' + esc(d.version) + '"></label>'
    + '<label>Subject<input name="subject" maxlength="200" required value="' + esc(d.subject) + '"></label>'
    + '<label>Message<textarea name="text" maxlength="5000" required dir="auto">' + esc(d.text) + '</textarea></label>'
    + (other ? '<span class="muted">This person used the language "' + esc(i.lang) + '". The prepared text is English.</span>' : '')
    + '<div class="acts"><button class="primary">Send to ' + esc(i.reply_to) + '</button><button type="button" data-cancel>Cancel</button><span class="muted" data-state role="status"></span></div></form>';
}
function bindCompose(items) {
  for (const b of $('msgs').querySelectorAll('button[data-write]')) b.addEventListener('click', () => {
    const id = +b.dataset.write;
    writing = writing === id ? 0 : id;
    renderInbox();
    if (writing) $('msgs').querySelector('.compose textarea').focus();
  });
  const f = $('msgs').querySelector('.compose');
  if (!f) return;
  const i = items.find((x) => x.id === writing);
  // A new version number replaces the old one in the subject and the message, edited or not.
  let last = f.version.value.trim() || '…';
  f.version.addEventListener('change', () => {
    const next = f.version.value.trim() || '…';
    for (const k of ['subject', 'text']) f[k].value = f[k].value.replaceAll(last, next);
    last = next;
    f.version.dispatchEvent(new Event('input', { bubbles: true }));
  });
  f.addEventListener('input', () => { drafts[i.id] = { version: f.version.value, subject: f.subject.value, text: f.text.value }; });
  f.querySelector('[data-cancel]').addEventListener('click', () => { delete drafts[i.id]; writing = 0; renderInbox(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const state = f.querySelector('[data-state]'), send = f.querySelector('button.primary');
    if (!confirm('Send this to ' + i.reply_to + '? Check that the version is already in the store. It goes out right away and cannot be undone.')) return;
    send.disabled = true; state.textContent = 'Sending…';
    let r;
    try {
      r = await (await fetch(location.origin + '/admin/api/reply', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' },
        body: JSON.stringify({ id: i.id, subject: f.subject.value, text: f.text.value }) })).json();
    } catch { r = { error: 'network' }; }
    if (r.ok) { delete drafts[i.id]; writing = 0; $('msgsState').textContent = 'Sent and marked answered.'; load(); return; }
    // No answer from the server: it may have gone out, so reload before trying again.
    send.disabled = r.error === 'network' || r.error === 'answered';
    state.textContent = { answered: 'Already answered, nothing was sent.', network: 'No answer from the server. Reload the page to see whether it was sent.',
      send: 'Not sent (' + (r.lastError || 'unknown error') + '). The text is still here, try again.' }[r.error] || 'Not sent. Check the subject and the message.';
  });
}
function renderInbox() {
  const items = D.inbox || [];
  const fresh = (i) => i.created_at > (D.digestAt || 0);
  const tabs = [
    ['reply', 'To reply', (i) => i.reply_to && !i.replied_at],
    ['people', 'Messages and uninstalls', (i) => i.kind !== 'report'],
    ['feedback', 'Messages', (i) => i.kind === 'feedback'],
    ['uninstall', 'Uninstalls', (i) => i.kind === 'uninstall'],
    ['report', 'Problem reports', (i) => i.kind === 'report'],
    ['all', 'Everything', () => true],
  ];
  $('tabs').innerHTML = tabs.map(([k, l, f]) => '<button data-tab="' + k + '" aria-pressed="' + (tab === k) + '">' + l + '<span>' + items.filter(f).length + '</span></button>').join('');
  for (const b of $('tabs').querySelectorAll('button')) b.addEventListener('click', () => { tab = b.dataset.tab; shown = 30; renderInbox(); });
  const list = items.filter(tabs.find((t) => t[0] === tab)[2]);
  const newCount = items.filter(fresh).length;
  $('digestInfo').textContent = (D.digestAt ? 'Last summary ' + ago(D.digestAt) + ', next around ' + dateOf(D.nextDigest) : 'No summary sent yet') + ' · ' + newCount + ' new since';
  $('msgs').innerHTML = list.length ? list.slice(0, shown).map((i) => {
    const mail = i.reply_to ? 'mailto:' + encodeURIComponent(i.reply_to) + '?subject=' + encodeURIComponent('Re: ' + i.subject) : '';
    return '<div class="msg' + (i.replied_at ? ' done' : '') + '" data-id="' + i.id + '"><div class="top"><span class="chip kind">' + KINDS[i.kind] + '</span>'
      + (fresh(i) ? '<span class="chip new">New</span>' : '') + '<b>' + esc(i.tag || '') + '</b>' + (i.site ? '<span>on ' + esc(i.site) + '</span>' : '')
      + '<span class="muted">' + dateOf(i.created_at) + ', ' + ago(i.created_at) + '</span></div>'
      + (i.note ? '<q dir="auto">' + esc(i.note) + '</q>' : '<span class="muted">Nothing written.</span>')
      + '<details><summary>Full details</summary><pre dir="auto">' + esc(i.body) + '</pre></details>'
      + (i.reply_to ? '<div class="acts">' + (i.replied_at || i.waitsForLanguage ? '' : '<button class="primary" data-write="' + i.id + '" aria-expanded="' + (writing === i.id) + '">Write reply</button>') + '<a href="' + mail + '">' + esc(i.reply_to) + '</a><button data-copy="' + esc(i.reply_to) + '">Copy email</button><button data-replied="' + (i.replied_at ? 0 : 1) + '">' + (i.replied_at ? 'Answered ✓ (undo)' : 'Mark answered') + '</button></div>'
        + (i.waitsForLanguage && !i.replied_at ? '<span class="muted">Waits for a language: the email goes out with "Released" under Missing languages.</span>' : '')
        + (writing === i.id && !i.replied_at ? composeHtml(i) : '') : '<span class="muted" style="font-size:12.5px">No email left, so there is nobody to reply to.</span>')
      + '</div>';
  }).join('') : '<p class="muted">Nothing here yet.</p>';
  $('moreMsgs').hidden = list.length <= shown;
  bindCompose(items);
  // Copies just the address, as plain text, for pasting into any mail app.
  for (const b of $('msgs').querySelectorAll('button[data-copy]')) b.addEventListener('click', async () => {
    let ok = false;
    try { await navigator.clipboard.writeText(b.dataset.copy); ok = true; }
    catch { // Some browsers refuse the clipboard API: copy from a hidden field instead.
      const t = document.createElement('textarea');
      t.value = b.dataset.copy; t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.append(t); t.select();
      try { ok = document.execCommand('copy'); } catch {}
      t.remove();
    }
    b.textContent = ok ? 'Copied ✓' : 'Could not copy';
    setTimeout(() => { b.textContent = 'Copy email'; }, 1500);
  });
  for (const b of $('msgs').querySelectorAll('button[data-replied]')) b.addEventListener('click', async () => {
    b.disabled = true;
    await fetch(location.origin + '/admin/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' },
      body: JSON.stringify({ id: +b.closest('.msg').dataset.id, replied: b.dataset.replied === '1' }) });
    load();
  });
}
let reviewTab = 'pending', R = null;
const RSTATUS = { pending: 'Waiting', approved: 'Published', rejected: 'Rejected' };
async function loadReviews() {
  R = await (await fetch(location.origin + '/admin/api/reviews', { cache: 'no-store' })).json();
  renderReviews();
}
function renderReviews() {
  const all = R.reviews || [];
  const waiting = all.filter((r) => r.status === 'pending').length;
  const pub = all.filter((r) => r.status === 'approved');
  const avg = pub.length ? (pub.reduce((n, r) => n + r.stars, 0) / pub.length).toFixed(1) : '';
  $('reviewInfo').textContent = waiting + ' waiting · ' + pub.length + ' published' + (avg ? ', average ' + avg + ' ★' : '');
  $('reviewTabs').innerHTML = Object.entries(RSTATUS).map(([k, l]) => '<button data-r="' + k + '" aria-pressed="' + (reviewTab === k) + '">' + l + '<span>' + all.filter((r) => r.status === k).length + '</span></button>').join('');
  for (const b of $('reviewTabs').querySelectorAll('button')) b.addEventListener('click', () => { reviewTab = b.dataset.r; renderReviews(); });
  const list = all.filter((r) => r.status === reviewTab);
  const acts = { pending: [['approved', 'Publish', 'primary'], ['rejected', 'Reject', '']], approved: [['pending', 'Unpublish', '']], rejected: [['pending', 'Back to waiting', '']] };
  $('reviewList').innerHTML = list.length ? list.map((r) => '<div class="msg" data-id="' + r.id + '"><div class="top"><span class="chip kind">' + esc(R.apps[r.app] || r.app) + '</span>'
    + '<b style="color:var(--warn);letter-spacing:1px">' + '★'.repeat(r.stars) + '<span style="opacity:.3">' + '★'.repeat(5 - r.stars) + '</span></b>'
    + '<span>' + esc(r.name || '(no name)') + '</span><span class="muted">' + new Date(r.updated_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    + (r.updated_at !== r.created_at ? ', edited' : '') + '</span></div>'
    + (r.body ? '<q dir="auto">' + esc(r.body) + '</q>' : '<span class="muted">Stars only, nothing written.</span>')
    + '<span class="muted" style="font-size:12.5px">Used ' + (r.days ?? '?') + ' days, ' + (r.uses ?? '?') + ' zooms, version ' + esc(r.version || '?') + (r.email ? ' · ' + esc(r.email) + ' (not shown)' : '') + '</span>'
    + '<div class="acts">' + acts[r.status].map(([s, l, c]) => '<button class="' + c + '" data-set="' + s + '">' + l + '</button>').join('') + '</div></div>').join('')
    : '<p class="muted">Nothing here.</p>';
  for (const b of $('reviewList').querySelectorAll('button[data-set]')) b.addEventListener('click', async () => {
    b.disabled = true;
    await fetch(location.origin + '/admin/api/review', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' },
      body: JSON.stringify({ id: +b.closest('.msg').dataset.id, status: b.dataset.set }) });
    loadReviews();
  });
}
loadReviews();
$('moreMsgs').addEventListener('click', () => { shown += 30; renderInbox(); });
$('digestNow').addEventListener('click', async () => {
  if (!confirm('Send the summary of everything new since the last one to your email now?')) return;
  $('digestNow').disabled = true;
  const r = await (await fetch(location.origin + '/admin/api/inbox', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' }, body: JSON.stringify({ digest: true }) })).json();
  $('digestNow').disabled = false;
  $('digestInfo').textContent = r.sent ? 'Summary sent (' + r.total + ' items).' : 'Nothing new since the last summary.';
  if (r.sent) setTimeout(load, 1500);
});

function renderLanguages() {
  const rows = D.languages || [];
  if (!rows.length) { $('langRows').innerHTML = '<tr><td colspan="7" class="empty">Nobody has asked for a language yet.</td></tr>'; return; }
  $('langRows').innerHTML = rows.map((l, i) => {
    const st = l.released ? '<span class="chip fixed">Released in ' + esc(l.released.version) + '</span>' : '<span class="chip open">Asked</span>';
    const btn = l.waiting ? 'Released, email ' + l.waiting : (l.released ? 'Change version' : 'Released');
    return '<tr data-i="' + i + '" style="cursor:default"><td><span class="site">' + esc(l.name) + '</span>' + (l.native ? '<span class="lang-native" dir="auto">' + esc(l.native) + '</span>' : '') + '</td>'
      + '<td class="num">' + l.total + '</td><td class="num">' + l.waiting + '</td><td class="num">' + l.notified + '</td><td>' + st + '</td><td>' + ago(l.lastAt) + '</td>'
      + '<td><form class="lang-form"><input name="version" aria-label="Version" placeholder="1.0.21" value="' + esc((l.released && l.released.version) || D.latestVersion) + '">'
      + '<button class="' + (l.waiting ? 'primary' : '') + '">' + btn + '</button></form></td></tr>';
  }).join('');
  for (const f of $('langRows').querySelectorAll('form')) {
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const l = rows[+f.closest('tr').dataset.i];
      const version = f.version.value.trim();
      if (l.waiting && !confirm('Send the email to ' + l.waiting + ' ' + (l.waiting === 1 ? 'person' : 'people') + ' that ' + l.name + ' is in version ' + version + '? It goes out right away and cannot be undone.')) return;
      f.querySelector('button').disabled = true;
      const res = await fetch(location.origin + '/admin/api/language', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' },
        body: JSON.stringify({ ext: D.ext, key: l.key, version }) });
      const r = await res.json();
      if (r.error) { $('langMsg').textContent = r.error === 'fields' ? 'Write the version like 1.0.21.' : 'Could not save.'; f.querySelector('button').disabled = false; return; }
      $('langMsg').textContent = l.name + ': marked released in ' + version + '. Emails sent: ' + r.sent + (r.failed ? ', failed: ' + r.failed + ' (' + (/SENDER_NOT_VERIFIED|not verified|destination/i.test(r.lastError || '') ? 'Cloudflare does not allow sending to these addresses yet: onboard cleedek.com in Email Service, Email Sending' : (r.lastError || 'unknown error')) + '; the addresses are kept, press again later)' : '') + (r.left ? '. Still waiting: ' + r.left + ', press again to send the next ones.' : '.');
      load();
    });
  }
}

function drawChart(svg, site) {
  const W = svg.clientWidth || 800, H = 170, padL = 30, padB = 22, padT = 10;
  const stacks = Array.from({ length: D.weeks }, () => ({}));
  for (const r of D.weekly) if ((!site || r.site === site) && r.w >= 0 && r.w < D.weeks) stacks[r.w][r.problem] = (stacks[r.w][r.problem] || 0) + r.n;
  const totals = stacks.map((s) => Object.values(s).reduce((a, b) => a + b, 0));
  const max = Math.max(4, ...totals);
  const step = Math.ceil(max / 4);
  const top = step * 4;
  const y = (v) => H - padB - (v / top) * (H - padB - padT);
  const bw = (W - padL) / D.weeks;
  let out = '';
  for (let v = 0; v <= top; v += step) out += '<line x1="' + padL + '" x2="' + W + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="var(--line)" stroke-width="1"/><text x="' + (padL - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + v + '</text>';
  stacks.forEach((s, i) => {
    let base = 0;
    const x = padL + i * bw + bw * 0.18, w = bw * 0.64;
    for (const k of Object.keys(D.problems)) {
      const n = s[k] || 0;
      if (!n) continue;
      out += '<rect x="' + x + '" y="' + y(base + n) + '" width="' + w + '" height="' + (y(base) - y(base + n)) + '" rx="2" fill="' + COLORS[k] + '"><title>' + n + ' ' + esc(D.problems[k]) + '</title></rect>';
      base += n;
    }
    if (i % 2 === (D.weeks - 1) % 2) out += '<text x="' + (x + w / 2) + '" y="' + (H - 6) + '" text-anchor="middle">' + dateOf(D.start + i * D.week) + '</text>';
  });
  // The fix, as a line in the week it was marked.
  const dec = site && decision(site);
  if (dec && dec.status === 'fixed' && dec.fixed_at >= D.start) {
    const fx = padL + ((dec.fixed_at - D.start) / D.week) * bw;
    out += '<line x1="' + fx + '" x2="' + fx + '" y1="' + padT + '" y2="' + (H - padB) + '" stroke="var(--good)" stroke-width="2" stroke-dasharray="4 3"/><text x="' + (fx + 5) + '" y="' + (padT + 10) + '" style="fill:var(--good)">fixed ' + esc(dec.fixed_version) + '</text>';
  }
  svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
  svg.innerHTML = out;
}

function spark(site) {
  const w = weeksOf(site), max = Math.max(1, ...w);
  return '<svg class="spark" width="96" height="22" viewBox="0 0 96 22" aria-hidden="true">' + w.map((n, i) => {
    const h = n ? Math.max(2, (n / max) * 20) : 1;
    return '<rect x="' + (i * 8) + '" y="' + (21 - h) + '" width="6" height="' + h + '" rx="1" fill="' + (n ? 'var(--accent)' : 'var(--line)') + '"/>';
  }).join('') + '</svg>';
}

function status(s) {
  const d = decision(s.site);
  if (d.status === 'fixed' && s.after_fix > 0) return '<span class="chip again">Reported after fix ' + esc(d.fixed_version) + '</span>';
  if (d.status === 'fixed') return '<span class="chip fixed">Fixed in ' + esc(d.fixed_version) + '</span>';
  if (d.status === 'ignored') return '<span class="chip ignored">Ignored</span>';
  if (s.first_at >= D.now - 7 * 864e5) return '<span class="chip new">New site</span>';
  return '<span class="chip open">Open</span>';
}

function renderRows() {
  if (!D.sites.length) { $('rows').innerHTML = '<tr><td colspan="9" class="empty">No reports yet. They show up here as soon as someone sends one from the extension.</td></tr>'; return; }
  $('rows').innerHTML = D.sites.map((s) => {
    const d = decision(s.site);
    const now = d.status === 'fixed' ? s.after_fix : s.total;
    return '<tr tabindex="0" data-site="' + esc(s.site) + '"' + (s.site === selected ? ' class="sel"' : '') + '><td class="site">' + esc(s.site) + '</td><td>' + status(s) + '</td><td>' + spark(s.site) + '</td><td class="num">' + s.d7 + '</td><td class="num">' + s.d30 + '</td><td class="num">' + s.total + '</td><td class="num"><b>' + now + '</b></td><td class="num">' + (s.no_site_subs || 0) + '</td><td class="muted">' + ago(s.last_at) + '</td></tr>';
  }).join('');
  for (const tr of $('rows').querySelectorAll('tr[data-site]')) {
    const pick = () => { selected = tr.dataset.site === selected ? '' : tr.dataset.site; history.replaceState(null, '', selected ? '#' + encodeURIComponent(selected) : location.pathname); render(); if (selected) $('detailCard').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); };
    tr.addEventListener('click', pick);
    tr.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
  }
}

function renderDetail() {
  const card = $('detailCard');
  const s = D.sites.find((x) => x.site === selected);
  if (!s) { card.hidden = true; return; }
  card.hidden = false;
  const d = decision(s.site);
  const reps = D.recent.filter((r) => r.site === s.site);
  const byProblem = {};
  for (const r of D.weekly) if (r.site === s.site) byProblem[r.problem] = (byProblem[r.problem] || 0) + r.n;
  const maxP = Math.max(1, ...Object.values(byProblem));
  card.innerHTML = '<div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:center"><h2>' + esc(s.site) + ' ' + status(s) + '</h2><button id="closeDetail">Close</button></div>'
    + '<div class="detail"><div style="display:grid;gap:12px;min-width:0">'
    + '<div class="bars">' + Object.entries(D.problems).map(([k, v]) => '<div class="bar"><span>' + esc(v) + '</span><i style="width:' + ((byProblem[k] || 0) / maxP * 100) + '%;background:' + COLORS[k] + '"></i><b>' + (byProblem[k] || 0) + '</b></div>').join('') + '</div>'
    + '<p class="muted" style="margin:0">' + s.total + ' reports in all. The extension saw no video in ' + (s.no_video || 0) + ', and no subtitles came from the site in ' + (s.no_site_subs || 0) + '.</p>'
    + ccTally(reps)
    + '<form class="form" id="siteForm"><label>Fixed in <input name="version" placeholder="1.0.20" value="' + esc(d.fixed_version || D.latestVersion) + '"></label>'
    + '<input name="note" placeholder="Note for yourself (optional)" value="' + esc(d.note || '') + '">'
    + '<button class="primary" name="act" value="fixed">Mark fixed</button><button name="act" value="ignored">Ignore</button>' + (d.status !== 'open' ? '<button name="act" value="open">Reopen</button>' : '') + '</form>'
    + '<p class="muted" id="formMsg" style="margin:0"></p></div>'
    + '<div class="list">' + (reps.length ? reps.map((r) => repHtml(r, false)).join('') : '<p class="muted">No recent reports with details.</p>') + '</div></div>';
  $('closeDetail').addEventListener('click', () => { selected = ''; history.replaceState(null, '', location.pathname); render(); });
  $('siteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, act = e.submitter && e.submitter.value;
    const res = await fetch(location.origin + '/admin/api/site', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' },
      body: JSON.stringify({ ext: D.ext, site: s.site, status: act, fixedVersion: f.version.value.trim(), note: f.note.value.trim() }) });
    const r = await res.json();
    if (r.error) { $('formMsg').textContent = act === 'fixed' ? 'Write the version like 1.0.20.' : 'Could not save.'; return; }
    load();
  });
}

// "Does the player have a CC button?" over the site's recent reports: "yes, and they are on" points at our bug.
function ccTally(reps) {
  const n = {};
  for (const r of reps) if (r.cc) n[r.cc] = (n[r.cc] || 0) + 1;
  const parts = Object.keys(D.cc).filter((k) => n[k]).map((k) => esc(D.cc[k]) + ': <b>' + n[k] + '</b>');
  return parts.length ? '<p class="muted" style="margin:0">CC button (recent reports): ' + parts.join(' · ') + '</p>' : '';
}

function repHtml(r, showSite) {
  const checks = [r.video === 1 ? 'video seen' : r.video === 0 ? 'no video' : '', r.site_subs === 1 ? 'site subtitles came' : r.site_subs === 0 ? 'no site subtitles' : '', r.auto_captions === 1 ? 'automatic captions' : r.auto_captions === 0 ? 'not automatic captions' : ''].filter(Boolean).join(', ');
  return '<div class="rep"><div><b>' + esc(D.problems[r.problem] || r.problem) + '</b>' + (showSite ? ' on <b>' + esc(r.site) + '</b>' : '') + '</div>'
    + (r.cc ? '<div>CC button: <b>' + esc(D.cc[r.cc] || r.cc) + '</b></div>' : '')
    + (r.details ? '<div>What exactly: <b>' + esc(r.details.split(',').map((k) => (D.details[r.problem] || {})[k] || k).join(', ')) + '</b></div>' : '')
    + (r.translator ? '<div>Translator: <b>' + esc(r.translator + (r.model ? ' (' + r.model + ')' : '')) + '</b></div>' : '')
    + (r.errorText ? '<div>Last error: <b>' + esc(r.errorText) + '</b></div>' : '')
    + (r.note ? '<q>' + esc(r.note) + '</q>' : '')
    + '<div class="meta">' + [dateOf(r.created_at), checks, r.version && 'v' + r.version, r.browser, r.os, r.ui_lang && 'UI ' + r.ui_lang, r.translate_to && 'to ' + r.translate_to].filter(Boolean).map(esc).join(' · ') + '</div></div>';
}

function renderRecent() {
  $('recent').innerHTML = D.recent.length ? D.recent.slice(0, 40).map((r) => repHtml(r, true)).join('') : '<p class="muted">Nothing yet.</p>';
}

window.addEventListener('resize', () => D && drawChart($('chart'), selected || null));
load();
</script>
</body>
</html>`;
