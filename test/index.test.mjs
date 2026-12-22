import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { localD1 } from './d1.mjs';

const ORIGIN = 'chrome-extension://abc';
const good = { ext: 'edge-trim', type: 'problem', message: 'It broke', email: '', tech: { version: '1.1.0', os: 'macOS' } };

function env({ limited = false, fail = false } = {}) {
  const sent = [];
  const DB = localD1();
  // fail: the database and the fallback email both fail.
  if (fail) DB.prepare = () => ({ bind: () => ({ run: async () => { throw new Error('db down'); } }) });
  return {
    sent, DB,
    TO: 'owner@example.com',
    FROM: 'feedback@cleedek.com',
    LIMIT: { limit: async () => ({ success: !limited }) },
    EMAIL: { send: async (mail) => { if (fail) throw new Error('nope'); sent.push(mail); } },
  };
}
// What went to the inbox, shaped like the emails these tests used to read.
const box = (e) => e.DB.raw.prepare('SELECT * FROM inbox ORDER BY id').all().map((r) => ({ ...r, text: r.body, replyTo: r.reply_to ?? undefined }));
const post = (body, origin = ORIGIN) => new Request('https://feedback.cleedek.com/', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('a good message is kept for the summary and the extension may read the answer', async () => {
  const e = env();
  const res = await worker.fetch(post(good), e);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(box(e)[0].subject, 'Edge Trim: problem');
  assert.match(box(e)[0].text, /It broke/);
  assert.match(box(e)[0].text, /version: 1\.1\.0/);
  assert.equal(box(e)[0].replyTo, undefined);
});

test('a reply address is passed on', async () => {
  const e = env();
  await worker.fetch(post({ ...good, email: 'a@b.cz' }), e);
  assert.equal(box(e)[0].replyTo, 'a@b.cz');
});

test('the preflight request gets through', async () => {
  const res = await worker.fetch(new Request('https://x.dev/', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Methods'), 'POST');
});

test('refuses websites and missing origins', async () => {
  for (const origin of ['https://evil.example', null]) {
    const e = env();
    assert.equal((await worker.fetch(post(good, origin), e)).status, 403);
    assert.equal(box(e).length, 0);
  }
});

test('refuses bad input without sending', async () => {
  const cases = [
    'not json',
    { ...good, ext: 'other' },
    { ...good, type: 'spam' },
    { ...good, message: '   ' },
    { ...good, message: 'x'.repeat(5001) },
    { ...good, email: 'a@b.cz\r\nBcc: x@y.cz' },
    { ...good, email: 'nope' },
    null,
  ];
  for (const body of cases) {
    const e = env();
    const res = await worker.fetch(post(body === null ? 'null' : body), e);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(box(e).length, 0);
  }
});

test('only POST is accepted', async () => {
  const res = await worker.fetch(new Request('https://x.dev/', { headers: { Origin: ORIGIN } }), env());
  assert.equal(res.status, 405);
});

test('the limit per address stops sending', async () => {
  const e = env({ limited: true });
  assert.equal((await worker.fetch(post(good), e)).status, 429);
  assert.equal(box(e).length, 0);
});

test('a failed save is reported, not hidden', async () => {
  const e = env({ fail: true });
  const res = await worker.fetch(post(good), e);
  assert.equal(res.status, 502);
});

test('if the database fails, the message is emailed right away instead', async () => {
  const e = env({ fail: true });
  e.EMAIL.send = async (mail) => { e.sent.push(mail); };
  const res = await worker.fetch(post({ ...good, email: 'a@b.cz' }), e);
  assert.equal(res.status, 200);
  assert.equal(e.sent.length, 1);
  assert.equal(e.sent[0].subject, 'Edge Trim: problem');
  assert.equal(e.sent[0].replyTo, 'a@b.cz');
});


// ---------- the page after removing an extension (/bye) ----------
const BYE = 'https://feedback.cleedek.com/bye';
const byePost = (body, origin = 'https://feedback.cleedek.com') => new Request(BYE, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
  body: JSON.stringify(body),
});
const answer = { ext: 'edge-trim', version: '1.2.0', lang: 'cs', reason: 'bug', message: 'Padá to', email: '' };

test('the goodbye page opens in the last chosen language', async () => {
  const res = await worker.fetch(new Request(`${BYE}?ext=edge-trim&v=1.2.0&lang=cs`), env());
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<html lang="cs"/);
  assert.match(html, /Děkuju za vyzkoušení/);
  assert.match(html, /Edge Trim/);
  assert.match(res.headers.get('Content-Security-Policy'), /script-src 'nonce-/);
});

test('an unknown language falls back to English and odd input stays out of the page', async () => {
  const html = await (await worker.fetch(new Request(`${BYE}?ext=<x>&v=<script>&lang=zz`), env())).text();
  assert.match(html, /Thank you for giving it a try/);
  assert.doesNotMatch(html, /<script>[^<]*<\/script>.*<script>/s);
  assert.doesNotMatch(html, /"version":"<script>/);
});

test('an answer is emailed with the reason in the subject', async () => {
  const e = env();
  const res = await worker.fetch(byePost(answer), e);
  assert.equal(res.status, 200);
  assert.equal(box(e)[0].subject, '[Uninstall] Edge Trim 1.2.0: bug or stopped working');
  assert.match(box(e)[0].text, /Objevila se chyba/);
  assert.match(box(e)[0].text, /Padá to/);
  assert.equal(box(e)[0].replyTo, undefined);
});

test('a reason alone is enough, an email is passed on', async () => {
  const e = env();
  await worker.fetch(byePost({ ext: 'snap-translate', reason: 'oneTime', email: 'a@b.cz' }), e);
  assert.equal(box(e)[0].subject, '[Uninstall] Snap Translate: only needed it once');
  assert.equal(box(e)[0].replyTo, 'a@b.cz');
});

test('the answer is refused from other sites or with bad fields', async () => {
  for (const [body, origin] of [
    [answer, 'https://evil.example'],
    [answer, null],
    [{ ...answer, reason: 'toString' }, undefined],
    [{ ...answer, reason: '' }, undefined],
    [{ ...answer, ext: 'nope' }, undefined],
    [{ ...answer, email: 'nope' }, undefined],
    [{ ...answer, message: 'x'.repeat(2001) }, undefined],
  ]) {
    const e = env();
    const res = await worker.fetch(byePost(body, origin), e);
    assert.ok(res.status === 403 || res.status === 400, JSON.stringify(body));
    assert.equal(box(e).length, 0);
  }
});

test('the follow-up field is sent only with its reason, worded per extension', async () => {
  const e = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'site', site: '  youtube.com/watch ' }), e);
  // Subtitle Overlay's "doesn't work on a site" offers the recent websites too, so it says how the site came.
  assert.match(box(e)[0].text, /Website: youtube\.com\/watch \(typed\)\n/);
  const e2 = env();
  await worker.fetch(byePost({ ...answer, ext: 'edge-trim', reason: 'imageSite', site: 'logo.png' }), e2);
  assert.match(box(e2)[0].text, /Picture or website: logo\.png/);
  const e3 = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'bug', site: 'youtube.com' }), e3);
  assert.doesNotMatch(box(e3)[0].text, /Website/);
});

test('each extension shows only its own reasons and refuses the others', async () => {
  const page = async (ext, lang = 'cs') => (await worker.fetch(new Request(`${BYE}?ext=${ext}&lang=${lang}`), env())).text();
  assert.match(await page('edge-trim'), /Oříznulo to obrázek špatně/);
  assert.doesNotMatch(await page('edge-trim'), /Špatně to přečetlo text/);
  assert.match(await page('snap-translate'), /Špatně to přečetlo text/);
  assert.match(await page('subtitle-overlay'), /Titulky zakrývaly video/);
  // Edge Trim isn't translated into Polish, so its page stays English rather than half translated.
  assert.match(await page('edge-trim', 'pl'), /<html lang="en"/);
  assert.match(await page('snap-translate', 'pl'), /<html lang="pl"/);
  const e = env();
  const res = await worker.fetch(byePost({ ...answer, ext: 'edge-trim', reason: 'ocr' }), e);
  assert.equal(res.status, 400);
});

test('every language has every text, and codes from the browser find the right one', async () => {
  const { STRINGS } = await import('../src/bye-strings.js');
  // Edge Trim's own texts exist only in its languages; everything else in all of them.
  const EDGE = ['badCrop', 'imageSite', 'oneTime', 'siteImage', 'siteImagePlaceholder'];
  const EDGE_LANGS = ['en', 'cs', 'sk', 'de', 'fr', 'es', 'vi', 'zh-CN'];
  const shape = (o) => Object.entries(o).filter(([k]) => !EDGE.includes(k)).map(([k, v]) => (typeof v === 'object' ? `${k}{${shape(v)}}` : k)).sort().join(',');
  for (const [code, t] of Object.entries(STRINGS)) {
    assert.equal(shape(t), shape(STRINGS.en), code);
    const hasEdge = ['badCrop', 'imageSite', 'oneTime'].every((k) => t.reasons[k]) && t.siteImage && t.siteImagePlaceholder;
    assert.equal(Boolean(hasEdge), EDGE_LANGS.includes(code), `${code} Edge Trim texts`);
    assert.ok(t.lead.includes('{name}'), code);
  }
  assert.equal(Object.keys(STRINGS).length, 33);
  const lang = async (q, header) => (await (await worker.fetch(new Request(`${BYE}?${q}`, { headers: header ? { 'Accept-Language': header } : {} }), env())).text()).match(/<html lang="([^"]+)"/)[1];
  assert.equal(await lang('lang=zh-TW'), 'zh-TW');
  assert.equal(await lang('lang=zh-tw'), 'zh-TW');
  assert.equal(await lang('', 'zh-HK,en;q=0.5'), 'zh-TW');
  assert.equal(await lang('', 'zh'), 'zh-CN');
  assert.equal(await lang('', 'nb-NO'), 'no');
  assert.equal(await lang('lang=pt-BR'), 'pt');
  assert.equal(await lang('lang=auto', 'de-AT,de'), 'de');
  assert.match(await (await worker.fetch(new Request(`${BYE}?lang=ar`), env())).text(), /dir="rtl"/);
});

test('nothing is emailed right away when the database works', async () => {
  const e = env();
  await worker.fetch(post(good), e);
  await worker.fetch(byePost(answer), e);
  assert.equal(e.sent.length, 0);
  assert.deepEqual(box(e).map((r) => [r.kind, r.tag, r.note]), [['feedback', 'problem', 'It broke'], ['uninstall', 'bug or stopped working', 'Padá to']]);
});

// ---------- Snap Translate's own follow-ups ----------
test('Snap Translate asks which language it could not read, without preselecting the browser language', async () => {
  const html = await (await worker.fetch(new Request(`${BYE}?ext=snap-translate&v=1.1.1&lang=cs`), env())).text();
  assert.match(html, /Nepřečetlo to text v jazyce, který potřebuju/);
  assert.match(html, /value="ja"><span lang="ja" dir="auto">日本語/);
  assert.doesNotMatch(html, /value="ur"/, 'Subtitle Overlay chips stay out');
  assert.match(html, /Napíšu ti, až ho to bude umět přečíst/);
  assert.match(html, /"preselect":false/);
  assert.match(html, /id="howTo" hidden/);
  assert.match(html, /id="toolsExtra"/);
  assert.match(html, /Weby, kde naposledy proběhl překlad obrázku/);
  assert.doesNotMatch(html, /name="symptom"/, 'no "What happened?" for pictures');
  assert.doesNotMatch(html, /id="siteExtra"/, 'the website goes in the recent-sites box instead');
  const so = await (await worker.fetch(new Request(`${BYE}?ext=subtitle-overlay&lang=cs`), env())).text();
  assert.match(so, /"preselect":true/);
  assert.match(so, /name="symptom"/);
  assert.doesNotMatch(so, /id="toolsExtra"|id="howTo"/);
});

test('Snap Translate answers carry the picked website, tool, language and how it was used', async () => {
  const e = env();
  const post = (body) => worker.fetch(byePost({ ext: 'snap-translate', version: '1.1.1', lang: 'cs', ...body }), e);
  await post({ reason: 'site', site: 'pinterest.com', siteFrom: 'recent', siteAge: 30, usedWith: 'quick', pictures: 12, days: 3 });
  await post({ reason: 'alternative', tool: 'lens', usedWith: 'gemini', pictures: 1, days: 0 });
  await post({ reason: 'readLang', language: 'ja', email: 'k@example.com' });
  await post({ reason: 'howTo', usedWith: 'nope', pictures: -4, tool: 'lens', language: 'ja' });
  const [site, alt, read, how] = box(e);
  assert.match(site.text, /Website: pinterest\.com \(picked from recent pictures, 30 min before removal\)/);
  assert.match(site.text, /Used: Quick translator, 12 pictures translated, installed 3 days before/);
  assert.match(alt.text, /Uses instead: Google Lens/);
  assert.match(alt.text, /Used: Gemini translator, 1 picture translated, installed the same day/);
  assert.match(read.text, /Reason: couldn't read text in the language they need \(Nepřečetlo to text v jazyce, který potřebuju\)/);
  assert.match(read.text, /Language: Japanese \(ja\)/);
  assert.equal(e.DB.raw.prepare("SELECT lang_key, ext FROM language_requests").get().ext, 'snap-translate');
  assert.doesNotMatch(how.text, /Used:|Uses instead|Language:/);
});

test('a message with a reply address is also emailed right away, so it can be answered in time', async () => {
  const e = env();
  await worker.fetch(post({ ...good, email: 'fan@example.com' }), e);
  await worker.fetch(byePost({ ...answer, email: 'gone@example.com' }), e);
  assert.equal(box(e).length, 2, 'still kept for the summary and the dashboard');
  assert.deepEqual(e.sent.map((m) => [m.subject, m.replyTo, m.to]), [
    ['Edge Trim: problem', 'fan@example.com', 'owner@example.com'],
    ['[Uninstall] Edge Trim 1.2.0: bug or stopped working', 'gone@example.com', 'owner@example.com'],
  ]);
  assert.match(e.sent[0].text, /It broke[\s\S]*Reply to: fan@example\.com[\s\S]*Mark it on the dashboard: https:\/\/feedback\.cleedek\.com\/admin/);
});

test('no early email for an address that only waits for a language release', async () => {
  const e = env();
  await worker.fetch(byePost({ ext: 'snap-translate', version: '1.1.1', lang: 'cs', reason: 'readLang', language: 'ja', email: 'k@example.com' }), e);
  assert.equal(box(e).length, 1);
  assert.equal(e.sent.length, 0);
});

test('if the early email fails, the message is still kept and the person still gets thanks', async () => {
  const e = env();
  e.EMAIL.send = async () => { throw new Error('mail down'); };
  const res = await worker.fetch(post({ ...good, email: 'fan@example.com' }), e);
  assert.equal(res.status, 200);
  assert.equal(box(e).length, 1);
});

test('follow-up chips: only the reason own keys, one unless several are allowed, the few words only with their chip', async () => {
  const e = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'subtitleTranslation', ask: ['caps', 'names', 'caps', 'bogus'] }), e);
  assert.match(box(e)[0].text, /What was wrong\? Strange capital letters, Names and titles\n/);
  const e2 = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'alternative', ask: ['otherExt', 'youtube'], askText: '  Lingo   Pal ' }), e2);
  assert.match(box(e2)[0].text, /Which one\? Another extension \("Lingo Pal"\)\n/);
  const e3 = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'alternative', ask: ['languageReactor'], askText: 'sneaky' }), e3);
  assert.match(box(e3)[0].text, /Which one\? Language Reactor\n/);
  assert.doesNotMatch(box(e3)[0].text, /sneaky/);
  const e4 = env();
  await worker.fetch(byePost({ ...answer, ext: 'edge-trim', reason: 'oneTime', ask: ['trying'] }), e4);
  assert.doesNotMatch(box(e4)[0].text, /What fits best/);
});

test('a website reason with an email says the person wants to hear when it works there', async () => {
  const e = env();
  await worker.fetch(byePost({ ...answer, ext: 'subtitle-overlay', reason: 'subtitlesSync', site: 'youtube.com', siteFrom: 'recent', siteAge: 3, symptom: 'notShown', email: 'a@b.cz' }), e);
  assert.match(box(e)[0].text, /Reply to: a@b\.cz \(asked to hear once it works on that website\)/);
  assert.equal(e.sent.length, 1); // emailed right away, like any message with an address
});

test('every language of the goodbye page has the follow-up texts, so nobody falls back to English', async () => {
  const { STRINGS } = await import('../src/bye-strings.js');
  const { ASK_STRINGS } = await import('../src/ask-strings.js');
  const shape = (o) => JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'object' ? Object.keys(v).sort() : typeof v]).sort()));
  for (const code of Object.keys(STRINGS)) {
    assert.ok(ASK_STRINGS[code], `ask-strings.js has no ${code}`);
    assert.equal(shape(ASK_STRINGS[code]), shape(ASK_STRINGS.en), `${code} differs from en`);
  }
});

test('the page shows the chips under their reasons and moves nothing for extensions without them', async () => {
  const html = await (await worker.fetch(new Request(`${BYE}?ext=subtitle-overlay&lang=cs`), env())).text();
  assert.match(html, /id="ask-subtitleTranslation"/);
  assert.match(html, /Divná velká písmena/);
  assert.match(html, /type="checkbox" name="ask-bug"/);
  assert.match(html, /type="radio" name="ask-alternative" value="languageReactor"><span dir="ltr">Language Reactor/);
  assert.match(html, /id="askText-alternative"/);
  assert.match(html, /"subsReasons":\["site","subtitlesSync"\]/);
});

test('only Subtitle Overlay promises updates almost every week, and only extensions with a changelog link to it', async () => {
  const page = async (q) => (await worker.fetch(new Request(`${BYE}?${q}`), env())).text();
  assert.match(await page('ext=subtitle-overlay&lang=cs'), /skoro každý týden\. <a href="https:\/\/cleedek\.com\/cs\/work\/subtitle-overlay\/"/);
  assert.match(await page('ext=snap-translate&lang=en'), /come out regularly\. <a href="https:\/\/cleedek\.com\/work\/snap-translate\/"/);
  assert.doesNotMatch(await page('ext=meet-stage&lang=en'), /See the changelog/);
});
