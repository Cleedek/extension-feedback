import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { digestMail } from '../src/inbox.js';
import { localD1 } from './d1.mjs';

const ID = '3f1c2a9e-1b7d-4c55-9e0a-2f6b8d1c4a77';
const good = { app: 'pinchee', install: ID, version: '1.0', days: 9, uses: 31, stars: 4, body: 'Great for demos', name: 'Ana', email: '' };

function env({ limited = false } = {}) {
  const sent = [];
  return {
    sent, DB: localD1(), TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'pw',
    LIMIT: { limit: async () => ({ success: !limited }) },
    EMAIL: { send: async (mail) => { sent.push(mail); } },
  };
}
const post = (body) => new Request('https://feedback.cleedek.com/review', {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const rows = (e) => e.DB.raw.prepare('SELECT * FROM reviews ORDER BY id').all();
const admin = (path, body) => new Request(`https://feedback.cleedek.com${path}`, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: `Basic ${btoa('x:pw')}`, 'Content-Type': 'application/json', 'X-Admin': '1' },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

test('the page from the app shows the form, without an install ID it explains where to go', async () => {
  const e = env();
  const withId = await (await worker.fetch(new Request(`https://feedback.cleedek.com/review?app=pinchee&i=${ID}&v=1.0&d=9&z=31`), e)).text();
  assert.match(withId, /<form id="f"/);
  assert.match(withId, /"days":9/);
  const without = await (await worker.fetch(new Request('https://feedback.cleedek.com/review?app=pinchee'), e)).text();
  assert.doesNotMatch(without, /<form/);
  assert.match(without, /Write a review/);
});

test('a review is saved as waiting, lands in the inbox, and is not public yet', async () => {
  const e = env();
  const res = await worker.fetch(post(good), e);
  assert.equal(res.status, 200);
  const [r] = rows(e);
  assert.equal(r.status, 'pending');
  assert.equal(r.stars, 4);
  assert.equal(r.days, 9);
  const inbox = e.DB.raw.prepare('SELECT * FROM inbox').all();
  assert.equal(inbox[0].kind, 'review');
  assert.equal(inbox[0].subject, 'Pinchee: 4-star review');
  const pub = await (await worker.fetch(new Request('https://feedback.cleedek.com/reviews?app=pinchee'), e)).json();
  assert.equal(pub.count, 0);
});

test('one review per install: sending again edits it and it waits for approval again', async () => {
  const e = env();
  await worker.fetch(post(good), e);
  const [first] = rows(e);
  await worker.fetch(admin('/admin/api/review', { id: first.id, status: 'approved' }), e);
  const res = await (await worker.fetch(post({ ...good, stars: 2, body: 'Changed my mind' }), e)).json();
  assert.equal(res.edited, true);
  const all = rows(e);
  assert.equal(all.length, 1);
  assert.equal(all[0].stars, 2);
  assert.equal(all[0].status, 'pending');
});

test('approved reviews are public, without install ID or email', async () => {
  const e = env();
  await worker.fetch(post({ ...good, email: 'ana@example.com' }), e);
  await worker.fetch(post({ ...good, install: 'aaaaaaaaaaaaaaaaaaaa', stars: 2, name: '' }), e);
  for (const r of rows(e)) await worker.fetch(admin('/admin/api/review', { id: r.id, status: 'approved' }), e);
  const res = await worker.fetch(new Request('https://feedback.cleedek.com/reviews?app=pinchee'), e);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
  const pub = await res.json();
  assert.equal(pub.count, 2);
  assert.equal(pub.average, 3);
  assert.ok(pub.reviews.some((r) => r.name === 'A Pinchee user'));
  const text = JSON.stringify(pub);
  assert.doesNotMatch(text, /ana@example\.com/);
  assert.doesNotMatch(text, new RegExp(ID));
});

test('a rejected review stays off the public list', async () => {
  const e = env();
  await worker.fetch(post(good), e);
  await worker.fetch(admin('/admin/api/review', { id: rows(e)[0].id, status: 'rejected' }), e);
  const pub = await (await worker.fetch(new Request('https://feedback.cleedek.com/reviews?app=pinchee'), e)).json();
  assert.equal(pub.count, 0);
});

test('refuses bad input, unknown apps and too many tries', async () => {
  for (const bad of [{ ...good, stars: 0 }, { ...good, stars: 6 }, { ...good, install: 'short' }, { ...good, app: 'other' },
    { ...good, email: 'not-an-email' }, { ...good, body: 'x'.repeat(1501) }]) {
    const e = env();
    assert.equal((await worker.fetch(post(bad), e)).status, 400, JSON.stringify(bad).slice(0, 60));
    assert.equal(rows(e).length, 0);
  }
  assert.equal((await worker.fetch(post(good), env({ limited: true }))).status, 429);
  assert.equal((await worker.fetch(new Request('https://feedback.cleedek.com/reviews?app=nope'), env())).status, 404);
});

test('the dashboard needs the password and the X-Admin header to change a review', async () => {
  const e = env();
  await worker.fetch(post(good), e);
  const id = rows(e)[0].id;
  const noPass = new Request('https://feedback.cleedek.com/admin/api/review', { method: 'POST', body: JSON.stringify({ id, status: 'approved' }) });
  assert.equal((await worker.fetch(noPass, e)).status, 401);
  const noHeader = new Request('https://feedback.cleedek.com/admin/api/review', {
    method: 'POST', headers: { Authorization: `Basic ${btoa('x:pw')}` }, body: JSON.stringify({ id, status: 'approved' }),
  });
  assert.equal((await worker.fetch(noHeader, e)).status, 403);
  assert.equal(rows(e)[0].status, 'pending');
});

test('the summary email lists new reviews and keeps their email out of "waiting for your reply"', () => {
  const now = Date.now();
  const items = [{ kind: 'review', ext: 'pinchee', subject: 'Pinchee: 5-star review', note: 'Love it', reply_to: 'a@b.cz', created_at: now - 1000 }];
  const mail = digestMail({ items, before: 0, sites: [], langs: [], since: now - 3 * 864e5, now });
  assert.match(mail.text, /NEW REVIEWS TO APPROVE \(1\)/);
  assert.match(mail.text, /"Love it"/);
  assert.doesNotMatch(mail.text, /WAITING FOR YOUR REPLY/);
  assert.match(mail.subject, /1 review/);
});
