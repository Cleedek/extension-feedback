-- "My language was missing" from the page after removing an extension (/bye).
-- One row per answer. The email is kept only until Filip releases that language and the one
-- "it's here" email goes out; then it is set to NULL. Nothing else personal is stored.
CREATE TABLE IF NOT EXISTS language_requests (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,        -- ms since 1970
  ext TEXT NOT NULL,
  lang_key TEXT NOT NULL,             -- a chip's code ("fa") or "other:" + what they typed, lowercased
  typed TEXT,                         -- what they typed for "Another language", as typed
  page_lang TEXT,                     -- the language the page was shown in, for the email
  email TEXT,                         -- NULL when none was left or after the email went out
  version TEXT,                       -- the version they removed
  notified_at INTEGER                 -- when the "it's here" email went out
);
CREATE INDEX IF NOT EXISTS language_requests_key ON language_requests (ext, lang_key);

-- Languages Filip marked as released on the dashboard.
CREATE TABLE IF NOT EXISTS languages (
  ext TEXT NOT NULL,
  lang_key TEXT NOT NULL,
  version TEXT NOT NULL,
  released_at INTEGER NOT NULL,
  PRIMARY KEY (ext, lang_key)
);
