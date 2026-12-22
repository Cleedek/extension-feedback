// Takes a message from the feedback form in the extensions and keeps it in the inbox (inbox.js),
// which Filip gets as one summary email every 3 days and can read any time on the dashboard at /admin.
// Problem reports (/report) and answers from the page after removing an extension (/bye) go there too.
// Inbox rows are deleted after 180 days. Message text is never logged.

import { EXTENSIONS, EMAIL, clean } from './shared.js';
import { byePage, byeAnswer } from './bye.js';
import { saveReport } from './report.js';
import { saveFound } from './found.js';
import { keep, digest } from './inbox.js';
import { admin } from './admin.js';
import { reviewPage, saveReview, publicReviews } from './review.js';

const TYPES = { problem: 'problem', idea: 'idea', other: 'message' };
const MAX_MESSAGE = 5000;

function reply(status, body, origin) {
  const headers = { 'Content-Type': 'application/json' };
  if (origin) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Vary'] = 'Origin';
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === '/admin' || path.startsWith('/admin/')) return admin(request, env);
    // The page Chrome opens after an extension is removed, and the answer sent from it.
    if (path === '/bye') {
      if (request.method === 'GET' || request.method === 'HEAD') return byePage(request);
      if (request.method === 'POST') return byeAnswer(request, env);
      return new Response(null, { status: 405 });
    }
    // Reviews of the Mac apps (review.js): the form the app opens, and the approved ones for cleedek.com.
    if (path === '/reviews' && request.method === 'GET') return publicReviews(request, env);
    if (path === '/review') {
      if (request.method === 'GET' || request.method === 'HEAD') return reviewPage(request, env);
      if (request.method !== 'POST') return new Response(null, { status: 405 });
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      if (!(await env.LIMIT.limit({ key: ip })).success) return reply(429, { error: 'too_many' });
      let data;
      try { data = await request.json(); } catch { return reply(400, { error: 'json' }); }
      try {
        const res = await saveReview(data, env);
        return reply(res.error ? 400 : 200, res);
      } catch (error) {
        console.error('review save failed', error?.message);
        return reply(502, { error: 'send' });
      }
    }

    // Only extension pages may call this. A script outside a browser can fake the origin,
    // which is why the limit per address below exists as well.
    const origin = request.headers.get('Origin') || '';
    if (!origin.startsWith('chrome-extension://')) return reply(403, { error: 'origin' });

    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type',
          'Access-Control-Max-Age': '86400',
          'Vary': 'Origin',
        },
      });
    }
    if (request.method !== 'POST') return reply(405, { error: 'method' }, origin);

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const { success } = await env.LIMIT.limit({ key: ip });
    if (!success) return reply(429, { error: 'too_many' }, origin);

    let data;
    try { data = await request.json(); }
    catch { return reply(400, { error: 'json' }, origin); }

    if (path === '/report') {
      const res = await saveReport(data, env);
      return reply(res.error ? 400 : 200, res, origin);
    }

    // "Where did you find us?" from the welcome page (found.js).
    if (path === '/found') {
      try {
        const res = await saveFound(data, env);
        return reply(res.error ? 400 : 200, res, origin);
      } catch (error) {
        console.error('found save failed', error?.message);
        return reply(502, { error: 'send' }, origin);
      }
    }

    const extension = EXTENSIONS[data?.ext];
    const type = TYPES[data?.type];
    const message = clean(data?.message, MAX_MESSAGE + 1);
    const email = clean(data?.email, 254);
    if (!extension || !type || !message || message.length > MAX_MESSAGE) return reply(400, { error: 'fields' }, origin);
    if (email && !EMAIL.test(email)) return reply(400, { error: 'email' }, origin);

    const tech = ['version', 'browser', 'os', 'lang']
      .map((key) => [key, clean(data?.tech?.[key], 60)])
      .filter(([, value]) => value);

    const text = [
      message,
      '',
      '---',
      `${extension}, ${type}`,
      email ? `Reply to: ${email}` : 'No reply address given',
      ...tech.map(([key, value]) => `${key}: ${value}`),
    ].join('\n');

    try {
      await keep(env, { kind: 'feedback', ext: data.ext, tag: type, note: message, subject: `${extension}: ${type}`, body: text, replyTo: email });
    } catch (error) {
      console.error('save failed', error?.message); // the error only, never the message
      return reply(502, { error: 'send' }, origin);
    }
    return reply(200, { ok: true }, origin);
  },

  // Every morning (wrangler.jsonc "triggers"): the summary email, if 3 days passed and something new came.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(digest(env));
  },
};
