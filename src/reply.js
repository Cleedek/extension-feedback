// "Write reply" on the dashboard: sends Filip's answer to someone who left an address and marks the
// message answered. The person never goes out in the request: only the message's id does, and the address
// comes from the database, so the route can't be used to email anyone else.

import { EXTENSIONS, clean } from './shared.js';

export const MAX_SUBJECT = 200;
export const MAX_TEXT = 5000;

// An address left with "My language was missing" is only for the one release email (language.js).
export const onlyForLanguage = (row) => row.kind === 'uninstall' && /^Language: /m.test(row.body || '');

// The language the person used, from the lines under the message.
export const langOf = (row) => /^(?:lang|Extension language): ([\w-]+)$/m.exec(row.body || '')?.[1] || '';

export async function sendReply(env, body, now = Date.now()) {
  const subject = clean(body?.subject, MAX_SUBJECT + 1).replace(/\s+/g, ' ');
  const text = clean(body?.text, MAX_TEXT + 1);
  if (!Number.isInteger(body?.id) || !subject || !text || subject.length > MAX_SUBJECT || text.length > MAX_TEXT) return { error: 'fields' };
  const row = await env.DB.prepare('SELECT id, kind, ext, body, reply_to, replied_at FROM inbox WHERE id = ?').bind(body.id).first();
  if (!row?.reply_to || !EXTENSIONS[row.ext]) return { error: 'unknown' };
  if (onlyForLanguage(row)) return { error: 'language' };

  // Marked answered before sending: a second click or tab finds it taken, so nobody gets the email twice.
  const claim = await env.DB.prepare('UPDATE inbox SET replied_at = ? WHERE id = ? AND replied_at IS NULL').bind(now, row.id).run();
  if (!claim.meta.changes) return { error: 'answered' };
  try {
    // No replyTo: env.FROM is forwarded to Filip (Cloudflare Email Routing), so answers reach him
    // without giving out his own address.
    await env.EMAIL.send({ to: row.reply_to, from: env.FROM, subject, text });
  } catch (error) {
    // Not the address, only the error: the address must never end up in the logs.
    console.error('reply failed', error?.message);
    await env.DB.prepare('UPDATE inbox SET replied_at = NULL WHERE id = ?').bind(row.id).run();
    return { error: 'send', lastError: String(error?.code || error?.message || 'unknown').slice(0, 80) };
  }
  // What was sent stays with the message, under Full details. It is out already, so failing here is no error.
  try {
    await env.DB.prepare('UPDATE inbox SET body = body || ? WHERE id = ?')
      .bind(`\n\n--- Your reply, ${new Date(now).toISOString().slice(0, 10)} ---\n${subject}\n\n${text}`, row.id).run();
  } catch (error) { console.error('saving the reply failed', error?.message); }
  return { ok: true };
}
