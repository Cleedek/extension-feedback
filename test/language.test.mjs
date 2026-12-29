import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { STRINGS } from '../src/bye-strings.js';
import { LANG } from '../src/language-strings.js';
import { langDone, languageData, languageMail, releaseLanguage, MISSING, READ_MISSING, HAVE } from '../src/language.js';
import { localD1 } from './d1.mjs';

// What went to the inbox, shaped like the emails these tests used to read.
const box = (e) => e.DB.raw.prepare('SELECT * FROM inbox ORDER BY id').all().map((r) => ({ ...r, text: r.body, replyTo: r.reply_to ?? undefined }));
const BASE = 'https://feedback.cleedek.com';
function env() {
  const sent = [];
  return {
    sent, DB: localD1(), TO: 'owner@example.com', FROM: 'feedback@cleedek.com', ADMIN_PASSWORD: 'secret-pass',
    LIMIT: { limit: async () => ({ success: true }) },
    EMAIL: { send: async (mail) => { sent.push(mail); } },
  };
}
const page = (query) => worker.fetch(new Request(`${BASE}/bye?${query}`), env());
const answer = (e, body) => worker.fetch(new Request(`${BASE}/bye`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: BASE },
  body: JSON.stringify({ ext: 'subtitle-overlay', version: '1.0.19', lang: 'cs', reason: 'language', message: '', email: '', ...body }),
}), e);
const rows = (e) => e.DB.raw.prepare('SELECT * FROM language_requests ORDER BY id').all();

test('every page language has all the language texts', () => {
  for (const code of Object.keys(STRINGS)) assert.ok(langDone(code), code);
  assert.deepEqual(Object.keys(LANG).sort(), Object.keys(STRINGS).sort());
});

test('Hebrew is never offered as a chip', () => {
  assert.ok(!MISSING.some(([code]) => code === 'he' || code === 'iw'));
  assert.equal(MISSING.length, 12);
});

test('languages Subtitle Overlay already has are never offered as a chip', () => {
  assert.ok(!MISSING.some(([code]) => HAVE['subtitle-overlay'].includes(code)));
});

test('Subtitle Overlay shows the reason and the chips, still in Czech; other extensions do not', async () => {
  const html = await (await page('ext=subtitle-overlay&v=1.0.19&lang=cs')).text();
  assert.match(html, /<html lang="cs"/);
  assert.match(html, /Chyběl mi můj jazyk/);
  assert.match(html, /value="ur"><span lang="ur" dir="auto">اردو/);
  assert.match(html, /Napíšu ti, až ho přidám/);
  const edge = await (await page('ext=edge-trim&lang=cs')).text();
  assert.doesNotMatch(edge, /Chyběl mi můj jazyk|id="langChips"/);
});

test('a picked language is saved with the email and named in the inbox', async () => {
  const e = env();
  const res = await answer(e, { language: 'ur', email: 'reza@example.com' });
  assert.equal(res.status, 200);
  assert.match(box(e)[0].text, /Language: Urdu \(ur\)/);
  assert.match(box(e)[0].text, /Reason: their language was missing \(Chyběl mi můj jazyk\)/);
  const [row] = rows(e);
  assert.equal(row.lang_key, 'ur');
  assert.equal(row.email, 'reza@example.com');
  assert.equal(row.page_lang, 'cs');
});

test('a typed language is grouped without case; nothing usable is not saved but still kept in the inbox', async () => {
  const e = env();
  await answer(e, { language: 'other', languageOther: '  Albánština ' });
  await answer(e, { language: 'other', languageOther: 'albánština' });
  await answer(e, { language: 'other', languageOther: '' });
  await answer(e, { language: 'xx' });
  assert.equal(box(e).length, 4);
  assert.match(box(e)[0].text, /Language: "Albánština" \(typed\)/);
  assert.match(box(e)[2].text, /Language: not picked/);
  assert.deepEqual(rows(e).map((r) => r.lang_key), ['other:albánština', 'other:albánština']);
});

test('the language fields are ignored for other reasons', async () => {
  const e = env();
  await answer(e, { reason: 'bug', language: 'ur', email: 'a@example.com' });
  assert.equal(rows(e).length, 0);
  assert.doesNotMatch(box(e)[0].text, /Language:/);
});

test('the email is in the page language, with the language named in it', () => {
  const cs = languageMail({ ext: 'subtitle-overlay', key: 'ur', pageLang: 'cs', version: '1.0.21' });
  assert.equal(cs.subject, 'Nový jazyk v Subtitle Overlay: urdština');
  assert.match(cs.text, /verzi 1\.0\.21/);
  assert.match(cs.text, /chromewebstore\.google\.com\/detail\/subtitle-overlay/);
  const en = languageMail({ ext: 'subtitle-overlay', key: 'other:albanian', typed: 'Albanian', pageLang: 'xx', version: '1.0.21' });
  assert.equal(en.subject, 'New language in Subtitle Overlay: Albanian');
});

test('released: one email per address, addresses deleted, version required', async () => {
  const e = env();
  await answer(e, { language: 'ur', email: 'reza@example.com' });
  await answer(e, { language: 'ur', email: 'Reza@example.com' });
  await answer(e, { language: 'ur', email: 'sara@example.com' });
  await answer(e, { language: 'ur' });
  await answer(e, { language: 'mr', email: 'b@example.com' });
  e.sent.length = 0;

  assert.deepEqual(await releaseLanguage(e, { ext: 'subtitle-overlay', key: 'ur', version: 'soon' }), { error: 'fields' });
  assert.deepEqual(await releaseLanguage(e, { ext: 'subtitle-overlay', key: 'ru', version: '1.0.21' }), { error: 'unknown' });

  const r = await releaseLanguage(e, { ext: 'subtitle-overlay', key: 'ur', version: '1.0.21' });
  assert.deepEqual(r, { ok: true, sent: 2, failed: 0, left: 0 });
  assert.deepEqual(e.sent.map((m) => m.to).sort(), ['reza@example.com', 'sara@example.com']);
  assert.ok(e.sent.every((m) => m.from === 'feedback@cleedek.com' && !m.replyTo));
  const fa = rows(e).filter((x) => x.lang_key === 'ur');
  assert.ok(fa.every((x) => x.email === null));
  assert.equal(fa.filter((x) => x.notified_at).length, 3);
  assert.equal(rows(e).find((x) => x.lang_key === 'mr').email, 'b@example.com');

  const list = await languageData(e, 'subtitle-overlay');
  const faRow = list.find((l) => l.key === 'ur');
  assert.deepEqual([faRow.total, faRow.waiting, faRow.notified, faRow.released.version, faRow.native], [4, 0, 3, '1.0.21', 'اردو']);
  assert.equal(list[0].key, 'mr'); // waiting first
});

test('released: the inbox copy loses the address too, other messages keep theirs', async () => {
  const e = env();
  await answer(e, { language: 'other', languageOther: 'Mongolian', message: 'please add it', email: 'Reza@example.com' });
  await answer(e, { language: 'mr', email: 'Reza@example.com' });
  await answer(e, { reason: 'bug', message: 'it broke', email: 'Reza@example.com' });
  await releaseLanguage(e, { ext: 'subtitle-overlay', key: 'other:mongolian', version: '1.4.0' });
  const [done, otherLanguage, bug] = box(e);
  assert.equal(done.reply_to, null);
  assert.doesNotMatch(done.text, /Reza@example/);
  assert.match(done.text, /please add it[\s\S]*Reply to: \(deleted\)/);
  for (const kept of [otherLanguage, bug]) {
    assert.equal(kept.reply_to, 'Reza@example.com');
    assert.match(kept.text, /Reply to: Reza@example\.com/);
  }
});

test('a failed send keeps the address for the next click', async () => {
  const e = env();
  await answer(e, { language: 'ur', email: 'reza@example.com' });
  e.EMAIL = { send: async () => { throw Object.assign(new Error('down'), { code: 'E_SENDER_NOT_VERIFIED' }); } };
  const r = await releaseLanguage(e, { ext: 'subtitle-overlay', key: 'ur', version: '1.0.21' });
  assert.deepEqual(r, { ok: true, sent: 0, failed: 1, left: 1, lastError: 'E_SENDER_NOT_VERIFIED' });
  assert.equal(rows(e)[0].email, 'reza@example.com');
  assert.equal(box(e)[0].reply_to, 'reza@example.com');
});

test('the dashboard route needs the password and the header', async () => {
  const e = env();
  await answer(e, { language: 'ur', email: 'reza@example.com' });
  const call = (headers) => worker.fetch(new Request(`${BASE}/admin/api/language`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify({ ext: 'subtitle-overlay', key: 'ur', version: '1.0.21' }),
  }), e);
  const auth = { Authorization: 'Basic ' + btoa('x:secret-pass') };
  assert.equal((await call({})).status, 401);
  assert.equal((await call(auth)).status, 403);
  const ok = await call({ ...auth, 'X-Admin': '1' });
  assert.equal((await ok.json()).sent, 1);
});

test('Snap Translate: its own chips are accepted, Subtitle Overlay ones are not, and the email talks about reading', async () => {
  const e = env();
  await answer(e, { ext: 'snap-translate', reason: 'readLang', language: 'ko' });
  await answer(e, { ext: 'snap-translate', reason: 'readLang', language: 'ur' });
  assert.deepEqual(rows(e).map((r) => r.lang_key), ['ko']);
  // SNAP_QUICK_READS in Snap Translate 1.3.1 (lib/settings.js): what Quick reads is never offered as missing.
  const reads = ['vi', 'cs', 'en', 'sk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'hu', 'sl', 'lt', 'lv', 'et', 'ca',
    'nl', 'sv', 'da', 'no', 'fi', 'tr', 'ro', 'hr', 'zh', 'ja', 'id', 'ms', 'tl'];
  assert.deepEqual(READ_MISSING.filter(([code]) => reads.includes(code)), []);
  const mail = languageMail({ ext: 'snap-translate', key: 'ja', pageLang: 'cs', version: '1.2.0' });
  assert.match(mail.text, /jsem přidal čtení textu v jazyce: japonština\. Je ve verzi 1\.2\.0\./);
  assert.match(mail.text, /snap-translate\/pdahepnkecgdmkflhciplolgmbaaedhi/);
  assert.doesNotMatch(mail.text, /titulk/);
});
