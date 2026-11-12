import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { saveReport, weekly, versionNum } from '../src/report.js';
import { data, setSite } from '../src/admin.js';
import { localD1 } from './d1.mjs';

const ORIGIN = 'chrome-extension://abc';
const DAY = 864e5;
const NOW = Date.UTC(2026, 10, 16, 7);
let n = 0;
const key = () => (++n).toString(16).padStart(16, '0');
const report = (over = {}) => ({
  ext: 'subtitle-overlay', site: 'max.com', problem: 'no_subs', key: key(),
  checks: { video: true, siteSubs: false }, version: '1.0.19', browser: 'Chrome 142', os: 'macOS', lang: 'cs', translateTo: 'cs', ...over,
});
function env() {
  const sent = [];
  return {
    sent, DB: localD1(), TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'secret-pass',
    LIMIT: { limit: async () => ({ success: true }) },
    EMAIL: { send: async (mail) => { sent.push(mail); } },
  };
}
const post = (path, body) => new Request('https://feedback.cleedek.com' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ORIGIN }, body: JSON.stringify(body),
});

test('versions compare as numbers', () => {
  assert.equal(versionNum('1.0.19'), 1000019);
  assert.ok(versionNum('1.0.20') > versionNum('1.0.19'));
  assert.ok(versionNum('1.1') > versionNum('1.0.99'));
  assert.equal(versionNum('beta'), null);
});

test('a report is saved through the Worker and the extension may read the answer', async () => {
  const e = env();
  const res = await worker.fetch(post('/report', report({ site: 'www.Max.com', note: 'Nic se nestalo' })), e);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  const row = e.DB.raw.prepare('SELECT * FROM reports').get();
  assert.equal(row.site, 'max.com');
  assert.equal(row.site_subs, 0);
  assert.equal(row.version_num, 1000019);
  assert.equal(row.note, 'Nic se nestalo');
  assert.equal(e.sent.length, 1, 'every new report is emailed');
  assert.match(e.sent[0].subject, /Subtitle Overlay problem: .* on max\.com/);
  assert.match(e.sent[0].text, /"Nic se nestalo"/);
  assert.match(e.sent[0].text, /Subtitles from the site: no/);
});

test('refuses page addresses, unknown problems and websites', async () => {
  const e = env();
  for (const bad of [report({ site: 'https://max.com/movie/123' }), report({ problem: 'spam' }), report({ key: 'x' }), report({ ext: 'nope' })]) {
    assert.equal((await worker.fetch(post('/report', bad), e)).status, 400);
  }
  const res = await worker.fetch(new Request('https://feedback.cleedek.com/report', { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' }), e);
  assert.equal(res.status, 403);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 0);
});

test('the same install, site, problem and day counts once', async () => {
  const e = env();
  const r = report();
  assert.deepEqual(await saveReport(r, e, NOW), { ok: true, duplicate: false });
  assert.deepEqual(await saveReport(r, e, NOW), { ok: true, duplicate: true });
  assert.equal(e.sent.length, 1, 'a duplicate sends no second email');
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 1);
});

test('the 5th report on a site in a week emails once, a fix resets it', async () => {
  const e = env();
  const alerts = () => e.sent.filter((m) => /problem reports this week/.test(m.subject));
  for (let i = 0; i < 4; i++) await saveReport(report(), e, NOW - i * DAY);
  assert.equal(alerts().length, 0);
  await saveReport(report(), e, NOW);
  assert.equal(alerts().length, 1);
  assert.match(alerts()[0].subject, /max\.com has 5 problem reports/);
  await saveReport(report(), e, NOW);
  assert.equal(alerts().length, 1, 'not again the same week');

  // Fixed in 1.0.20: reports from 1.0.19 no longer count, newer ones do.
  await setSite(e, { ext: 'subtitle-overlay', site: 'max.com', status: 'fixed', fixedVersion: '1.0.20' }, NOW);
  for (let i = 0; i < 5; i++) await saveReport(report({ version: '1.0.19' }), e, NOW + DAY);
  assert.equal(alerts().length, 1);
  for (let i = 0; i < 5; i++) await saveReport(report({ version: '1.0.20' }), e, NOW + DAY);
  assert.equal(alerts().length, 2);
  assert.match(alerts()[1].text, /marked fixed in 1\.0\.20/);
});

test('ignored sites never email', async () => {
  const e = env();
  await setSite(e, { ext: 'subtitle-overlay', site: 'spam.example', status: 'ignored' }, NOW);
  for (let i = 0; i < 6; i++) await saveReport(report({ site: 'spam.example' }), e, NOW);
  assert.equal(e.sent.length, 0);
});

test('the Monday summary goes out only with 5 or more reports, and names new sites', async () => {
  const e = env();
  for (let i = 0; i < 4; i++) await saveReport(report({ site: 'disneyplus.com' }), e, NOW - 3 * DAY);
  assert.deepEqual(await weekly(e, NOW), { sent: false, total: 4 });
  await saveReport(report({ site: 'ivysilani.cz' }), e, NOW - DAY);
  await saveReport(report({ site: 'disneyplus.com' }), e, NOW - 10 * DAY);
  const res = await weekly(e, NOW);
  assert.deepEqual(res, { sent: true, total: 5 });
  const mail = e.sent.at(-1);
  assert.match(mail.subject, /5 this week/);
  assert.match(mail.text, /disneyplus\.com\s+4\s+\(\+3 vs last week/);
  assert.match(mail.text, /ivysilani\.cz\s+1\s+\(new site/);
  assert.match(mail.text, /feedback\.cleedek\.com\/admin/);
});

test('the dashboard needs the password and returns counts per site', async () => {
  const e = env();
  assert.equal((await worker.fetch(new Request('https://feedback.cleedek.com/admin'), e)).status, 401);
  const wrong = { Authorization: 'Basic ' + btoa('filip:nope') };
  assert.equal((await worker.fetch(new Request('https://feedback.cleedek.com/admin', { headers: wrong }), e)).status, 401);
  const auth = { Authorization: 'Basic ' + btoa('filip:secret-pass') };
  const page = await worker.fetch(new Request('https://feedback.cleedek.com/admin', { headers: auth }), e);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Problem reports/);

  await saveReport(report(), e, NOW - DAY);
  await saveReport(report({ problem: 'timing', site_subs: true }), e, NOW - 20 * DAY);
  const d = await data(e, 'subtitle-overlay', NOW);
  assert.equal(d.sites[0].site, 'max.com');
  assert.equal(d.sites[0].total, 2);
  assert.equal(d.sites[0].d7, 1);
  assert.equal(d.latestVersion, '1.0.19');

  // Changing a site needs the page's own header.
  const bare = new Request('https://feedback.cleedek.com/admin/api/site', { method: 'POST', headers: auth, body: '{}' });
  assert.equal((await worker.fetch(bare, e)).status, 403);
  const ok = new Request('https://feedback.cleedek.com/admin/api/site', {
    method: 'POST', headers: { ...auth, 'X-Admin': '1' },
    body: JSON.stringify({ ext: 'subtitle-overlay', site: 'max.com', status: 'fixed', fixedVersion: 'soon' }),
  });
  assert.deepEqual(await (await worker.fetch(ok, e)).json(), { error: 'fields' });
});
