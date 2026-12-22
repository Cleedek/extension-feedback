import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { data as dashboardData } from '../src/admin.js';
import { digest } from '../src/inbox.js';
import { localD1 } from './d1.mjs';

function env({ limited = false, fail = false } = {}) {
  const sent = [];
  const DB = localD1();
  if (fail) DB.prepare = () => ({ bind: () => ({ run: async () => { throw new Error('db down'); } }) });
  return {
    sent, DB, TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'secret-pass',
    LIMIT: { limit: async () => ({ success: !limited }) },
    EMAIL: { send: async (mail) => { if (fail) throw new Error('nope'); sent.push(mail); } },
  };
}
const send = (e, body, origin = 'chrome-extension://abc') => worker.fetch(new Request('https://feedback.cleedek.com/found', {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
}), e);
const rows = (e) => e.DB.raw.prepare('SELECT * FROM inbox ORDER BY id').all();

test('keeps the choice and the note, and nothing else that was sent', async () => {
  const e = env();
  const res = await send(e, { ext: 'snap-translate', source: 'youtube', detail: '  Some channel  ', email: 'a@b.cz', lang: 'cs' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), 'chrome-extension://abc');
  const [row] = rows(e);
  assert.deepEqual([row.kind, row.ext, row.tag, row.note, row.reply_to], ['found', 'snap-translate', 'YouTube', 'Some channel', null]);
  assert.doesNotMatch(JSON.stringify(row), /a@b\.cz/);
  assert.equal(e.sent.length, 0, 'no email right away');
});

test('the note is optional and cut at 200 characters', async () => {
  const e = env();
  await send(e, { ext: 'snap-translate', source: 'store' });
  await send(e, { ext: 'snap-translate', source: 'other', detail: 'x'.repeat(500) });
  assert.equal(rows(e)[0].note, null);
  assert.equal(rows(e)[1].note.length, 200);
});

test('refuses unknown answers, web pages, too many tries, and says so when saving fails', async () => {
  const e = env();
  for (const bad of [{}, { ext: 'snap-translate', source: 'myspace' }, { ext: 'snap-translate', source: 'constructor' }, { ext: 'nope', source: 'store' }, { ext: 'toString', source: 'store' }]) {
    assert.equal((await send(e, bad)).status, 400);
  }
  const ok = { ext: 'snap-translate', source: 'store' };
  assert.equal((await send(e, ok, 'https://evil.example')).status, 403);
  assert.equal(rows(e).length, 0);
  assert.equal((await send(env({ limited: true }), ok)).status, 429);
  assert.equal((await send(env({ fail: true }), ok)).status, 502);
});

test('the summary counts the answers and quotes the notes; the dashboard keeps them out of the inbox', async () => {
  const e = env();
  for (const source of ['store', 'store', 'reddit']) await send(e, { ext: 'snap-translate', source });
  await send(e, { ext: 'snap-translate', source: 'youtube', detail: 'Tech Tips' });
  const data = await dashboardData(e, 'snap-translate');
  assert.equal(data.inbox.length, 0);
  assert.equal(data.found.counts[0].tag, 'Chrome Web Store');
  assert.equal(data.found.counts[0].n, 2);
  assert.deepEqual(data.found.notes.map((x) => x.note), ['Tech Tips']);

  await digest(e, Date.now() + 1000);
  const { subject, text } = e.sent[0];
  assert.match(subject, /4 found us$/);
  assert.match(text, /WHERE PEOPLE FOUND YOU \(4\)\n\s+Snap Translate: Chrome Web Store 2, /);
  assert.match(text, /Snap Translate, YouTube: "Tech Tips"/);
});
