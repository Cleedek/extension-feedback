import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { saveReport } from '../src/report.js';
import { setSite } from '../src/admin.js';
import { saveLanguage } from '../src/language.js';
import { keep, digest, DIGEST_EVERY } from '../src/inbox.js';
import { localD1 } from './d1.mjs';

const DAY = 864e5;
const NOW = Date.UTC(2026, 10, 16, 7);
let n = 0;
function env() {
  const sent = [];
  return {
    sent, DB: localD1(), TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'secret-pass',
    LIMIT: { limit: async () => ({ success: true }) },
    EMAIL: { send: async (mail) => { sent.push(mail); } },
  };
}
const report = (e, site, at, over = {}) => saveReport({
  ext: 'subtitle-overlay', site, problem: 'no_subs', key: (++n).toString(16).padStart(16, '0'),
  checks: { video: true, siteSubs: false }, version: '1.0.19', ...over,
}, e, at);
const msg = (e, at, over = {}) => keep(e, { kind: 'feedback', ext: 'edge-trim', tag: 'idea', note: 'Add a dark mode', subject: 'Edge Trim: idea', body: 'Add a dark mode\n---', ...over }, at);
const gone = (e, at, over = {}) => keep(e, { kind: 'uninstall', ext: 'subtitle-overlay', tag: "doesn't work on a site", site: 'max.com', note: '', subject: '[Uninstall]', body: '...', ...over }, at);

test('the first summary covers the last 3 days and groups everything', async () => {
  const e = env();
  await msg(e, NOW - DAY, { replyTo: 'fan@example.com', note: 'Please add WebP' });
  await msg(e, NOW - DAY / 2);
  await gone(e, NOW - DAY);
  await gone(e, NOW - DAY, { site: 'hbo.com', note: 'Nefunguje na HBO' });
  await gone(e, NOW - 2 * DAY, { tag: 'too complicated', site: '' });
  for (let i = 0; i < 5; i++) await report(e, 'max.com', NOW - (i * 0.3 + 0.01) * DAY);
  await report(e, 'ivysilani.cz', NOW - DAY, { note: 'Žádné titulky' });
  await saveLanguage(e, { ext: 'subtitle-overlay', picked: { key: 'ur', typed: '' }, pageLang: 'en', email: '', version: '1.0.19' }, NOW - DAY);
  await msg(e, NOW - 10 * DAY, { note: 'old one, from before' });
  assert.equal(e.sent.length, 1, 'the one with a reply address was emailed right away');
  e.sent.length = 0;

  const r = await digest(e, NOW);
  assert.deepEqual(r, { sent: true, total: 11 });
  assert.equal(e.sent.length, 1);
  const { subject, text, to } = e.sent[0];
  assert.equal(to, 'owner@example.com');
  assert.match(subject, /^Feedback summary 13 Nov to 16 Nov: 1 to reply, 3 removed, 6 reports, 2 messages$/);
  assert.match(text, /Edge Trim\s+2 messages/);
  assert.match(text, /Subtitle Overlay\s+3 uninstall answers · 6 problem reports/);
  assert.match(text, /WAITING FOR YOUR REPLY \(1\)[\s\S]*Reply to: fan@example\.com\n\s+"Please add WebP"/);
  assert.match(text, /2  doesn't work on a site \(max\.com, hbo\.com\)/);
  assert.match(text, /1  too complicated/);
  assert.match(text, /"Nefunguje na HBO"/);
  assert.match(text, /MESSAGES \(1\)[\s\S]*"Add a dark mode"/);
  assert.match(text, /max\.com\s+5\s+Subtitle Overlay \(new site; 5 or more, look at it/);
  assert.match(text, /ivysilani\.cz, Subtitles don.t show: "Žádné titulky"/);
  assert.match(text, /Urdu \(ur\) 1/);
  assert.doesNotMatch(text, /old one/);
  assert.match(text, /feedback\.cleedek\.com\/admin#inbox/);
});

test('waits 3 days between summaries, sends nothing when nothing is new', async () => {
  const e = env();
  await msg(e, NOW - DAY);
  assert.equal((await digest(e, NOW)).sent, true);
  await msg(e, NOW + DAY / 2);
  assert.deepEqual(await digest(e, NOW + DAY), { sent: false, reason: 'early' });
  assert.deepEqual(await digest(e, NOW + 2 * DAY), { sent: false, reason: 'early' });
  // The cron runs daily at the same hour, so a run a little before exactly 3 days still counts.
  const r = await digest(e, NOW + DIGEST_EVERY - 60e3);
  assert.deepEqual(r, { sent: true, total: 1 }, 'only what came after the last summary');
  assert.deepEqual(await digest(e, NOW + 7 * DAY), { sent: false, reason: 'empty' });
  assert.equal(e.sent.length, 2);
  // Something arrives on day 8: it goes out the next morning, since 3 days have long passed.
  await msg(e, NOW + 8 * DAY);
  assert.equal((await digest(e, NOW + 9 * DAY)).sent, true);
});

test('a failed send keeps the items for the next try', async () => {
  const e = env();
  await msg(e, NOW - DAY);
  e.EMAIL.send = async () => { throw new Error('down'); };
  await assert.rejects(digest(e, NOW));
  e.EMAIL.send = async (m) => { e.sent.push(m); };
  assert.deepEqual(await digest(e, NOW + DAY), { sent: true, total: 1 });
});

test('fixed sites count only newer reports, ignored ones not at all', async () => {
  const e = env();
  for (let i = 0; i < 3; i++) await report(e, 'skyshowtime.com', NOW - 20 * DAY);
  await setSite(e, { ext: 'subtitle-overlay', site: 'skyshowtime.com', status: 'fixed', fixedVersion: '1.0.20' }, NOW - 10 * DAY);
  await report(e, 'skyshowtime.com', NOW - DAY, { version: '1.0.19' });
  await report(e, 'skyshowtime.com', NOW - DAY, { version: '1.0.20' });
  await setSite(e, { ext: 'subtitle-overlay', site: 'spam.example', status: 'ignored' }, NOW - 10 * DAY);
  await report(e, 'spam.example', NOW - DAY);
  await digest(e, NOW);
  const text = e.sent[0].text;
  assert.match(text, /skyshowtime\.com\s+1\s+Subtitle Overlay \(before: 0; still reported after the fix in 1\.0\.20/);
  assert.doesNotMatch(text, /spam\.example/);
});

test('items older than 180 days are deleted', async () => {
  const e = env();
  await msg(e, NOW - 200 * DAY);
  await msg(e, NOW - 100 * DAY);
  await digest(e, NOW);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM inbox').get().n, 1);
});

test('long lists are cut, with a pointer to the dashboard', async () => {
  const e = env();
  for (let i = 0; i < 30; i++) await msg(e, NOW - DAY + i, { note: `idea ${i}` });
  await digest(e, NOW);
  assert.match(e.sent[0].text, /…and 5 more on the dashboard/);
});

test('the dashboard shows the inbox, marks answered and can send the summary now', async () => {
  const e = env();
  // Date.now(): "send the summary now" looks back from the real time, not NOW.
  await msg(e, Date.now() - DAY, { replyTo: 'fan@example.com' });
  e.sent.length = 0;
  const auth = { Authorization: 'Basic ' + btoa('x:secret-pass') };
  const data = await (await worker.fetch(new Request('https://feedback.cleedek.com/admin/api/data?ext=edge-trim', { headers: auth }), e)).json();
  assert.equal(data.inbox.length, 1);
  assert.equal(data.inbox[0].reply_to, 'fan@example.com');
  assert.equal(data.digestAt, 0);
  const call = (body, h = { 'X-Admin': '1' }) => worker.fetch(new Request('https://feedback.cleedek.com/admin/api/inbox', {
    method: 'POST', headers: { ...auth, ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), e);
  assert.equal((await call({ id: data.inbox[0].id, replied: true }, {})).status, 403, 'needs the page header');
  assert.equal((await call({ id: data.inbox[0].id, replied: true })).status, 200);
  assert.ok(e.DB.raw.prepare('SELECT replied_at FROM inbox').get().replied_at > 0);
  const r = await (await call({ digest: true })).json();
  assert.equal(r.sent, true);
  assert.equal(e.sent.length, 1);
  const page = await (await worker.fetch(new Request('https://feedback.cleedek.com/admin', { headers: auth }), e)).text();
  assert.match(page, /id="inbox"/);
});

test('the daily cron runs the summary', async () => {
  const e = env();
  await msg(e, Date.now() - DAY);
  const waits = [];
  await worker.scheduled({}, e, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
  assert.equal(e.sent.length, 1);
  assert.match(e.sent[0].subject, /Feedback summary/);
});
