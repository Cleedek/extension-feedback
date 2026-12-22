// The page Chrome opens after someone removes one of the extensions (chrome.runtime.setUninstallURL),
// and the short answer it sends back. The extension puts its name, version and last UI language in the address:
//   https://feedback.cleedek.com/bye?ext=edge-trim&v=1.2.0&lang=cs
// Nothing personal is in that address. The answer goes to the inbox like the feedback form (inbox.js:
// summary email every 3 days, dashboard, deleted after 180 days). For "My language was missing",
// which language (and an email, only until that language is released) is also kept, see language.js.

import { EXTENSIONS, EMAIL, clean } from './shared.js';
import { STRINGS, SUBS, RTL, ALIASES } from './bye-strings.js';
import { LANG } from './language-strings.js';
import { keep } from './inbox.js';
import { ASK_STRINGS } from './ask-strings.js';
import { ASK, HAVE, OTHER, MAX_TYPED, langDone, pickedLanguage, englishName, saveLanguage } from './language.js';

// What each reason says in the email (in English), and which reasons each extension shows, in order.
// The texts people see are in bye-strings.js under the same keys.
const REASONS = {
  expectations: "didn't meet expectations",
  bug: 'bug or stopped working',
  site: "doesn't work on a site they need",
  feature: 'missing a feature',
  slow: 'slowed the browser or got in the way',
  alternative: 'uses a different tool',
  notNeeded: "doesn't need it anymore",
  other: 'another reason',
  badCrop: 'trimmed the picture wrong',
  imageSite: "doesn't work with their picture or site",
  oneTime: 'only needed it once',
  ocr: 'misread the text (memes, handwriting, fancy fonts)',
  translation: "translation wasn't good enough",
  aiSetup: "didn't want to deal with API keys or pay for AI",
  readLang: "couldn't read text in the language they need",
  onPicture: 'translation on the picture looked wrong or unreadable',
  slowBug: 'slow, got stuck or stopped working',
  howTo: "didn't know how to use it",
  subtitlesSync: "subtitles didn't show or were out of sync",
  subtitleTranslation: "subtitle translation wasn't good enough",
  covers: 'subtitles covered the video',
  slowVideo: 'slowed the browser or video',
  language: 'their language was missing',
};
const LISTS = {
  'edge-trim': ['badCrop', 'imageSite', 'feature', 'bug', 'oneTime', 'alternative', 'other'],
  // howTo stays hidden unless the extension says no picture was translated since installing (see USE below).
  'snap-translate': ['howTo', 'readLang', 'ocr', 'onPicture', 'translation', 'aiSetup', 'site', 'slowBug', 'alternative', 'oneTime', 'other'],
  'subtitle-overlay': ['site', 'subtitlesSync', 'subtitleTranslation', 'language', 'covers', 'slowVideo', 'bug', 'alternative', 'other'],
  '': ['expectations', 'bug', 'site', 'feature', 'slow', 'alternative', 'notNeeded', 'other'], // no extension in the address
};
// Reasons that ask a follow-up right under them: [label key, placeholder key, line in the email].
const FIELDS = {
  site: ['site', 'sitePlaceholder', 'Website'],
  imageSite: ['siteImage', 'siteImagePlaceholder', 'Picture or website'],
};
// Subtitle Overlay's "subtitles didn't show up or were out of sync" asks where and what happened, right under it:
// one of the last websites with a video (the extension puts them after "#" in the address) or a typed one,
// and one of these. What each says in the email; the texts people see are in SUBS (bye-strings.js).
// Snap Translate's "doesn't work on a site" offers the last websites where a picture was translated the same
// way, without "What happened?". hint = the line under the websites in SUBS, what = the word in the email.
const SUBS_REASON = 'subtitlesSync';
// Subtitle Overlay offers its websites under "It doesn't work on the site I need" as well: with only a typed field
// there, 11 of 64 people named the site; with the recent ones to click under the subtitles reason, 10 of 11 did.
const RECENT = {
  'subtitle-overlay': { reasons: ['site', SUBS_REASON], hint: 'recentHint', what: 'videos' },
  'snap-translate': { reasons: ['site'], hint: 'recentHintPictures', what: 'pictures' },
};
// Snap Translate's "I use something else" asks what, right under it. Google Lens is a name, the same everywhere;
// the texts people see are in STRINGS[code].tools.
const TOOLS_REASON = { 'snap-translate': 'alternative' };
const TOOLS = { lens: 'Google Lens', aiChat: 'an AI chat app (ChatGPT, Gemini...)', other: 'another tool' };
// What Snap Translate adds after "#": #use=quick~37~1732700000 (translator, pictures translated, when it was
// installed in seconds; empty for installs from before the extension kept that). The page turns it into days. The page sends it with the answer, so the email says
// whether they ever got a picture translated. Never sent before Send, like the websites.
// One short follow-up under a reason: a question and a few chips (several when multi). Most people write nothing,
// but they do click, so this is where the details come from. typed: chips that open a small field for a few words.
// The texts are in ask-strings.js (q = the question, o = the chips); the email gets the English ones.
const OTHER_ASK = { q: 'fits', options: ['trying', 'unclear', 'mistake', 'rarely', 'somethingElse'] };
const ASKS = {
  'subtitle-overlay': {
    site: { q: 'happened', options: ['noSubs', 'videoNone', 'notThere', 'slowSite'] },
    subtitleTranslation: { q: 'wrong', multi: true, options: ['wrongLanguage', 'nonsense', 'caps', 'terms', 'names', 'missing'] },
    bug: { q: 'exactly', multi: true, options: ['afterUpdate', 'popup', 'froze', 'errorMsg', 'somethingElse'] },
    alternative: { q: 'whichOne', options: ['youtube', 'languageReactor', 'otherExt', 'somethingElse'], typed: ['otherExt', 'somethingElse'] },
    other: OTHER_ASK,
  },
  'snap-translate': {
    ocr: { q: 'kind', options: ['screenshot', 'photo', 'comic', 'meme', 'document'] },
    translation: { q: 'wrong', multi: true, options: ['nonsense', 'wrongLanguage', 'names', 'tone', 'missing'] },
    slowBug: { q: 'happened', multi: true, options: ['tooLong', 'stuck', 'errorMsg', 'afterUpdate', 'somethingElse'] },
    other: OTHER_ASK,
  },
  'edge-trim': {
    badCrop: { q: 'happened', options: ['cutTooMuch', 'leftSpace', 'cutShadow', 'hasBackground'] },
    feature: { q: 'missing', multi: true, options: ['moreFormats', 'removeBg', 'padding', 'resize', 'somethingElse'], typed: ['somethingElse'] },
    bug: { q: 'exactly', multi: true, options: ['afterUpdate', 'nothingHappened', 'errorMsg', 'somethingElse'] },
    alternative: { q: 'whichOne', options: ['editor', 'website', 'otherExt', 'somethingElse'], typed: ['otherExt', 'somethingElse'] },
    other: OTHER_ASK,
  },
};
// A name, the same in every language (not in ask-strings.js).
const BRANDS = { languageReactor: 'Language Reactor' };
const optionText = (A, key) => BRANDS[key] || A.o[key];
const MAX_ASK_TEXT = 200;
// Reasons about one website: the email sits in a card saying I'll write once it works there (like the language one).
const PROMISE = { 'subtitle-overlay': ['site', SUBS_REASON], 'snap-translate': ['site'], 'edge-trim': ['imageSite'] };
const USE = { 'snap-translate': { quick: 'Quick', gemini: 'Gemini', claude: 'Claude', local: 'Local AI', other: 'other API' } };
const SYMPTOMS = {
  notShown: "didn't show up at all",
  outOfSync: 'showed, but out of sync',
  disappeared: 'showed, then disappeared',
  wrongLanguage: 'wrong language',
};
// "My language was missing" (Snap Translate: "It couldn't read text in the language I need") opens the language
// chips under it and the "I'll write to you" card by the email. Which reason, chips and texts: ASK in language.js.
const subsDone = (code) => SUBS[code] && ['where', 'other', 'recentHint', 'recentHintPictures', 'what'].every((k) => SUBS[code][k])
  && Object.keys(SYMPTOMS).every((k) => SUBS[code].symptoms?.[k]);
const askDone = (code, ext) => {
  const A = ASK_STRINGS[code];
  if (!A) return !ASKS[ext] && !PROMISE[ext];
  return ['many', 'typed', 'promiseTitle', 'promiseText'].every((k) => A[k])
    && Object.values(ASKS[ext] || {}).every((a) => A.q?.[a.q] && a.options.every((o) => optionText(A, o)));
};
const toolsDone = (code) => STRINGS[code].tools && ['which', 'aiChat', 'other'].every((k) => STRINGS[code].tools[k]);
// A language counts for an extension only when every one of its texts is translated (Edge Trim has fewer languages).
const LANGUAGES = Object.fromEntries(Object.entries(LISTS).map(([ext, list]) => [ext,
  new Set(Object.keys(STRINGS).filter((code) => list.every((key) => key === ASK[ext]?.reason ? langDone(code)
    : STRINGS[code].reasons[key] && (!FIELDS[key] || FIELDS[key].every((f, i) => i === 2 || STRINGS[code][f])))
    && (!RECENT[ext] || subsDone(code)) && (!TOOLS_REASON[ext] || toolsDone(code)) && askDone(code, ext)))]));
// The page with the changelog, linked from "What happens with your answer". Without one, no link.
const CHANGELOG = new Set(['subtitle-overlay', 'snap-translate', 'edge-trim']);
// Whose updates really come out almost every week; the others say "regularly".
const WEEKLY = new Set(['subtitle-overlay']);
const MAX_MESSAGE = 2000;
const MAX_SITE = 300;
const VERSION = /^\d{1,5}(\.\d{1,5}){0,3}$/;


// The extension's own code first (?lang=), then the browser's languages. Codes are matched without case
// ("zh-tw" = "zh-TW"), then by their first part ("de-AT" -> "de"), then through ALIASES ("nb" -> "no").
const CODES = Object.fromEntries(Object.keys(STRINGS).map((code) => [code.toLowerCase(), code]));
function pickLanguage(url, request, available) {
  const asked = [url.searchParams.get('lang') || '', ...(request.headers.get('Accept-Language') || '').split(',')];
  for (const tag of asked) {
    const code = tag.trim().split(';')[0].replace('_', '-').toLowerCase();
    if (!code) continue;
    const base = code.split('-')[0];
    const found = CODES[code] || ALIASES[code] || (code.startsWith('zh-') && /-(tw|hk|mo|hant)\b/.test(code) ? 'zh-TW' : '') || CODES[base] || ALIASES[base];
    if (found && available.has(found)) return found;
  }
  return 'en';
}

const escape = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fill = (text, name) => escape(text).replace('{name}', `<bdi>${escape(name)}</bdi>`);

export function byePage(request) {
  const url = new URL(request.url);
  const ext = EXTENSIONS[url.searchParams.get('ext')] ? url.searchParams.get('ext') : '';
  const name = EXTENSIONS[ext] || 'the extension';
  const version = VERSION.test(url.searchParams.get('v') || '') ? url.searchParams.get('v') : '';
  const list = LISTS[ext];
  const lang = pickLanguage(url, request, LANGUAGES[ext]);
  const t = STRINGS[lang];
  const recentSet = RECENT[ext];
  const fieldReason = list.find((key) => FIELDS[key] && !recentSet?.reasons.includes(key)) || '';
  const nonce = crypto.randomUUID().replace(/-/g, '');
  // What the script needs, kept out of the markup. "<" is escaped so the text can't close the script tag.
  // The websites block is written once, under the first of its reasons; the page's script moves it under the one picked.
  const subsReasons = (recentSet?.reasons || []).filter((key) => list.includes(key));
  const subsReason = subsReasons[0] || '';
  const asks = ASKS[ext] || {};
  const A = ASK_STRINGS[lang] || ASK_STRINGS.en;
  const promiseReasons = (PROMISE[ext] || []).filter((key) => list.includes(key));
  const ask = ASK[ext];
  const L = LANG[lang] || LANG.en;
  const langReason = ask && list.includes(ask.reason) ? ask.reason : '';
  const toolsReason = TOOLS_REASON[ext] || '';
  const data = JSON.stringify({ ext, version, lang, fieldReason, subsReasons, symptomReason: SUBS_REASON, langReason, toolsReason,
    asks: Object.fromEntries(Object.entries(asks).map(([k, a]) => [k, { multi: !!a.multi, typed: a.typed || [] }])), promiseReasons,
    promiseSite: { title: A.promiseTitle, text: A.promiseText }, promiseLang: langReason ? { title: L[ask?.title || 'promiseTitle'], text: L.promiseText } : null, preselect: !!ask?.preselect, have: HAVE[ext] || [], sending: t.sending, send: t.send, more: t.more, moreOther: t.moreOther, emailBad: t.emailBad })
    .replace(/</g, '\\u003c');

  // "Doesn't work on a site" (or Edge Trim's picture-or-site reason) asks which one right under the choice.
  const [labelKey, placeholderKey] = FIELDS[fieldReason] || [];
  const siteField = !fieldReason ? '' : `
        <div id="siteExtra" class="reason-extra" inert>
          <div class="reason-extra-inner">
            <label for="site" class="label">${escape(t[labelKey])}</label>
            <input id="site" type="text" dir="auto" inputmode="url" autocomplete="off" spellcheck="false" maxlength="${MAX_SITE}" placeholder="${escape(t[placeholderKey])}">
          </div>
        </div>`;
  // Where and what for the subtitles reason. The page's script fills the list of websites from the address
  // (after "#", which never reaches this server); without any, the typed field shows on its own.
  const u = SUBS[lang];
  const subsField = !subsReason ? '' : `
        <div id="subsExtra" class="reason-extra" inert>
          <div class="reason-extra-inner">
            <div id="recentBox" class="recent" hidden>
              <p id="whereLabel" class="label">${escape(u.where)}</p>
              <div id="recent" class="sites" role="radiogroup" aria-labelledby="whereLabel"></div>
              <p class="hint">${escape(u[recentSet?.hint || 'recentHint'])}</p>
              <button id="otherSite" type="button" class="link">${escape(u.other)}</button>
            </div>
            <div id="typedBox" class="typed">
              <label id="typedLabel" for="subsSite" class="label">${escape(t.site)}</label>
              <input id="subsSite" type="text" dir="auto" inputmode="url" autocomplete="off" spellcheck="false" maxlength="${MAX_SITE}" placeholder="${escape(t.sitePlaceholder)}">
            </div>
${!subsReasons.includes(SUBS_REASON) ? '' : `
            <div id="symptomBox" class="symptoms">
              <p id="whatLabel" class="label what">${escape(u.what)}</p>
              <div class="chips" role="radiogroup" aria-labelledby="whatLabel">${Object.keys(SYMPTOMS).map((k) => `
                <label class="chip"><input type="radio" name="symptom" value="${k}"><span>${escape(u.symptoms[k])}</span></label>`).join('')}
              </div>
            </div>`}
          </div>
        </div>`;
  // Which language, right under the reason: the chips (each in its own language and script), then
  // "Another language" with a field. The page's script preselects the browser's language when it's missing.
  const langField = !langReason ? '' : `
        <div id="langExtra" class="reason-extra" inert>
          <div class="reason-extra-inner">
            <p id="langLabel" class="label">${escape(L.which)}</p>
            <div id="langChips" class="chips" role="radiogroup" aria-labelledby="langLabel">${(ask?.chips || []).map(([code, native]) => `
              <label class="chip"><input type="radio" name="lang" value="${code}"><span lang="${code}" dir="auto">${escape(native)}</span></label>`).join('')}
              <label class="chip other"><input type="radio" name="lang" value="${OTHER}"><span>${escape(L.other)}</span></label>
            </div>
            <div id="otherLangBox" hidden>
              <input id="langOther" type="text" dir="auto" autocomplete="off" maxlength="${MAX_TYPED}" placeholder="${escape(L.otherPlaceholder)}" aria-label="${escape(L.other)}">
            </div>
          </div>
        </div>`;
  // For those reasons the email sits in a card that says what happens with it (the page's script sets its texts).
  const promise = !langReason && !promiseReasons.length ? '' : `
          <div id="promise" class="promise" hidden>
            <span class="promise-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 6-10 7L2 6"/></svg></span>
            <div class="promise-body">
              <p id="promiseTitle" class="promise-title"></p>
              <p id="promiseText" class="promise-text"></p>
              <div class="field">
                <label for="emailLang" class="label">${escape(t.email)}</label>
                <input id="emailLang" type="email" dir="ltr" autocomplete="email" inputmode="email">
                <p id="emailLangHint" class="hint bad" hidden>${escape(t.emailBad)}</p>
              </div>
            </div>
          </div>`;
  // What they use instead, right under "I use something else" (Snap Translate).
  const tl = t.tools;
  const toolsField = !toolsReason ? '' : `
        <div id="toolsExtra" class="reason-extra" inert>
          <div class="reason-extra-inner">
            <p id="toolsLabel" class="label">${escape(tl.which)}</p>
            <div class="chips" role="radiogroup" aria-labelledby="toolsLabel">
              <label class="chip"><input type="radio" name="tool" value="lens"><span dir="ltr">Google Lens</span></label>
              <label class="chip"><input type="radio" name="tool" value="aiChat"><span>${escape(tl.aiChat)}</span></label>
              <label class="chip"><input type="radio" name="tool" value="other"><span>${escape(tl.other)}</span></label>
            </div>
          </div>
        </div>`;
  // The follow-up chips under a reason (ASKS), each block opened by the page's script when its reason is picked.
  const askField = (key) => {
    const a = asks[key];
    if (!a) return '';
    const type = a.multi ? 'checkbox' : 'radio';
    return `
        <div id="ask-${key}" class="reason-extra" inert>
          <div class="reason-extra-inner">
            <p id="askLabel-${key}" class="label what">${escape(A.q[a.q])}${a.multi ? ` <span class="faint">${escape(A.many)}</span>` : ''}</p>
            <div class="chips" role="${a.multi ? 'group' : 'radiogroup'}" aria-labelledby="askLabel-${key}">${a.options.map((o) => `
              <label class="chip"><input type="${type}" name="ask-${key}" value="${o}"><span${BRANDS[o] ? ' dir="ltr"' : ''}>${escape(optionText(A, o))}</span></label>`).join('')}
            </div>${a.typed ? `
            <input id="askText-${key}" type="text" dir="auto" autocomplete="off" maxlength="${MAX_ASK_TEXT}" placeholder="${escape(A.typed)}" aria-label="${escape(A.typed)}" hidden>` : ''}
          </div>
        </div>`;
  };
  // Why a proper answer is worth it, shown once a reason is picked.
  const next = `
          <div class="next">
            <p class="next-title">${escape(t.next.title)}</p>
            <ol>
              <li>${escape(t.next.me)}</li>
              <li>${escape(t.next.helps)}</li>
              <li>${escape(WEEKLY.has(ext) ? t.next.weekly : t.next.often)}${CHANGELOG.has(ext) ? ` <a href="https://cleedek.com/${lang === 'cs' ? 'cs/' : ''}work/${ext}/" target="_blank" rel="noopener">${escape(t.next.log)}</a>` : ''}</li>
            </ol>
          </div>`;
  const label = (key) => key === langReason ? L[ask.label] : t.reasons[key];
  // "I didn't know how to use it" waits hidden; the page's script shows it first when no picture was translated.
  const reasons = list.map((key) => `
        <label class="reason"${key === 'howTo' ? ' id="howTo" hidden' : ''}><input type="radio" name="reason" value="${key}"><span class="dot" aria-hidden="true"></span><span>${escape(label(key))}</span></label>${key === fieldReason ? siteField : ''}${key === subsReason ? subsField : ''}${key === langReason ? langField : ''}${key === toolsReason ? toolsField : ''}${askField(key)}`).join('');

  const html = `<!doctype html>
<html lang="${lang}" dir="${RTL.has(lang) ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="robots" content="noindex">
<title>${escape(t.title)}${ext ? ` · ${escape(name)}` : ''}</title>
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<main class="card">
  <section id="ask">
    <header>
      <p class="eyebrow">${escape(name)}</p>
      <h1>${escape(t.title)}</h1>
      <p class="muted">${fill(t.lead, name)}</p>
      <p id="question" class="question">${fill(t.question, name)}</p>
    </header>
    <form id="form" novalidate>
      <fieldset class="reasons" aria-labelledby="question">${reasons}
      </fieldset>
      <div id="details" class="details" inert>
        <div class="details-inner">${next}${promise}
          <div class="field">
            <label id="moreLabel" for="message" class="label">${escape(t.more)}</label>
            <textarea id="message" dir="auto" rows="3" maxlength="${MAX_MESSAGE}"></textarea>
          </div>
          <div id="emailField" class="field">
            <label for="email" class="label">${escape(t.email)}</label>
            <input id="email" type="email" dir="ltr" autocomplete="email" inputmode="email" aria-describedby="emailHint">
            <p id="emailHint" class="hint">${escape(t.emailHint)}</p>
          </div>
        </div>
      </div>
      <p class="hint note">${escape(t.note)}</p>
      <button id="send" type="submit" class="primary" disabled>${escape(t.send)}</button>
    </form>
  </section>
  <section id="sent" class="state" hidden>
    <div class="badge"><svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div>
    <h1 tabindex="-1">${escape(t.sentTitle)}</h1>
    <p class="muted">${fill(t.sentText, name)}</p>
    <p id="sentEmail" class="muted" hidden>${escape(t.sentEmail)}</p>
    <p id="sentLang" class="muted" hidden>${escape(L.sentLang)}</p>
  </section>
  <section id="failed" class="state" hidden>
    <div class="badge fail"><svg width="22" height="22" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v6.5M8 12.6v.1" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></div>
    <h1 tabindex="-1">${escape(t.failTitle)}</h1>
    <p class="muted">${escape(t.failText)}</p>
    <button id="retry" type="button" class="primary">${escape(t.retry)}</button>
  </section>
</main>
<script nonce="${nonce}">const PAGE = ${data};
${SCRIPT}</script>
</body>
</html>`;

  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const ago = (minutes) => minutes < 90 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export async function byeAnswer(request, env) {
  // Only the page above may send, so the origin has to be this Worker's own.
  if (request.headers.get('Origin') !== new URL(request.url).origin) return json(403, { error: 'origin' });

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const { success } = await env.LIMIT.limit({ key: ip });
  if (!success) return json(429, { error: 'too_many' });

  let data;
  try { data = await request.json(); }
  catch { return json(400, { error: 'json' }); }

  const extension = EXTENSIONS[data?.ext];
  const reason = extension && LISTS[data.ext].includes(data?.reason) ? data.reason : '';
  const message = clean(data?.message, MAX_MESSAGE + 1);
  const recentSet = extension && RECENT[data.ext]?.reasons.includes(reason) ? RECENT[data.ext] : null;
  const site = FIELDS[reason] || recentSet ? clean(data?.site, MAX_SITE).replace(/\s+/g, ' ') : '';
  // For the reason with recent websites: picked from them (and how long before, in minutes) or typed.
  const picked = !!recentSet && site && data?.siteFrom === 'recent';
  const minutes = picked && Number.isInteger(data?.siteAge) && data.siteAge >= 0 && data.siteAge < 20000 ? data.siteAge : -1;
  const symptom = reason === SUBS_REASON && SYMPTOMS[data?.symptom] ? data.symptom : '';
  const langReason = extension && ASK[data.ext]?.reason === reason;
  const language = langReason ? pickedLanguage(data, data.ext) : null;
  const tool = extension && TOOLS_REASON[data.ext] === reason && TOOLS[data?.tool] ? data.tool : '';
  // The follow-up chips: only keys this reason offers, one unless it takes several; the few words only with a chip that asks for them.
  const askDef = extension ? ASKS[data.ext]?.[reason] : null;
  let picks = askDef ? [...new Set(Array.isArray(data?.ask) ? data.ask : [])].filter((k) => typeof k === 'string' && askDef.options.includes(k)) : [];
  if (askDef && !askDef.multi) picks = picks.slice(0, 1);
  const askText = picks.some((k) => askDef.typed?.includes(k)) ? clean(data?.askText, MAX_ASK_TEXT).replace(/\s+/g, ' ') : '';
  const promised = extension && PROMISE[data.ext]?.includes(reason);
  // How they used it (Snap Translate): translator, pictures, days since installing. Odd values are left out.
  const providers = extension ? USE[data.ext] : null;
  const usedWith = providers && providers[data?.usedWith] ? data.usedWith : '';
  const pictures = usedWith && Number.isInteger(data?.pictures) && data.pictures >= 0 && data.pictures < 1e7 ? data.pictures : -1;
  const days = usedWith && Number.isInteger(data?.days) && data.days >= 0 && data.days < 1e4 ? data.days : -1;
  const email = clean(data?.email, 254);
  const version = VERSION.test(data?.version || '') ? data.version : '';
  const lang = STRINGS[data?.lang] ? data.lang : clean(data?.lang, 12).replace(/[^\w-]/g, '');
  if (!extension || !reason || message.length > MAX_MESSAGE) return json(400, { error: 'fields' });
  if (email && !EMAIL.test(email)) return json(400, { error: 'email' });

  const label = REASONS[reason];
  const text = [
    `Reason: ${label} (${langReason ? LANG.cs[ASK[data.ext].label] : STRINGS.cs.reasons[reason]})`,
    ...(site && FIELDS[reason] && !recentSet ? [`${FIELDS[reason][2]}: ${site}`] : []),
    ...(site && recentSet ? [`Website: ${site} (${picked ? `picked from recent ${recentSet.what}${minutes >= 0 ? `, ${ago(minutes)} before removal` : ''}` : 'typed'})`] : []),
    ...(symptom ? [`What happened: ${SYMPTOMS[symptom]} (${SUBS.cs.symptoms[symptom]})`] : []),
    ...(langReason ? [`Language: ${language ? englishName(language.key, language.typed) : 'not picked'}`] : []),
    ...(tool ? [`Uses instead: ${TOOLS[tool]}`] : []),
    ...(picks.length ? [`${ASK_STRINGS.en.q[askDef.q]} ${picks.map((k) => optionText(ASK_STRINGS.en, k)).join(', ')}${askText ? ` ("${askText}")` : ''}`] : []),
    ...(usedWith ? [`Used: ${providers[usedWith]} translator${pictures >= 0 ? `, ${pictures} ${pictures === 1 ? 'picture' : 'pictures'} translated` : ''}${days >= 0 ? `, installed ${days === 0 ? 'the same day' : `${days} ${days === 1 ? 'day' : 'days'} before`}` : ''}`] : []),
    '',
    message || '(no text)',
    '',
    '---',
    `${extension}${version ? ` ${version}` : ''}, removed`,
    email ? `Reply to: ${email}${promised ? ' (asked to hear once it works on that website)' : ''}` : 'No reply address given',
    ...(lang ? [`lang: ${lang}`] : []),
  ].join('\n');

  try {
    await keep(env, {
      kind: 'uninstall', ext: data.ext, tag: label, site, note: message,
      subject: `[Uninstall] ${extension}${version ? ` ${version}` : ''}: ${label}`, body: text, replyTo: email, waits: !langReason,
    });
  } catch (error) {
    console.error('save failed', error?.message); // the error only, never the answer
    return json(502, { error: 'send' });
  }
  // Kept for the dashboard only once the answer above was saved, so "Try again" doesn't count it twice.
  // If this fails the answer is still in the inbox, so the page says thanks anyway.
  if (language && env.DB) {
    try { await saveLanguage(env, { ext: data.ext, picked: language, pageLang: STRINGS[data?.lang] ? data.lang : '', email, version }); }
    catch (error) { console.error('language save failed', error?.message); }
  }
  return json(200, { ok: true });
}

// Same tokens as the extensions' popups (popup.css), at page size.
const CSS = `
:root {
  color-scheme: light dark;
  --bg: light-dark(oklch(0.985 0.003 290), oklch(0.185 0.008 290));
  --panel: light-dark(oklch(0.96 0.005 290), oklch(0.225 0.010 290));
  --panel-hover: light-dark(oklch(0.935 0.008 290), oklch(0.255 0.012 290));
  --line: light-dark(oklch(0.90 0.008 290), oklch(0.29 0.012 290));
  --line-strong: light-dark(oklch(0.83 0.012 290), oklch(0.36 0.014 290));
  --text: light-dark(oklch(0.22 0.012 290), oklch(0.94 0.006 290));
  --muted: light-dark(oklch(0.46 0.016 290), oklch(0.70 0.014 290));
  --faint: light-dark(oklch(0.53 0.014 290), oklch(0.56 0.014 290));
  --accent: oklch(0.54 0.23 293);
  --accent-hover: light-dark(oklch(0.49 0.23 293), oklch(0.60 0.21 293));
  --accent-soft: light-dark(oklch(0.54 0.23 293 / .12), oklch(0.54 0.23 293 / .22));
  --link: light-dark(oklch(0.50 0.20 293), oklch(0.80 0.10 293));
  --danger: light-dark(oklch(0.55 0.19 25), oklch(0.72 0.16 22));
  --ease: cubic-bezier(.25, 1, .5, 1);
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { background: var(--bg); }
body {
  margin: 0; padding: 48px 16px; min-height: 100vh; background: var(--bg); color: var(--text);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased;
}
.card { max-width: 460px; margin: 0 auto; padding: 24px; border: 1px solid var(--line); border-radius: 16px; }
header { margin-bottom: 18px; }
header p { margin: 0; }
header .question { margin-top: 12px; font-weight: 600; }
.eyebrow { font-size: 12px; font-weight: 600; color: var(--link); margin-bottom: 6px !important; }
h1 { font-size: 20px; font-weight: 650; letter-spacing: -.015em; line-height: 1.25; margin: 0 0 4px; text-wrap: balance; }
h1:focus { outline: none; }
.muted { color: var(--muted); }
.hint { margin: 0; font-size: 12px; color: var(--faint); }
.label { color: var(--text); font-weight: 500; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

/* One choice per row, in one panel divided by lines. */
.reasons { margin: 0 0 4px; padding: 0; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); overflow: hidden; }
.reason {
  display: flex; align-items: center; gap: 11px; padding: 10px 12px; cursor: pointer;
  transition: background-color .15s var(--ease);
}
.reason + .reason, .reason-extra + .reason { border-top: 1px solid var(--line); }
.reason:hover { background: var(--panel-hover); }
.reason input { position: absolute; opacity: 0; pointer-events: none; }
.dot {
  flex: none; width: 18px; height: 18px; border-radius: 50%; border: 1.5px solid var(--line-strong); display: grid; place-items: center;
  transition: border-color .15s var(--ease), background-color .15s var(--ease);
}
.dot::after { content: ""; width: 8px; height: 8px; border-radius: 50%; background: oklch(0.99 0.003 290); transform: scale(0); transition: transform .2s var(--ease); }
.reason:has(input:checked) { background: var(--accent-soft); }
.reason:has(input:checked) .dot { border-color: var(--accent); background: var(--accent); }
.reason:has(input:checked) .dot::after { transform: scale(1); }
.reason:has(input:checked) span:last-child { font-weight: 500; }
.reason:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; border-radius: 12px; }

/* The website field under "doesn't work on a site", open while that reason is picked. */
.reason-extra { display: grid; grid-template-rows: 0fr; background: var(--accent-soft); transition: grid-template-rows .3s var(--ease); }
.reason-extra.open { grid-template-rows: 1fr; }
.reason-extra-inner { overflow: hidden; display: flex; flex-direction: column; gap: 6px; padding-inline: 41px 12px; }
.reason-extra.open .reason-extra-inner { padding-block: 2px 12px; }
.reason-extra .label { font-size: 13px; }
.reason-extra input { font: inherit; color: var(--text); background-color: var(--bg); border: 1px solid var(--line-strong); border-radius: 8px; padding: 7px 10px; width: 100%; }
.reason-extra input::placeholder { color: var(--faint); }
.reason-extra input:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }

/* Under the subtitles reason: the last websites with a video, the typed one, and what happened. */
.recent, .typed { display: flex; flex-direction: column; gap: 6px; }
.what { margin: 6px 0 0; }
.reason-extra p.label { margin: 0; }
.sites { display: flex; flex-direction: column; border: 1px solid var(--line-strong); border-radius: 10px; background: var(--bg); overflow: hidden; }
.site { display: flex; align-items: center; gap: 10px; padding: 8px 10px; cursor: pointer; transition: background-color .15s var(--ease); }
.site + .site { border-top: 1px solid var(--line); }
.site:hover { background: var(--panel-hover); }
.site .check { flex: none; width: 16px; height: 16px; border-radius: 50%; border: 1.5px solid var(--line-strong); transition: border .15s var(--ease); }
.site .name { font-weight: 500; overflow-wrap: anywhere; }
.site .when { margin-inline-start: auto; font-size: 12px; color: var(--faint); white-space: nowrap; }
.site:has(input:checked) { background: var(--accent-soft); }
.site:has(input:checked) .check { border: 5px solid var(--accent); }
.site:has(input:focus-visible), .chip:has(input:focus-visible) { outline: 2px solid var(--accent); outline-offset: -2px; }
.reason-extra .sites input, .reason-extra .chips input { position: absolute; opacity: 0; pointer-events: none; width: auto; }
.chips { display: flex; flex-wrap: wrap; gap: 6px; }
.symptoms { display: flex; flex-direction: column; gap: 6px; }
.symptoms[hidden] { display: none; }
.faint { color: var(--faint); font-weight: 400; }
.chip {
  font-size: 13px; color: var(--text); background: var(--bg); border: 1px solid var(--line-strong); border-radius: 999px;
  padding: 5px 11px; cursor: pointer; transition: background-color .15s var(--ease), border-color .15s var(--ease), color .15s var(--ease);
}
.chip:hover { border-color: var(--accent); }
.chip:has(input:checked) { background: var(--accent); border-color: var(--accent); color: oklch(0.99 0.003 290); }
button.link { width: auto; align-self: flex-start; padding: 0; border: 0; background: none; color: var(--link); font-size: 12px; }
button.link:hover { text-decoration: underline; }

/* "My language was missing": the chips with each language in its own script, and the card around the email. */
.chip.other { border-style: dashed; }
#otherLangBox { padding-top: 2px; }
.promise { display: flex; gap: 12px; margin-top: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); }
.promise-icon { flex: none; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; background: var(--accent-soft); color: var(--link); }
.promise-body { flex: 1; min-width: 0; }
.promise p { margin: 0; }
.promise .promise-title { font-weight: 600; margin-bottom: 2px; }
.promise-text { color: var(--muted); font-size: 13px; }
.promise .field { padding-top: 10px; }
.promise input[type=email] { background-color: var(--bg); }

/* What happens with the answer. */
.next { margin-top: 14px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 12px; background: var(--panel); font-size: 13px; color: var(--muted); }
.next-title { margin: 0 0 6px; color: var(--text); font-weight: 600; }
.next ol { margin: 0; padding-inline-start: 18px; display: grid; gap: 4px; }
.next a { color: var(--link); }

/* The text and email fields open once a reason is picked. */
.details { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows .3s var(--ease), opacity .2s var(--ease); }
.details.open { grid-template-rows: 1fr; opacity: 1; }
.details-inner { overflow: hidden; }
.field { display: flex; flex-direction: column; gap: 6px; padding-top: 14px; }
textarea::placeholder, input::placeholder { color: var(--faint); }
textarea, input[type=email] {
  font: inherit; color: var(--text); background-color: var(--panel); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 10px; width: 100%;
  transition: background-color .15s var(--ease), border-color .15s var(--ease);
}
textarea { display: block; resize: vertical; min-height: 76px; max-height: 260px; }
textarea:hover, input[type=email]:hover { border-color: var(--line-strong); }
textarea:focus-visible, input[type=email]:focus-visible { outline: none; border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
input[aria-invalid="true"] { border-color: var(--danger); }
.hint.bad { color: var(--danger); }
.note { margin: 16px 0 14px; }

button {
  font: inherit; width: 100%; padding: 10px 12px; border-radius: 9px; cursor: pointer; border: 1px solid var(--accent);
  transition: background-color .15s var(--ease), border-color .15s var(--ease), opacity .15s var(--ease);
}
button.primary { background: var(--accent); color: oklch(0.99 0.003 290); font-weight: 600; }
button.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
button:disabled { opacity: .45; cursor: default; pointer-events: none; }

.state { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 20px 8px 8px; }
.state p { margin: 0; max-width: 320px; }
.state button { margin-top: 10px; }
.badge { width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center; background: var(--accent-soft); color: var(--link); margin-bottom: 4px; }
.badge.fail { background: color-mix(in oklch, var(--danger) 16%, transparent); color: var(--danger); }

@media (max-width: 480px) { body { padding: 16px; } .card { padding: 20px 16px; } }
@media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
`;

const SCRIPT = `
const $ = (id) => document.getElementById(id);
const form = $('form'), details = $('details'), message = $('message'), email = $('email'), send = $('send');
// The last websites with a video, from the extension: #sites=netflix.com~1731300000,youtube.com~1731290000
// (seconds). Read here only: the part after "#" is never sent to the server. Newest first, at most three, a week old.
const recent = (() => {
  try {
    const raw = new URLSearchParams(location.hash.slice(1)).get('sites') || '';
    return raw.split(',').map((item) => {
      const [host, sec] = item.split('~');
      return { host, minutes: Math.floor((Date.now() / 1000 - Number(sec)) / 60) };
    }).filter((s) => /^[a-z0-9.-]{1,100}$/.test(s.host) && s.minutes > -5 && s.minutes < 7 * 1440).slice(0, 3)
      .map((s) => ({ ...s, minutes: Math.max(0, s.minutes) }));
  } catch { return []; }
})();
// Snap Translate's #use=quick~37~1732700000: translator, pictures translated, when it was installed (seconds, may be empty).
const use = (() => {
  try {
    const [usedWith, pics, since] = (new URLSearchParams(location.hash.slice(1)).get('use') || '').split('~');
    if (!/^[a-z]{1,12}$/.test(usedWith || '')) return null;
    const pictures = /^\\d{1,7}$/.test(pics || '') ? Number(pics) : undefined;
    const days = /^\\d{9,11}$/.test(since || '') ? Math.max(0, Math.floor((Date.now() / 1000 - Number(since)) / 86400)) : undefined;
    return { usedWith, pictures, days: days < 1e4 ? days : undefined };
  } catch { return null; }
})();
// Nothing translated since installing: "I didn't know how to use it" goes first.
if (use && use.pictures === 0 && use.days !== undefined && $('howTo')) $('howTo').hidden = false;
const when = (minutes) => {
  const rtf = new Intl.RelativeTimeFormat(PAGE.lang, { numeric: 'auto', style: 'short' });
  if (minutes < 1) return rtf.format(0, 'minute');
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 1440) return rtf.format(-Math.round(minutes / 60), 'hour');
  return rtf.format(-Math.round(minutes / 1440), 'day');
};
if (PAGE.subsReasons.length && recent.length) {
  const list = $('recent');
  recent.forEach((s, i) => {
    const row = document.createElement('label');
    row.className = 'site';
    row.innerHTML = '<input type="radio" name="recentSite"><span class="check" aria-hidden="true"></span><span class="name" dir="ltr"></span><span class="when"></span>';
    const input = row.querySelector('input');
    input.value = s.host;
    input.dataset.minutes = s.minutes;
    input.checked = i === 0; // the newest: most likely the one that didn't work
    row.querySelector('.name').textContent = s.host;
    row.querySelector('.when').textContent = when(s.minutes);
    list.append(row);
  });
  list.addEventListener('change', () => { $('typedBox').hidden = true; });
  $('recentBox').hidden = false;
  $('typedBox').hidden = true;
  $('otherSite').addEventListener('click', () => {
    for (const input of list.querySelectorAll('input')) input.checked = false;
    $('typedBox').hidden = false;
    $('subsSite').focus();
  });
}

// "My language was missing": each chip's name in the page's language as a tooltip, and the browser's own
// language preselected when the extension doesn't have it (moved to the front if it's a chip, otherwise
// written into "Another language"). The extension's languages come in PAGE.have.
const langChips = $('langChips');
if (langChips) {
  let names = null;
  try { names = new Intl.DisplayNames([PAGE.lang, 'en'], { type: 'language' }); } catch {}
  const nameOf = (code) => { try { return names?.of(code) || ''; } catch { return ''; } };
  for (const input of langChips.querySelectorAll('input')) if (input.value !== 'other') input.parentElement.title = nameOf(input.value);
  const have = new Set(PAGE.have);
  const mine = (navigator.languages?.length ? navigator.languages : [navigator.language || ''])
    .map((tag) => String(tag).toLowerCase().split(/[-_]/)[0]).find((code) => /^[a-z]{2,3}$/.test(code) && !have.has(code));
  if (mine && PAGE.preselect) {
    const chip = langChips.querySelector('input[value="' + mine + '"]');
    if (chip) {
      chip.checked = true;
      langChips.prepend(chip.closest('label'));
    } else if (nameOf(mine)) {
      langChips.querySelector('input[value=other]').checked = true;
      $('langOther').value = nameOf(mine);
      $('otherLangBox').hidden = false;
    }
  }
  langChips.addEventListener('change', () => {
    const other = langChips.querySelector('input[value=other]').checked;
    $('otherLangBox').hidden = !other;
    if (other && pointer) $('langOther').focus({ preventScroll: true });
  });
}

const EMAIL = /^[^\\s@<>,;:"]{1,64}@[^\\s@<>,;:"]{1,189}\\.[^\\s@<>,;:".]{2,}$/;

// Picked with a click: jump into the website field. With the keyboard, arrows keep moving between reasons.
let pointer = false;
form.addEventListener('pointerdown', () => { pointer = true; });
form.addEventListener('keydown', () => { pointer = false; });

form.addEventListener('change', (event) => {
  if (event.target.name !== 'reason') return;
  const other = event.target.value === 'other';
  const onSite = event.target.value === PAGE.fieldReason;
  const extra = $('siteExtra');
  if (extra) {
    extra.classList.toggle('open', onSite);
    extra.inert = !onSite;
    if (onSite && pointer) $('site').focus({ preventScroll: true });
  }
  const onSubs = PAGE.subsReasons.includes(event.target.value);
  const subs = $('subsExtra');
  if (subs) {
    // One websites block for every reason that asks where: it moves right under the one picked.
    if (onSubs) event.target.closest('label').after(subs);
    if ($('symptomBox')) $('symptomBox').hidden = event.target.value !== PAGE.symptomReason;
    subs.classList.toggle('open', onSubs);
    subs.inert = !onSubs;
    if (onSubs && pointer && !recent.length) $('subsSite').focus({ preventScroll: true });
  }
  const onLang = event.target.value === PAGE.langReason;
  const langBox = $('langExtra');
  if (langBox) {
    langBox.classList.toggle('open', onLang);
    langBox.inert = !onLang;
  }
  // The email in a card that says what it's for: the language one, or "I'll write once it works there".
  const promised = onLang || PAGE.promiseReasons.includes(event.target.value);
  if ($('promise')) {
    const texts = onLang ? PAGE.promiseLang : PAGE.promiseSite;
    $('promise').hidden = !promised;
    $('emailField').hidden = promised;
    if (promised) { $('promiseTitle').textContent = texts.title; $('promiseText').textContent = texts.text; }
  }
  for (const key of Object.keys(PAGE.asks)) {
    const box = $('ask-' + key), on = event.target.value === key;
    box.classList.toggle('open', on);
    box.inert = !on;
  }
  const onTools = event.target.value === PAGE.toolsReason;
  const tools = $('toolsExtra');
  if (tools) {
    tools.classList.toggle('open', onTools);
    tools.inert = !onTools;
  }
  $('moreLabel').textContent = other ? PAGE.moreOther : PAGE.more;
  send.disabled = false;
  if (!details.classList.contains('open')) {
    details.classList.add('open');
    details.inert = false;
    if (other) message.focus({ preventScroll: true });
  }
});

// A chip that asks for a few words (another extension: which one?) opens the small field under the chips.
for (const [key, a] of Object.entries(PAGE.asks)) {
  const field = $('askText-' + key);
  if (!field) continue;
  $('ask-' + key).addEventListener('change', (event) => {
    if (event.target === field) return;
    const show = [...form.querySelectorAll('input[name="ask-' + key + '"]:checked')].some((i) => a.typed.includes(i.value));
    field.hidden = !show;
    if (show && pointer && a.typed.includes(event.target.value)) field.focus({ preventScroll: true });
  });
}
function askAnswer() {
  const key = form.elements.reason.value;
  if (!PAGE.asks[key]) return {};
  const field = $('askText-' + key);
  return { ask: [...form.querySelectorAll('input[name="ask-' + key + '"]:checked')].map((i) => i.value), askText: field && !field.hidden ? field.value : '' };
}

email.addEventListener('input', () => {
  email.removeAttribute('aria-invalid');
  $('emailHint').classList.remove('bad');
});
$('emailLang')?.addEventListener('input', () => {
  $('emailLang').removeAttribute('aria-invalid');
  $('emailLangHint').hidden = true;
});
const onLangReason = () => !!PAGE.langReason && form.elements.reason.value === PAGE.langReason;
const inPromise = () => onLangReason() || PAGE.promiseReasons.includes(form.elements.reason.value);
function langAnswer() {
  if (!onLangReason()) return {};
  return { language: form.elements.lang?.value || '', languageOther: $('langOther').value };
}

function show(id) {
  for (const s of ['ask', 'sent', 'failed']) $(s).hidden = s !== id;
  $(id).querySelector('h1')?.focus();
}

const pickedSite = () => document.querySelector('input[name=recentSite]:checked');
function siteAnswer() {
  const reason = form.elements.reason.value;
  if (reason === PAGE.fieldReason) return $('site').value;
  if (!PAGE.subsReasons.includes(reason)) return '';
  return pickedSite()?.value || $('subsSite').value;
}
function subsAnswer() {
  const reason = form.elements.reason.value;
  if (!PAGE.subsReasons.includes(reason)) return {};
  const picked = pickedSite();
  return {
    siteFrom: picked ? 'recent' : 'typed',
    siteAge: picked ? Number(picked.dataset.minutes) : undefined,
    symptom: reason === PAGE.symptomReason ? form.elements.symptom?.value || '' : '',
  };
}

async function submit() {
  const onLang = onLangReason();
  const inCard = inPromise();
  const input = inCard ? $('emailLang') : email;
  const address = input.value.trim();
  if (address && !EMAIL.test(address)) {
    input.setAttribute('aria-invalid', 'true');
    if (inCard) $('emailLangHint').hidden = false;
    else {
      $('emailHint').textContent = PAGE.emailBad;
      $('emailHint').classList.add('bad');
    }
    input.focus();
    return;
  }
  send.disabled = true;
  send.textContent = PAGE.sending;
  try {
    const res = await fetch('/bye', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ext: PAGE.ext, version: PAGE.version, lang: PAGE.lang,
        reason: form.elements.reason.value, site: siteAnswer(), message: message.value, email: address, ...subsAnswer(), ...langAnswer(), ...askAnswer(),
        ...(PAGE.toolsReason && form.elements.reason.value === PAGE.toolsReason ? { tool: form.elements.tool?.value || '' } : {}), ...(use || {}),
      }),
    });
    if (!res.ok) throw new Error(res.status);
    $('sentEmail').hidden = !address || onLang;
    $('sentLang').hidden = !address || !onLang;
    show('sent');
  } catch {
    show('failed');
  } finally {
    send.disabled = false;
    send.textContent = PAGE.send;
  }
}

form.addEventListener('submit', (event) => { event.preventDefault(); submit(); });
$('retry').addEventListener('click', () => { show('ask'); submit(); });
`;
