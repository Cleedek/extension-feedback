// Made-up reports for looking at the dashboard locally (`SEED=1 npm run dev`). Never used live.
import { saveReport } from '../src/report.js';
import { setSite } from '../src/admin.js';
import { saveLanguage } from '../src/language.js';
import { keep } from '../src/inbox.js';
import { saveFound } from '../src/found.js';

export async function seed(env, now = Date.now()) {
  const DAY = 864e5;
  const quiet = env.EMAIL;
  env.EMAIL = { send: async () => {} };
  let k = 0;
  const add = (site, daysAgo, over = {}) => saveReport({
    ext: 'subtitle-overlay', site, problem: 'no_subs', key: (++k).toString(16).padStart(16, '0'),
    checks: { video: true, siteSubs: false }, version: '1.0.19', browser: 'Chrome 142', os: 'macOS', lang: 'cs', translateTo: 'cs', ...over,
  }, env, now - daysAgo * DAY);
  for (let i = 0; i < 9; i++) await add('max.com', i * 0.7, i === 2 ? { note: 'Titulky v přehrávači mám zapnuté, nic.' } : {});
  for (let i = 0; i < 6; i++) await add('disneyplus.com', 10 + i * 5, { problem: i % 3 ? 'no_subs' : 'timing' });
  for (let i = 0; i < 14; i++) await add('skyshowtime.com', 20 + i * 2, { version: '1.0.18' });
  await setSite(env, { ext: 'subtitle-overlay', site: 'skyshowtime.com', status: 'fixed', fixedVersion: '1.0.19' }, now - 12 * DAY);
  await add('skyshowtime.com', 3, { version: '1.0.19', note: 'Pořád to nejde.' });
  for (let i = 0; i < 3; i++) await add('ivysilani.cz', i, { checks: { video: false, siteSubs: false } });
  await add('youtube.com', 4, { problem: 'bad_translation', checks: { video: true, siteSubs: true }, note: 'Překlad je moc doslovný.' });
  // Missing languages from the page after removing the extension.
  const ask = (key, typed, daysAgo, email = '', pageLang = 'en') => saveLanguage(env, {
    ext: 'subtitle-overlay', picked: { key, typed }, pageLang, email, version: '1.0.19' }, now - daysAgo * DAY);
  for (let i = 0; i < 9; i++) await ask('ur', '', i * 1.5, i < 7 ? `ur${i}@example.com` : '');
  for (let i = 0; i < 6; i++) await ask('ru', '', 2 + i * 3, i < 2 ? `ru${i}@example.com` : '', 'uk');
  for (let i = 0; i < 3; i++) await ask('mr', '', 6 + i * 4, i < 1 ? 'mr@example.com' : '');
  await ask('other:albánština', 'albánština', 12, 'sq@example.com', 'cs');
  await ask('other:albánština', 'Albánština', 15, '', 'cs');
  await ask('sw', '', 20);
  // Messages and uninstall answers for the Inbox.
  const say = (daysAgo, item) => keep(env, { body: `${item.note || '(no text)'}\n\n---\nmade-up example`, subject: item.subject || `${item.kind}: ${item.tag}`, ...item }, now - daysAgo * DAY);
  await say(0.3, { kind: 'feedback', ext: 'subtitle-overlay', tag: 'idea', note: 'Šlo by přidat nastavení velikosti písma zvlášť pro druhý jazyk?', replyTo: 'tereza@example.com' });
  await say(0.8, { kind: 'feedback', ext: 'subtitle-overlay', tag: 'problem', note: 'On Max the subtitles are 2 seconds late after I skip forward.' });
  await say(1.2, { kind: 'uninstall', ext: 'subtitle-overlay', tag: "subtitles didn't show on a website", site: 'max.com', note: 'Nefungovalo to na HBO.' });
  await say(1.5, { kind: 'uninstall', ext: 'subtitle-overlay', tag: 'too complicated' });
  await say(2.1, { kind: 'uninstall', ext: 'subtitle-overlay', tag: 'their language was missing', note: 'Need Urdu please', replyTo: 'ali@example.com' });
  await say(5, { kind: 'feedback', ext: 'subtitle-overlay', tag: 'message', note: 'Thanks, it works great on Netflix!' });
  // "Where did you find us?" from the welcome page.
  const found = (daysAgo, source, detail = '') => saveFound({ ext: 'snap-translate', source, detail }, env, now - daysAgo * DAY);
  await found(0.2, 'youtube', 'nějaký český kanál o rozšířeních');
  await found(0.5, 'reddit', 'r/chrome_extensions');
  for (let i = 0; i < 4; i++) await found(i, 'store');
  env.EMAIL = quiet;
}
