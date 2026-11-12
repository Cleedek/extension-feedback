-- Problem reports sent from inside an extension ("Subtitles don't show on this site").
-- Only the site's name (example.com) is kept, never the page address.
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,        -- ms since 1970
  ext TEXT NOT NULL,
  site TEXT NOT NULL,
  problem TEXT NOT NULL,              -- no_subs | bad_translation | timing | other
  video INTEGER,                      -- 1/0: the extension saw a video
  site_subs INTEGER,                  -- 1/0: subtitles came from the site
  version TEXT,
  version_num INTEGER,                -- 1.0.19 -> 1000019, to compare with a fix
  browser TEXT,
  os TEXT,
  ui_lang TEXT,
  translate_to TEXT,
  note TEXT,
  dedupe TEXT UNIQUE                  -- one report per install, site, problem and day
);
CREATE INDEX IF NOT EXISTS reports_site ON reports (ext, site, created_at);
CREATE INDEX IF NOT EXISTS reports_time ON reports (created_at);

-- What Filip decided about a site on the dashboard.
CREATE TABLE IF NOT EXISTS sites (
  ext TEXT NOT NULL,
  site TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',  -- open | fixed | ignored
  fixed_version TEXT,
  fixed_num INTEGER,
  fixed_at INTEGER,
  note TEXT,
  alerted_at INTEGER,                   -- last "5 reports this week" email
  PRIMARY KEY (ext, site)
);
