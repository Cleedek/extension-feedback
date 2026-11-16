-- Everything that used to be emailed to Filip one by one: feedback form messages, answers from the
-- page after removing an extension, and problem reports. Kept here and sent as one summary every
-- few days (digest.js); readable any time on the dashboard. Rows older than 180 days are deleted.
CREATE TABLE IF NOT EXISTS inbox (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,        -- ms since 1970
  kind TEXT NOT NULL,                 -- feedback | uninstall | report
  ext TEXT NOT NULL,
  tag TEXT,                           -- feedback type, uninstall reason or problem, in English
  site TEXT,                          -- the website, when there is one
  subject TEXT NOT NULL,
  note TEXT,                          -- what the person wrote themselves, if anything
  body TEXT NOT NULL,                 -- the full text the old email had
  reply_to TEXT,                      -- an address the person left, if any
  replied_at INTEGER                  -- when Filip marked it answered on the dashboard
);
CREATE INDEX IF NOT EXISTS inbox_time ON inbox (created_at);

-- Small values the Worker remembers, like when the last summary went out.
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);
