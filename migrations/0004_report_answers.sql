-- Two answers the problem report asks since Subtitle Overlay 1.3.3 (both optional, NULL for older versions):
-- cc: does the site's player have a subtitles (CC) button? on | wontTurnOn | none | burned | unknown
-- details: what exactly, picked from a few chips, comma-separated keys (report.js DETAILS).
-- An email address, when someone leaves one, goes to the inbox only (reply_to), never here.
ALTER TABLE reports ADD COLUMN cc TEXT;
ALTER TABLE reports ADD COLUMN details TEXT;
