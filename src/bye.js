// The page Chrome opens after someone removes one of the extensions (chrome.runtime.setUninstallURL),
// and the short answer it sends back. The extension puts its name, version and last UI language in the address:
//   https://feedback.cleedek.com/bye?ext=edge-trim&v=1.2.0&lang=cs
// Nothing personal is in that address. The answer is emailed like the feedback form and is not stored here.

import { EXTENSIONS, EMAIL, clean } from './shared.js';
import { STRINGS, RTL, ALIASES } from './bye-strings.js';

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
  ocr: 'recognized the text wrong',
  translation: "translation wasn't good enough",
  aiSetup: 'AI translator setup too complicated',
  subtitlesSync: "subtitles didn't show or were out of sync",
  subtitleTranslation: "subtitle translation wasn't good enough",
  covers: 'subtitles covered the video',
  slowVideo: 'slowed the browser or video',
};
const LISTS = {
  'edge-trim': ['badCrop', 'imageSite', 'feature', 'bug', 'oneTime', 'alternative', 'other'],
  'snap-translate': ['ocr', 'translation', 'aiSetup', 'site', 'bug', 'alternative', 'notNeeded', 'other'],
  'subtitle-overlay': ['site', 'subtitlesSync', 'subtitleTranslation', 'covers', 'slowVideo', 'bug', 'alternative', 'other'],
  '': ['expectations', 'bug', 'site', 'feature', 'slow', 'alternative', 'notNeeded', 'other'], // no extension in the address
};
// Reasons that ask a follow-up right under them: [label key, placeholder key, line in the email].
const FIELDS = {
  site: ['site', 'sitePlaceholder', 'Website'],
  imageSite: ['siteImage', 'siteImagePlaceholder', 'Picture or website'],
};
// A language counts for an extension only when every one of its texts is translated (Edge Trim has fewer languages).
const LANGUAGES = Object.fromEntries(Object.entries(LISTS).map(([ext, list]) => [ext,
  new Set(Object.keys(STRINGS).filter((code) => list.every((key) => STRINGS[code].reasons[key] && (!FIELDS[key] || FIELDS[key].every((f, i) => i === 2 || STRINGS[code][f])))))]));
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
  const fieldReason = list.find((key) => FIELDS[key]) || '';
  const nonce = crypto.randomUUID().replace(/-/g, '');
  // What the script needs, kept out of the markup. "<" is escaped so the text can't close the script tag.
  const data = JSON.stringify({ ext, version, lang, fieldReason, sending: t.sending, send: t.send, more: t.more, moreOther: t.moreOther, emailBad: t.emailBad })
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
  const reasons = list.map((key) => `
        <label class="reason"><input type="radio" name="reason" value="${key}"><span class="dot" aria-hidden="true"></span><span>${escape(t.reasons[key])}</span></label>${key === fieldReason ? siteField : ''}`).join('');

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
      <p class="muted">${escape(t.lead)}</p>
    </header>
    <form id="form" novalidate>
      <fieldset class="reasons">
        <legend class="sr-only">${fill(t.question, name)}</legend>${reasons}
      </fieldset>
      <div id="details" class="details" inert>
        <div class="details-inner">
          <div class="field">
            <label id="moreLabel" for="message" class="label">${escape(t.more)}</label>
            <textarea id="message" dir="auto" rows="3" maxlength="${MAX_MESSAGE}"></textarea>
          </div>
          <div class="field">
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
  const site = FIELDS[reason] ? clean(data?.site, MAX_SITE).replace(/\s+/g, ' ') : '';
  const email = clean(data?.email, 254);
  const version = VERSION.test(data?.version || '') ? data.version : '';
  const lang = STRINGS[data?.lang] ? data.lang : clean(data?.lang, 12).replace(/[^\w-]/g, '');
  if (!extension || !reason || message.length > MAX_MESSAGE) return json(400, { error: 'fields' });
  if (email && !EMAIL.test(email)) return json(400, { error: 'email' });

  const label = REASONS[reason];
  const text = [
    `Reason: ${label} (${STRINGS.cs.reasons[reason]})`,
    ...(site ? [`${FIELDS[reason][2]}: ${site}`] : []),
    '',
    message || '(no text)',
    '',
    '---',
    `${extension}${version ? ` ${version}` : ''}, removed`,
    email ? `Reply to: ${email}` : 'No reply address given',
    ...(lang ? [`lang: ${lang}`] : []),
  ].join('\n');

  try {
    await env.EMAIL.send({
      to: env.TO,
      from: env.FROM,
      subject: `[Uninstall] ${extension}${version ? ` ${version}` : ''}: ${label}`,
      text,
      ...(email ? { replyTo: email } : {}),
    });
  } catch (error) {
    console.error('send failed', error?.message); // the error only, never the answer
    return json(502, { error: 'send' });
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
.eyebrow { font-size: 12px; font-weight: 600; color: var(--link); margin-bottom: 6px !important; }
h1 { font-size: 20px; font-weight: 650; letter-spacing: -.015em; line-height: 1.25; margin: 0 0 4px; text-wrap: balance; }
h1:focus { outline: none; }
.muted { color: var(--muted); }
.hint { margin: 0; font-size: 12px; color: var(--faint); }
.label { color: var(--text); font-weight: 500; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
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
  $('moreLabel').textContent = other ? PAGE.moreOther : PAGE.more;
  send.disabled = false;
  if (!details.classList.contains('open')) {
    details.classList.add('open');
    details.inert = false;
    if (other) message.focus({ preventScroll: true });
  }
});

email.addEventListener('input', () => {
  email.removeAttribute('aria-invalid');
  $('emailHint').classList.remove('bad');
});

function show(id) {
  for (const s of ['ask', 'sent', 'failed']) $(s).hidden = s !== id;
  $(id).querySelector('h1')?.focus();
}

async function submit() {
  const address = email.value.trim();
  if (address && !EMAIL.test(address)) {
    email.setAttribute('aria-invalid', 'true');
    $('emailHint').textContent = PAGE.emailBad;
    $('emailHint').classList.add('bad');
    email.focus();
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
        reason: form.elements.reason.value, site: form.elements.reason.value === PAGE.fieldReason ? $('site').value : '', message: message.value, email: address,
      }),
    });
    if (!res.ok) throw new Error(res.status);
    $('sentEmail').hidden = !address;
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
