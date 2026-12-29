import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { errorText, saveReport, versionNum } from '../src/report.js';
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
  assert.equal(e.sent.length, 0, 'no email right away');
  const item = e.DB.raw.prepare('SELECT * FROM inbox').get();
  assert.equal(item.kind, 'report');
  assert.equal(item.site, 'max.com');
  assert.equal(item.note, 'Nic se nestalo');
  assert.match(item.subject, /Subtitle Overlay problem: .* on max\.com/);
  assert.match(item.body, /Subtitles from the site: no/);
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
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM inbox').get().n, 1, 'a duplicate adds nothing to the inbox');
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 1);
});

test('ignored sites stay out of the inbox', async () => {
  const e = env();
  await setSite(e, { ext: 'subtitle-overlay', site: 'spam.example', status: 'ignored' }, NOW);
  for (let i = 0; i < 6; i++) await saveReport(report({ site: 'spam.example' }), e, NOW);
  assert.equal(e.sent.length, 0);
  assert.equal(e.DB.raw.prepare('SELECT COUNT(*) AS n FROM inbox').get().n, 0);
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

test('a report keeps the CC answer and the chips, and an email goes to the inbox only', async () => {
  const e = env();
  await saveReport(report({ cc: 'on', email: 'fan@example.com' }), e, NOW);
  await saveReport(report({ site: 'viki.com', problem: 'timing', details: ['late', 'late', 'bogus'], cc: 'on' }), e, NOW);
  await saveReport(report({ site: 'bilibili.com', email: 'not an email' }), e, NOW);
  const rows = e.DB.raw.prepare('SELECT site, cc, details FROM reports ORDER BY id').all();
  assert.deepEqual(rows.map((r) => [r.site, r.cc, r.details]), [['max.com', 'on', null], ['viki.com', null, 'late'], ['bilibili.com', null, null]]);
  const inbox = e.DB.raw.prepare('SELECT body, reply_to FROM inbox ORDER BY id').all();
  assert.match(inbox[0].body, /Player has a CC button: yes, and they are on/);
  assert.match(inbox[0].body, /Wants to hear when it's fixed: fan@example\.com/);
  assert.equal(inbox[0].reply_to, 'fan@example.com');
  assert.equal(e.sent.length, 1); // emailed right away, so Filip can answer
  assert.match(inbox[1].body, /What exactly: they come late\n/);
  assert.equal(inbox[2].reply_to, null);
  assert.equal(JSON.stringify(e.DB.raw.prepare('SELECT * FROM reports').all()).includes('fan@'), false);
});

test('a report says which translator was chosen, its last error and whether the captions were automatic', async () => {
  const e = env();
  await worker.fetch(post('/report', report({ translator: 'gemini', model: 'gemini-2.5-flash', error: 'limit', autoCaptions: true })), e);
  await saveReport(report({ site: 'viki.com', translator: 'local', model: 'other', error: 'google-http-502', autoCaptions: false }), e, NOW);
  const rows = e.DB.raw.prepare('SELECT translator, model, error, auto_captions FROM reports ORDER BY id').all().map((r) => Object.values(r));
  assert.deepEqual(rows, [['gemini', 'gemini-2.5-flash', 'limit', 1], ['local', 'other', 'google-http-502', 0]]);
  const [first, second] = e.DB.raw.prepare('SELECT body FROM inbox ORDER BY id').all();
  assert.match(first.body, /Automatic captions: yes\nTranslator: Gemini \(gemini-2\.5-flash\)\nLast error: too many requests or limit used up \(limit\)\n/);
  assert.match(second.body, /Automatic captions: no\nTranslator: Local model \(other\)\nLast error: Google: HTTP 502 \(google-http-502\)\n/);
  const { recent } = await data(e, 'subtitle-overlay', NOW);
  assert.deepEqual(recent.map((r) => [r.translator, r.errorText]).sort(), [['Gemini', 'too many requests or limit used up'], ['Local model', 'Google: HTTP 502']]);
});

test('reports from older versions still work, and unexpected values are left out, not stored', async () => {
  const e = env();
  assert.equal((await worker.fetch(post('/report', report()), e)).status, 200);
  await saveReport(report({ site: 'viki.com', translator: 'toString', model: 'x', error: 'constructor', autoCaptions: 'yes' }), e, NOW);
  await saveReport(report({ site: 'bilibili.com', translator: 'openai', model: 'http://10.0.0.1/my model', error: 'Error: key sk-123 refused', autoCaptions: null }), e, NOW);
  await saveReport(report({ site: 'ted.com', translator: ['gemini'], model: {}, error: ['limit'] }), e, NOW);
  const rows = e.DB.raw.prepare('SELECT translator, model, error, auto_captions FROM reports ORDER BY id').all().map((r) => Object.values(r));
  assert.deepEqual(rows, [[null, null, null, null], [null, null, null, null], ['openai', null, null, null], [null, null, null, null]]);
  const bodies = e.DB.raw.prepare('SELECT body FROM inbox ORDER BY id').all().map((r) => r.body);
  assert.doesNotMatch(bodies[0], /Translator|Last error|Automatic captions/);
  assert.doesNotMatch(bodies.join(), /sk-123|10\.0\.0\.1/);
  assert.equal(errorText('http-999'), '');
});
