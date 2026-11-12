// Takes a message from the feedback form in the extensions and emails it to the owner.
// The receiving address lives in the Worker's settings, so it is never in the public extension code.
// Message text from the form is not stored or logged here. Problem reports
// (/report, only a site's name and a few checks) are saved for the dashboard at /admin.

import { EXTENSIONS, EMAIL, clean } from './shared.js';
import { byePage, byeAnswer } from './bye.js';
import { saveReport, weekly } from './report.js';
import { admin } from './admin.js';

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
      await env.EMAIL.send({
        to: env.TO,
        from: env.FROM,
        subject: `${extension}: ${type}`,
        text,
        ...(email ? { replyTo: email } : {}),
      });
    } catch (error) {
      console.error('send failed', error?.message); // the error only, never the message
      return reply(502, { error: 'send' }, origin);
    }
    return reply(200, { ok: true }, origin);
  },

  // Every Monday morning (wrangler.jsonc "triggers"): the week's summary, if there was enough.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(weekly(env));
  },
};
