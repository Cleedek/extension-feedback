import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { data } from '../src/admin.js';
import { keep } from '../src/inbox.js';
import { sendReply } from '../src/reply.js';
import { localD1 } from './d1.mjs';

const BASE = 'https://feedback.cleedek.com';
function env() {
  const sent = [];
  return { sent, DB: localD1(), TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'secret-pass',
    LIMIT: { limit: async () => ({ success: true }) }, EMAIL: { send: async (mail) => { sent.push(mail); } } };
}
const add = async (e, over = {}) => {
  await keep(e, { kind: 'report', ext: 'subtitle-overlay', site: 'site.com', subject: 's', body: 'Extension language: mn', replyTo: 'ana@example.com', ...over });
  e.sent.length = 0; // the heads-up to Filip
  return e.DB.raw.prepare('SELECT MAX(id) AS id FROM inbox').get().id;
};
const row = (e, id) => e.DB.raw.prepare('SELECT * FROM inbox WHERE id = ?').get(id);

test('a reply goes to the saved address once, is kept with the message and marks it answered', async () => {
  const e = env(), id = await add(e);
  const body = { id, subject: 'Fixed\nBcc: x@example.com', text: 'Hi', to: 'other@example.com' };
  const both = await Promise.all([sendReply(e, body), sendReply(e, body)]);
  assert.deepEqual(both.map((r) => r.ok || r.error).sort(), ['answered', true].sort());
  assert.deepEqual(e.sent, [{ to: 'ana@example.com', from: 'feedback@cleedek.com', subject: 'Fixed Bcc: x@example.com', text: 'Hi' }]);
  assert.ok(row(e, id).replied_at);
  assert.match(row(e, id).body, /--- Your reply, \d{4}-\d\d-\d\d ---\nFixed/);
});

test('a failed send leaves the message waiting, without the text in it', async () => {
  const e = env(), id = await add(e);
  e.EMAIL = { send: async () => { throw Object.assign(new Error('down'), { code: 'E_X' }); } };
  assert.deepEqual(await sendReply(e, { id, subject: 'a', text: 'b' }), { error: 'send', lastError: 'E_X' });
  assert.equal(row(e, id).replied_at, null);
  assert.equal(row(e, id).body, 'Extension language: mn');
});

test('refuses empty or too long texts, messages without an address, app reviews and language waiters', async () => {
  const e = env(), id = await add(e);
  for (const bad of [{}, { id }, { id, subject: 'a', text: ' ' }, { id, subject: 'a', text: 'x'.repeat(5001) }, { id: '1', subject: 'a', text: 'b' }]) {
    assert.equal((await sendReply(e, bad)).error, 'fields');
  }
  const ask = (n) => sendReply(e, { id: n, subject: 'a', text: 'b' });
  assert.equal((await ask(999)).error, 'unknown');
  assert.equal((await ask(await add(e, { replyTo: '' }))).error, 'unknown');
  assert.equal((await ask(await add(e, { kind: 'review', ext: 'some-app' }))).error, 'unknown');
  assert.equal((await ask(await add(e, { kind: 'uninstall', body: 'Reason: x\nLanguage: Urdu\n\n---' }))).error, 'language');
  assert.equal(e.sent.length, 0);
});

test('the route needs the password and the header; the dashboard data names the language', async () => {
  const e = env(), id = await add(e);
  const call = (headers) => worker.fetch(new Request(`${BASE}/admin/api/reply`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ id, subject: 'a', text: 'b' }) }), e);
  const auth = { Authorization: 'Basic ' + btoa('x:secret-pass') };
  assert.equal((await data(e, 'subtitle-overlay')).inbox[0].lang, 'mn');
  assert.equal((await call({})).status, 401);
  assert.equal((await call(auth)).status, 403);
  assert.equal(e.sent.length, 0);
  assert.equal((await call({ ...auth, 'X-Admin': '1' })).status, 200);
  assert.equal(e.sent.length, 1);
});

test('the script on the dashboard page is valid', async () => {
  const res = await worker.fetch(new Request(`${BASE}/admin`, { headers: { Authorization: 'Basic ' + btoa('x:secret-pass') } }), env());
  const script = /<script>([\s\S]*)<\/script>/.exec(await res.text())[1];
  assert.doesNotThrow(() => new Function(script));
});

test('someone waiting for an answer never falls out of the inbox, however many came after them', async () => {
  const e = env(), id = await add(e);
  await add(e, { ext: 'snap-translate' });
  const put = e.DB.raw.prepare("INSERT INTO inbox (created_at, kind, ext, subject, body) VALUES (?, 'uninstall', 'subtitle-overlay', 's', 'b')");
  for (let k = 0; k < 520; k++) put.run(Date.now() + 1000 + k);
  const d = await data(e, 'subtitle-overlay');
  assert.equal(d.inbox.length, 500);
  assert.equal(d.inbox.at(-1).id, id);
  assert.deepEqual(d.toReply, { 'subtitle-overlay': 1, 'snap-translate': 1 });
});
