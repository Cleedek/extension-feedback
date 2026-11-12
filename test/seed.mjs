// Made-up reports for looking at the dashboard locally (`SEED=1 npm run dev`). Never used live.
import { saveReport } from '../src/report.js';
import { setSite } from '../src/admin.js';
import { saveLanguage } from '../src/language.js';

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
  for (let i = 0; i < 9; i++) await ask('fa', '', i * 1.5, i < 7 ? `fa${i}@example.com` : '');
  for (let i = 0; i < 6; i++) await ask('ru', '', 2 + i * 3, i < 2 ? `ru${i}@example.com` : '', 'uk');
  for (let i = 0; i < 3; i++) await ask('bn', '', 6 + i * 4, i < 1 ? 'bn@example.com' : '');
  await ask('other:albánština', 'albánština', 12, 'sq@example.com', 'cs');
  await ask('other:albánština', 'Albánština', 15, '', 'cs');
  await ask('sw', '', 20);
  env.EMAIL = quiet;
}
