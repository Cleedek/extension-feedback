-- What the problem report says about the translation since Subtitle Overlay 1.4.4 (all optional, NULL for older versions):
-- translator: the one chosen: google | gemini | claude | openai | local
-- model: the AI's model, a public name, or 'other' for any name the extension doesn't know
-- error: a short code of the last failure on that page (report.js ERRORS), never the message itself
-- auto_captions: 1/0: the subtitles were the site's automatic captions (known on YouTube only)
ALTER TABLE reports ADD COLUMN translator TEXT;
ALTER TABLE reports ADD COLUMN model TEXT;
ALTER TABLE reports ADD COLUMN error TEXT;
ALTER TABLE reports ADD COLUMN auto_captions INTEGER;
