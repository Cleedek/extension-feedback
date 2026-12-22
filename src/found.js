// "Where did you find Snap Translate?", asked once on the last screen of the welcome page. Optional.
// Only the choice and what the person typed is kept, in the inbox table (kind "found", deleted after 180 days
// like the rest). It has its own part in the summary email and on the dashboard, not a place in the inbox list.

import { EXTENSIONS, clean } from './shared.js';
import { keep } from './inbox.js';

// What the extension sends -> what Filip reads.
export const SOURCES = {
  youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', reddit: 'Reddit',
  store: 'Chrome Web Store', google: 'Google search', ai: 'AI chat', friend: 'A friend', other: 'Somewhere else',
};

export async function saveFound(data, env, now = Date.now()) {
  const ext = Object.hasOwn(EXTENSIONS, data?.ext) ? data.ext : '';
  const source = Object.hasOwn(SOURCES, data?.source) ? SOURCES[data.source] : '';
  if (!ext || !source) return { error: 'fields' };
  const note = clean(data?.detail, 200);
  await keep(env, { kind: 'found', ext, tag: source, note, subject: `${EXTENSIONS[ext]} found on: ${source}`, body: note || '(nothing written)' }, now);
  return { ok: true };
}

// For the dashboard: how many per source, and the newest answers with something written.
export async function foundData(env, ext) {
  const { results: counts } = await env.DB.prepare(
    `SELECT tag, COUNT(*) AS n FROM inbox WHERE ext = ? AND kind = 'found' GROUP BY tag ORDER BY n DESC, tag`,
  ).bind(ext).all();
  const { results: notes } = await env.DB.prepare(
    `SELECT created_at, tag, note FROM inbox WHERE ext = ? AND kind = 'found' AND note IS NOT NULL ORDER BY created_at DESC LIMIT 200`,
  ).bind(ext).all();
  return { counts, notes };
}
