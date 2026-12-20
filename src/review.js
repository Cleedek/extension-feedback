// Reviews of Filip's Mac apps outside the App Store (Pinchee first).
//   GET  /review?app=pinchee&i=<install>&v=1.0&d=12&z=48   the form, opened from inside the app
//   POST /review                                           saves it (one per install; sending again edits it)
//   GET  /reviews?app=pinchee                              approved reviews as JSON, for cleedek.com
// The app adds a random install ID and how long and how much it was used. A free app can be downloaded by
// anyone, so this only keeps out people who never opened it. The real check is Filip: nothing is public
// until he approves it on the dashboard, and the page says every genuine review is published, good or bad
// (EU rules ask a business to say whether and how reviews are checked).
// The page's look is temporary: the real design comes later.

import { EMAIL, clean } from './shared.js';
import { keep } from './inbox.js';

export const APPS = { pinchee: 'Pinchee' };
const INSTALL = /^[a-z0-9-]{16,64}$/i;
export const MAX_BODY = 1500;
const MAX_NAME = 40;

const int = (v, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : null; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { 'Content-Type': 'application/json', ...headers },
});

export async function reviewPage(request, env) {
  const q = new URL(request.url).searchParams;
  const app = APPS[q.get('app')] ? q.get('app') : '';
  const install = clean(q.get('i'), 64);
  const ok = app && INSTALL.test(install);
  const old = ok ? await env.DB.prepare('SELECT stars, body, name, email FROM reviews WHERE app = ? AND install = ?').bind(app, install).first() : null;
  const name = APPS[app] || 'the app';
  const ctx = ok ? { app, install, version: clean(q.get('v'), 20), days: int(q.get('d'), 100000), uses: int(q.get('z'), 10000000) } : null;
  return new Response(page({ name, ctx, old }), {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' },
  });
}

export async function saveReview(data, env, now = Date.now()) {
  const app = APPS[data?.app] ? data.app : '';
  const install = clean(data?.install, 64);
  const stars = Number(data?.stars);
  const body = clean(data?.body, MAX_BODY + 1);
  const name = clean(data?.name, MAX_NAME + 1);
  const email = clean(data?.email, 254);
  if (!app || !INSTALL.test(install) || !Number.isInteger(stars) || stars < 1 || stars > 5) return { error: 'fields' };
  if (body.length > MAX_BODY || name.length > MAX_NAME) return { error: 'too_long' };
  if (email && !EMAIL.test(email)) return { error: 'email' };
  const version = clean(data?.version, 20) || null;
  const days = int(data?.days, 100000);
  const uses = int(data?.uses, 10000000);

  const before = await env.DB.prepare('SELECT id FROM reviews WHERE app = ? AND install = ?').bind(app, install).first();
  // Sending again edits the review, and an edited review waits for approval again.
  await env.DB.prepare(
    `INSERT INTO reviews (created_at, updated_at, app, install, stars, body, name, email, version, days, uses, status)
     VALUES (?1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'pending')
     ON CONFLICT (app, install) DO UPDATE SET updated_at = ?1, stars = ?4, body = ?5, name = ?6, email = ?7,
       version = ?8, days = ?9, uses = ?10, status = 'pending', decided_at = NULL`,
  ).bind(now, app, install, stars, body || null, name || null, email || null, version, days, uses).run();

  const text = [
    `${'★'.repeat(stars)}${'☆'.repeat(5 - stars)}  ${name || '(no name)'}`,
    body || '(nothing written)',
    '',
    '---',
    `${APPS[app]} review${before ? ', edited' : ''}. Approve or reject it on the dashboard.`,
    `Used ${days ?? '?'} days, ${uses ?? '?'} zooms, version ${version || '?'}`,
    email ? `Email (not shown): ${email}` : 'No email given',
  ].join('\n');
  try {
    // waits: false, an address here is for Filip's questions, not someone waiting for a reply.
    await keep(env, { kind: 'review', ext: app, tag: `${stars} stars`, note: body, subject: `${APPS[app]}: ${stars}-star review`, body: text, replyTo: email, waits: false }, now);
  } catch (error) {
    console.error('review inbox failed', error?.message); // the review itself is saved
  }
  return { ok: true, edited: Boolean(before) };
}

// Approved reviews for the website, newest first. Only what is shown: no install ID, no email.
export async function publicReviews(request, env) {
  const app = new URL(request.url).searchParams.get('app');
  const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' };
  if (!APPS[app]) return json({ error: 'app' }, 404, cors);
  const { results } = await env.DB.prepare(
    `SELECT stars, body, name, days, updated_at FROM reviews WHERE app = ? AND status = 'approved' ORDER BY updated_at DESC LIMIT 200`,
  ).bind(app).all();
  const reviews = results.map((r) => ({
    stars: r.stars, text: r.body || '', name: r.name || `A ${APPS[app]} user`,
    usedDays: r.days, date: new Date(r.updated_at).toISOString().slice(0, 10),
  }));
  const average = reviews.length ? Math.round((reviews.reduce((n, r) => n + r.stars, 0) / reviews.length) * 10) / 10 : null;
  return json({ app: APPS[app], count: reviews.length, average, reviews }, 200, cors);
}

// For the dashboard.
export async function reviewData(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, created_at, updated_at, app, stars, body, name, email, version, days, uses, status, decided_at
     FROM reviews ORDER BY (status = 'pending') DESC, updated_at DESC LIMIT 500`,
  ).all();
  return { apps: APPS, reviews: results };
}

export async function setReview(env, body, now = Date.now()) {
  const status = ['pending', 'approved', 'rejected'].includes(body?.status) ? body.status : '';
  if (!Number.isInteger(body?.id) || !status) return { error: 'fields' };
  await env.DB.prepare('UPDATE reviews SET status = ?, decided_at = ? WHERE id = ?')
    .bind(status, status === 'pending' ? null : now, body.id).run();
  return { ok: true };
}

function page({ name, ctx, old }) {
  const stars = old?.stars || 0;
  const form = ctx ? `
  <form id="f" novalidate>
    <fieldset class="stars" aria-required="true">
      <legend>Your rating</legend>
      <div class="row">${[5, 4, 3, 2, 1].map((n) => `<input type="radio" name="stars" id="s${n}" value="${n}"${n === stars ? ' checked' : ''}><label for="s${n}" title="${n} of 5"><span class="sr">${n} of 5</span></label>`).join('')}</div>
    </fieldset>
    <label class="field"><span>Your review <span class="opt">(optional)</span></span>
      <textarea name="body" rows="5" maxlength="${MAX_BODY}" placeholder="What do you use it for? What works, what doesn't?">${esc(old?.body)}</textarea>
    </label>
    <label class="field"><span>Name to show <span class="opt">(optional)</span></span>
      <input name="name" maxlength="${MAX_NAME}" autocomplete="nickname" placeholder="A ${esc(name)} user" value="${esc(old?.name)}">
    </label>
    <label class="field"><span>Email <span class="opt">(optional, never shown)</span></span>
      <input name="email" type="email" maxlength="254" autocomplete="email" placeholder="Only if I may ask you something" value="${esc(old?.email)}">
    </label>
    <p class="note">I read every review before it appears on cleedek.com and publish every genuine one, good or bad. Only spam and abuse are left out.</p>
    <p class="err" id="err" role="alert" hidden></p>
    <button type="submit" id="send">${old ? 'Update review' : 'Send review'}</button>
  </form>
  <div id="done" hidden>
    <h2>Thank you!</h2>
    <p>Your review will appear on cleedek.com after a quick check. You can change it any time from ${esc(name)}'s menu: Write a review.</p>
  </div>` : `
  <p>Reviews are written from inside ${esc(name)}, so only people who use it can write one. Open ${esc(name)} from the menu bar and choose <b>Write a review</b>.</p>`;

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Review ${esc(name)}</title>
<style>
:root { color-scheme: dark; --amber: rgb(255,153,20); --muted: rgba(255,255,255,.6); }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0d0d0e; color: #fff;
  font: 15px/1.5 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; padding: 32px 16px; }
main { width: min(480px, 100%); }
h1 { font-size: 28px; margin: 0 0 6px; letter-spacing: -.01em; }
h2 { font-size: 22px; margin: 0 0 6px; }
p { color: var(--muted); margin: 0 0 18px; }
form { display: grid; gap: 18px; }
fieldset { border: 0; padding: 0; margin: 0; }
legend { font-size: 13px; color: rgba(255,255,255,.85); padding: 0; margin-bottom: 6px; }
.row { display: flex; gap: 4px; flex-direction: row-reverse; justify-content: flex-end; }
.stars input { position: absolute; opacity: 0; pointer-events: none; }
.stars label { width: 40px; height: 40px; cursor: pointer; background: rgba(255,255,255,.28);
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.3L12 17.1l-5.6 3 1.1-6.3L2.9 9.4l6.3-.9z'/%3E%3C/svg%3E") center/32px no-repeat;
          mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M12 2.8l2.8 5.7 6.3.9-4.6 4.4 1.1 6.3L12 17.1l-5.6 3 1.1-6.3L2.9 9.4l6.3-.9z'/%3E%3C/svg%3E") center/32px no-repeat; }
/* Stars are in the markup 5 to 1 and shown reversed: a checked star and every star left of it light up. */
.stars input:checked ~ label, .stars label:hover, .stars label:hover ~ label { background: var(--amber); }
.stars input:focus-visible + label { outline: 2px solid var(--amber); outline-offset: 2px; border-radius: 6px; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
.field { display: grid; gap: 6px; font-size: 13px; color: rgba(255,255,255,.85); }
.opt { color: var(--muted); }
input, textarea { font: inherit; color: #fff; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12);
  border-radius: 12px; padding: 10px 12px; width: 100%; }
textarea { resize: vertical; }
input:focus, textarea:focus { outline: 2px solid var(--amber); outline-offset: 0; border-color: transparent; }
.note { font-size: 13px; margin: 0; }
.err { color: rgb(255,120,100); margin: 0; font-size: 14px; }
button { font: 600 15px/1 inherit; font-family: inherit; color: #1a1000; background: var(--amber); border: 0; border-radius: 999px;
  height: 44px; padding: 0 24px; cursor: pointer; justify-self: start; }
button:disabled { opacity: .5; cursor: default; }
</style></head>
<body><main>
  <h1>Review ${esc(name)}</h1>
  ${form}
</main>
${ctx ? `<script>
const ctx = ${JSON.stringify(ctx).replace(/</g, '\\u003c')};
const f = document.getElementById('f'), err = document.getElementById('err'), send = document.getElementById('send');
const MSG = { fields: 'Pick a rating from 1 to 5 stars first.', email: 'That email address looks wrong.', too_long: 'That is a bit too long.', too_many: 'Too many tries, wait a minute.' };
f.addEventListener('submit', async (e) => {
  e.preventDefault();
  const v = new FormData(f);
  if (!v.get('stars')) { err.textContent = MSG.fields; err.hidden = false; return; }
  send.disabled = true; err.hidden = true;
  try {
    const res = await fetch('/review', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...ctx, stars: Number(v.get('stars')), body: v.get('body'), name: v.get('name'), email: v.get('email') }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok || !r.ok) throw new Error(r.error || 'send');
    f.hidden = true; document.getElementById('done').hidden = false;
  } catch (x) {
    err.textContent = MSG[x.message] || 'It did not go through. Please try again.'; err.hidden = false; send.disabled = false;
  }
});
</script>` : ''}
</body></html>`;
}
