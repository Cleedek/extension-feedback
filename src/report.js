// Problem reports from inside an extension: saved in D1 (env.DB), counted per site.
// Every new report is emailed right away. On top of that, one extra email when a
// site gets ALERT_AT reports in a week, and every Monday a summary when the week
// had WEEKLY_AT or more.

import { EXTENSIONS, clean } from './shared.js';

export const PROBLEMS = {
  no_subs: 'Subtitles don’t show',
  bad_translation: 'Translation is wrong',
  timing: 'Subtitles are out of sync',
  other: 'Something else',
};
export const ALERT_AT = 5;
export const WEEKLY_AT = 5;
const DAY = 24 * 3600 * 1000;
const WEEK = 7 * DAY;
const SITE = /^(?=.{3,253}$)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
export const DASHBOARD = 'https://feedback.cleedek.com/admin';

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
  const res = await env.DB.prepare(
    `INSERT OR IGNORE INTO reports (created_at, ext, site, problem, video, site_subs, version, version_num, browser, os, ui_lang, translate_to, note, dedupe)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(now, ext, site, problem, bit(data?.checks?.video), bit(data?.checks?.siteSubs), version, versionNum(version),
    clean(data?.browser, 60), clean(data?.os, 30), clean(data?.lang, 12), clean(data?.translateTo, 12),
    clean(data?.note, 1000) || null, dedupe).run();
  const added = (res?.meta?.changes ?? 1) > 0;
  if (added) {
    await mailReport(env, { ext, site, problem, version, data });
    await maybeAlert(env, ext, site, now);
  }
  return { ok: true, duplicate: !added };
}

const yesNo = (v) => (v === true ? 'yes' : v === false ? 'no' : 'unknown');

async function mailReport(env, { ext, site, problem, version, data }) {
  const marked = await env.DB.prepare('SELECT status FROM sites WHERE ext = ? AND site = ?').bind(ext, site).first();
  if (marked?.status === 'ignored') return;
  const note = clean(data?.note, 1000);
  const tech = [['Version', version], ['Browser', clean(data?.browser, 60)], ['System', clean(data?.os, 30)],
    ['Extension language', clean(data?.lang, 12)], ['Translates to', clean(data?.translateTo, 12)]]
    .filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  await sendMail(env, `${EXTENSIONS[ext]} problem: ${PROBLEMS[problem]} on ${site}`, [
    note ? `"${note}"` : '(no message written)',
    '',
    `Site: ${site}`,
    `Problem: ${PROBLEMS[problem]}`,
    `Video found: ${yesNo(data?.checks?.video)}`,
    `Subtitles from the site: ${yesNo(data?.checks?.siteSubs)}`,
    ...tech,
    '',
    'Sent from the problem report inside the extension. There is no email address to reply to.',
    `Dashboard: ${DASHBOARD}#${encodeURIComponent(site)}`,
  ].join('\n'));
}

// Reports that still count for a site: after it was marked fixed, only those
// from the fixed version or newer (older copies of the extension don't count).
const COUNTS = `(s.fixed_num IS NULL OR r.version_num >= s.fixed_num)`;

async function maybeAlert(env, ext, site, now) {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n, s.status AS status, s.alerted_at AS alerted, s.fixed_version AS fixed
     FROM reports r LEFT JOIN sites s ON s.ext = r.ext AND s.site = r.site
     WHERE r.ext = ? AND r.site = ? AND r.created_at >= ? AND ${COUNTS}`,
  ).bind(ext, site, now - WEEK).first();
  if (!row || row.n < ALERT_AT || row.status === 'ignored' || (row.alerted && row.alerted > now - WEEK)) return;
  await env.DB.prepare(
    `INSERT INTO sites (ext, site, alerted_at) VALUES (?, ?, ?)
     ON CONFLICT (ext, site) DO UPDATE SET alerted_at = excluded.alerted_at`,
  ).bind(ext, site, now).run();
  const name = EXTENSIONS[ext];
  const after = row.status === 'fixed' ? ` It was marked fixed in ${row.fixed}, and these come from that version or newer.` : '';
  await sendMail(env, `${name}: ${site} has ${row.n} problem reports this week`,
    `${row.n} people reported a problem on ${site} in the last 7 days.${after}\n\nOpen the dashboard: ${DASHBOARD}#${encodeURIComponent(site)}`);
}

async function sendMail(env, subject, text) {
  try { await env.EMAIL.send({ to: env.TO, from: env.FROM, subject, text }); }
  catch (error) { console.error('send failed', error?.message); }
}

// ---------- the Monday summary ----------

export async function weekly(env, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `SELECT r.ext, r.site,
       SUM(r.created_at >= ?1) AS week,
       SUM(r.created_at < ?1) AS before,
       SUM(r.created_at >= ?1 AND r.site_subs = 0) AS no_subs,
       (SELECT MIN(created_at) FROM reports f WHERE f.ext = r.ext AND f.site = r.site) AS first,
       s.status, s.fixed_version
     FROM reports r LEFT JOIN sites s ON s.ext = r.ext AND s.site = r.site
     WHERE r.created_at >= ?2 AND ${COUNTS} AND COALESCE(s.status, 'open') != 'ignored'
     GROUP BY r.ext, r.site HAVING week > 0 ORDER BY week DESC`,
  ).bind(now - WEEK, now - 2 * WEEK).all();
  const total = results.reduce((n, r) => n + r.week, 0);
  if (total < WEEKLY_AT) return { sent: false, total };

  const lines = [];
  for (const ext of Object.keys(EXTENSIONS)) {
    const rows = results.filter((r) => r.ext === ext);
    if (!rows.length) continue;
    lines.push(`${EXTENSIONS[ext]}`, '');
    for (const r of rows.slice(0, 15)) {
      const change = r.first >= now - WEEK ? 'new site' : `${r.week - r.before >= 0 ? '+' : ''}${r.week - r.before} vs last week`;
      const fixed = r.status === 'fixed' ? `, still reported after the fix in ${r.fixed_version}` : '';
      lines.push(`  ${r.site.padEnd(28)} ${String(r.week).padStart(3)}   (${change}; no subtitles from the site: ${r.no_subs}${fixed})`);
    }
    if (rows.length > 15) lines.push(`  …and ${rows.length - 15} more sites`);
    lines.push('');
  }
  lines.push(`Dashboard: ${DASHBOARD}`);
  await sendMail(env, `Problem reports: ${total} this week`, lines.join('\n'));
  return { sent: true, total };
}
