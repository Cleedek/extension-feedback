-- Reviews of Filip's Mac apps that aren't in the App Store (Pinchee first), written on /review.
-- The app opens that page with a random install ID: one review per install, sending again edits it.
-- Nothing is public until Filip approves it on the dashboard; /reviews lists only approved ones.
-- days and zooms are what the app said when it opened the page (how long and how much it was used).
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  created_at INTEGER NOT NULL,        -- ms since 1970
  updated_at INTEGER NOT NULL,
  app TEXT NOT NULL,
  install TEXT NOT NULL,              -- the app's random install ID, never shown
  stars INTEGER NOT NULL,             -- 1 to 5
  body TEXT,                          -- what they wrote, may be empty
  name TEXT,                          -- the name to show, may be empty ("A Pinchee user")
  email TEXT,                         -- only for Filip to ask something, never shown
  version TEXT,
  days INTEGER,
  uses INTEGER,
  status TEXT NOT NULL DEFAULT 'pending', -- pending | approved | rejected
  decided_at INTEGER,
  UNIQUE (app, install)
);
CREATE INDEX IF NOT EXISTS reviews_status ON reviews (app, status, updated_at);
