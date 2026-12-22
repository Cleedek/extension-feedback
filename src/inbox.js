// Instead of one email per message, everything for Filip is kept in the inbox table and a
// summary goes out every DIGEST_EVERY (the daily cron in wrangler.jsonc checks whether it is time).
// The full list is on the dashboard (/admin, Inbox). No AI: the summary is counts, groups and quotes.

import { EXTENSIONS } from './shared.js';
import { englishName } from './language.js';

const DAY = 864e5;
export const DIGEST_EVERY = 3 * DAY;
// The cron runs once a day at the same hour, so "3 days" may arrive a few minutes early.
const SLACK = 2 * 3600e3;
export const KEEP_DAYS = 180;
// How many entries each part of the email lists before "…and N more on the dashboard".
const LIST = 25;
const QUOTE = 300;
export const DASHBOARD = 'https://feedback.cleedek.com/admin';

// Saves one item. If the database fails, falls back to the old way (an email right away) so nothing is lost.
// Throws only when both fail, so the caller can tell the person to try again.
// Someone who left an address waits for an answer, so that one is also emailed right away (Reply in the mail
// app goes straight to them) and still shows in the summary and on the dashboard. waits = false skips that
// (the goodbye page's "My language was missing", whose address is only for the release email).
export async function keep(env, { kind, ext, tag = '', site = '', note = '', subject, body, replyTo = '', waits = true }, now = Date.now()) {
  const mail = { to: env.TO, from: env.FROM, subject, text: body, ...(replyTo ? { replyTo } : {}) };
  try {
    await env.DB.prepare(
      `INSERT INTO inbox (created_at, kind, ext, tag, site, note, subject, body, reply_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(now, kind, ext, tag || null, site || null, note || null, subject, body, replyTo || null).run();
  } catch (error) {
    console.error('inbox save failed, emailing instead', error?.message);
    await env.EMAIL.send(mail);
    return;
  }
  if (!replyTo || !waits) return;
  // Saved already, so a failed send only loses the early heads-up, not the message: the person still gets thanks.
  try { await env.EMAIL.send({ ...mail, text: `${body}\n\nAnswered? Mark it on the dashboard: ${DASHBOARD}` }); }
  catch (error) { console.error('reply heads-up failed', error?.message); }
}

const getMeta = async (env, key) => (await env.DB.prepare('SELECT value FROM meta WHERE key = ?').bind(key).first())?.value;
const setMeta = (env, key, value) => env.DB.prepare(
  'INSERT INTO meta (key, value) VALUES (?1, ?2) ON CONFLICT (key) DO UPDATE SET value = ?2',
).bind(key, String(value)).run();

export const lastDigest = async (env) => Number(await getMeta(env, 'digest_at')) || 0;

// Called by the cron every day. Sends only when the last summary is DIGEST_EVERY old (or there never was one)
// and something new came in. Nothing new: nothing is sent, and it checks again tomorrow.
export async function digest(env, now = Date.now(), { force = false } = {}) {
  await env.DB.prepare('DELETE FROM inbox WHERE created_at < ?').bind(now - KEEP_DAYS * DAY).run();
  const last = await lastDigest(env);
  if (!force && last && now - last < DIGEST_EVERY - SLACK) return { sent: false, reason: 'early' };
  const since = last || now - DIGEST_EVERY;

  const { results: items } = await env.DB.prepare(
    'SELECT * FROM inbox WHERE created_at >= ? AND created_at < ? ORDER BY created_at',
  ).bind(since, now).all();
  if (!items.length) return { sent: false, reason: 'empty' };

  const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM inbox WHERE created_at >= ? AND created_at < ?')
    .bind(since - (now - since), since).first();
  const { results: sites } = await env.DB.prepare(
    `SELECT r.ext, r.site, COUNT(*) AS n, SUM(r.site_subs = 0) AS no_subs, s.status, s.fixed_version,
       (SELECT COUNT(*) FROM reports p WHERE p.ext = r.ext AND p.site = r.site AND p.created_at >= ?3 AND p.created_at < ?1) AS prev,
       (SELECT MIN(created_at) FROM reports f WHERE f.ext = r.ext AND f.site = r.site) AS first
     FROM reports r LEFT JOIN sites s ON s.ext = r.ext AND s.site = r.site
     WHERE r.created_at >= ?1 AND r.created_at < ?2 AND COALESCE(s.status, 'open') != 'ignored'
       AND (s.fixed_num IS NULL OR r.version_num >= s.fixed_num)
     GROUP BY r.ext, r.site ORDER BY n DESC`,
  ).bind(since, now, since - (now - since)).all();
  const { results: langs } = await env.DB.prepare(
    `SELECT ext, lang_key, MAX(typed) AS typed, COUNT(*) AS n FROM language_requests
     WHERE created_at >= ? AND created_at < ? GROUP BY ext, lang_key ORDER BY n DESC`,
  ).bind(since, now).all();

  const mail = digestMail({ items, before: before?.n || 0, sites, langs, since, now });
  await env.EMAIL.send({ to: env.TO, from: env.FROM, subject: mail.subject, text: mail.text });
  await setMeta(env, 'digest_at', now);
  return { sent: true, total: items.length };
}

const day = (ms) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Prague' });
const short = (s) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > QUOTE ? `${t.slice(0, QUOTE - 1)}…` : t; };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const more = (n) => (n > LIST ? [`  …and ${n - LIST} more on the dashboard`] : []);
const KIND = { feedback: ['message', 'messages'], uninstall: ['uninstall answer', 'uninstall answers'], report: ['problem report', 'problem reports'],
  found: ['"found us" answer', '"found us" answers'] };

export function digestMail({ items, before, sites, langs, since, now }) {
  const count = (list, kind) => list.filter((i) => i.kind === kind).length;
  // A review's email is for Filip's questions, not someone waiting for a reply (review.js).
  const reply = items.filter((i) => i.reply_to && i.kind !== 'review');
  const L = [];
  const days = Math.max(1, Math.round((now - since) / DAY));
  L.push(`Feedback from ${day(since)} to ${day(now)} (${plural(days, 'day')})`, '');

  // At a glance: per extension, per kind.
  L.push('AT A GLANCE');
  for (const [ext, name] of Object.entries(EXTENSIONS)) {
    const mine = items.filter((i) => i.ext === ext);
    if (!mine.length) continue;
    const parts = Object.keys(KIND).map((k) => [count(mine, k), k]).filter(([n]) => n).map(([n, k]) => `${n} ${KIND[k][n === 1 ? 0 : 1]}`);
    L.push(`  ${name.padEnd(18)} ${parts.join(' · ')}`);
  }
  const trend = before ? ` (the ${plural(days, 'day')} before: ${before})` : '';
  L.push(`  Total ${items.length}${trend}`, '');

  // People who left an address first: they wait for an answer.
  if (reply.length) {
    L.push(`WAITING FOR YOUR REPLY (${reply.length})`);
    for (const i of reply.slice(0, LIST)) {
      L.push(`  • ${EXTENSIONS[i.ext]}, ${i.tag || i.kind}${i.site ? `, ${i.site}` : ''}, ${day(i.created_at)}. Reply to: ${i.reply_to}`);
      L.push(`    ${i.note ? `"${short(i.note)}"` : '(nothing written)'}`);
    }
    L.push(...more(reply.length), '');
  }

  // Uninstall answers: counted by reason, then the written notes.
  const gone = items.filter((i) => i.kind === 'uninstall');
  if (gone.length) {
    L.push(`WHY PEOPLE REMOVED AN EXTENSION (${gone.length})`);
    for (const [ext, name] of Object.entries(EXTENSIONS)) {
      const mine = gone.filter((i) => i.ext === ext);
      if (!mine.length) continue;
      L.push(`  ${name}`);
      const byReason = {};
      for (const i of mine) (byReason[i.tag || 'no reason'] ||= []).push(i);
      for (const [reason, list] of Object.entries(byReason).sort((a, b) => b[1].length - a[1].length)) {
        const where = [...new Set(list.map((i) => i.site).filter(Boolean))];
        L.push(`    ${String(list.length).padStart(3)}  ${reason}${where.length ? ` (${where.slice(0, 6).join(', ')}${where.length > 6 ? ', …' : ''})` : ''}`);
      }
    }
    const notes = gone.filter((i) => i.note && !i.reply_to);
    if (notes.length) {
      L.push('  What they wrote:');
      for (const i of notes.slice(0, LIST)) L.push(`    • ${EXTENSIONS[i.ext]}, ${i.tag}: "${short(i.note)}"`);
      L.push(...more(notes.length));
    }
    L.push('');
  }

  // Feedback form messages without an address (the ones with one are above).
  const msgs = items.filter((i) => i.kind === 'feedback' && !i.reply_to);
  if (msgs.length) {
    L.push(`MESSAGES (${msgs.length})`);
    for (const i of msgs.slice(0, LIST)) L.push(`  • ${EXTENSIONS[i.ext]}, ${i.tag}, ${day(i.created_at)}: "${short(i.note)}"`);
    L.push(...more(msgs.length), '');
  }

  // Reviews of the Mac apps: nothing is public until approved on the dashboard.
  const reviews = items.filter((i) => i.kind === 'review');
  if (reviews.length) {
    L.push(`NEW REVIEWS TO APPROVE (${reviews.length})`);
    for (const i of reviews.slice(0, LIST)) L.push(`  • ${i.subject}, ${day(i.created_at)}: ${i.note ? `"${short(i.note)}"` : '(stars only)'}`);
    L.push(...more(reviews.length), `  Approve or reject: ${DASHBOARD}#reviews`, '');
  }

  // Where new people found the extension (found.js): counts, then what they wrote (channels, links).
  const found = items.filter((i) => i.kind === 'found');
  if (found.length) {
    L.push(`WHERE PEOPLE FOUND YOU (${found.length})`);
    for (const [ext, name] of Object.entries(EXTENSIONS)) {
      const mine = found.filter((i) => i.ext === ext);
      if (!mine.length) continue;
      const by = {};
      for (const i of mine) by[i.tag] = (by[i.tag] || 0) + 1;
      L.push(`  ${name}: ${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(', ')}`);
    }
    const notes = found.filter((i) => i.note);
    if (notes.length) {
      L.push('  What they wrote:');
      for (const i of notes.slice(0, LIST)) L.push(`    • ${EXTENSIONS[i.ext]}, ${i.tag}: "${short(i.note)}"`);
      L.push(...more(notes.length));
    }
    L.push('');
  }

  // Problem reports: per site, busiest first, with what stands out.
  const reports = items.filter((i) => i.kind === 'report');
  if (reports.length) {
    L.push(`PROBLEM REPORTS (${plural(reports.length, 'report')} on ${plural(sites.length, 'site')})`);
    for (const s of sites.slice(0, LIST)) {
      const flags = [
        s.first >= since ? 'new site' : `before: ${s.prev}`,
        s.n >= 5 ? '5 or more, look at it' : '',
        s.status === 'fixed' ? `still reported after the fix in ${s.fixed_version}` : '',
        s.no_subs ? `no subtitles from the site in ${s.no_subs}` : '',
      ].filter(Boolean).join('; ');
      L.push(`  ${s.site.padEnd(28)} ${String(s.n).padStart(3)}   ${EXTENSIONS[s.ext]} (${flags})`);
    }
    L.push(...more(sites.length));
    const notes = reports.filter((i) => i.note);
    if (notes.length) {
      L.push('  What they wrote:');
      for (const i of notes.slice(0, LIST)) L.push(`    • ${i.site}, ${i.tag}: "${short(i.note)}"`);
      L.push(...more(notes.length));
    }
    L.push('');
  }

  if (langs.length) {
    L.push('MISSING LANGUAGES ASKED FOR');
    L.push(`  ${langs.map((l) => `${englishName(l.lang_key, l.typed)} ${l.n}`).join(', ')}`, '');
  }

  L.push(`Everything, with full texts: ${DASHBOARD}#inbox`);
  L.push('This summary comes every 3 days, only when something new arrived.');

  const head = [reply.length ? `${reply.length} to reply` : '', count(items, 'uninstall') ? `${count(items, 'uninstall')} removed` : '',
    count(items, 'report') ? `${count(items, 'report')} reports` : '', count(items, 'feedback') ? plural(count(items, 'feedback'), 'message') : '',
    count(items, 'review') ? plural(count(items, 'review'), 'review') : '',
    found.length ? `${found.length} found us` : ''].filter(Boolean).join(', ');
  return { subject: `Feedback summary ${day(since)} to ${day(now)}: ${head}`, text: L.join('\n') };
}
