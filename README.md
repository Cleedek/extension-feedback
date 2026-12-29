# Extension feedback

The small server behind the "Problem or idea?" form, the problem reports and the goodbye page (shown after uninstalling) of three Chrome extensions: [Subtitle Overlay](https://github.com/Cleedek/subtitle-overlay), [Snap Translate](https://github.com/Cleedek/snap-translate) and [Edge Trim](https://github.com/Cleedek/edge-trim).

A Cloudflare Worker at `feedback.cleedek.com`. Plain JavaScript, no build step, no dependencies.

## What it does

- **`/`** takes a message from the feedback form in an extension's popup.
- **`/report`** takes a problem report: only a website's name, a few yes/no checks and the answers clicked in the form (whether the player has a CC button, what exactly went wrong), the chosen translator and a short code of its last error, never the page or the video. An email comes along only when the person asks to hear back, and goes to the inbox, not to the report counts.
- **`/bye`** is the page Chrome opens after someone removes one of the extensions (`chrome.runtime.setUninstallURL`). It asks why, with reasons tailored to each extension and a short follow-up question with a few choices under most of them (`ASKS` in `src/bye.js`, texts in `src/ask-strings.js`), in 33 languages. The extension can add recent websites and a little about how it was used after `#` in the address. The browser never sends that part to a server: the page shows it, and nothing leaves the computer until the person presses Send.
- **`/admin`** is a password-protected dashboard for reading everything.

Everything goes to one inbox. Filip gets a summary email every 3 days, only when something new arrived. Inbox items are deleted after 180 days. An email address is kept only when someone leaves one, and for "My language was missing" it is deleted after the one promised email is sent.

Someone who left an address can be answered from the dashboard: Inbox, "To reply", **Write reply**. The text is prepared (Czech or English) with the version it was fixed in; edit it and press Send. It goes from `FROM` to that person only, is kept under Full details and marks the message answered. Answers come back to `FROM`, which Email Routing forwards.

## Run it locally

```bash
npm run dev
```

Then open `http://localhost:8790/bye?ext=snap-translate&v=1.1.1&lang=cs`. Emails are printed in the terminal instead of being sent. The dashboard is at `/admin` with the password `dev`; `SEED=1 npm run dev` fills it with made-up data.

```bash
npm test
```

## Deploy

```bash
npx wrangler deploy
```

The receiving address (`TO`) and the dashboard password (`ADMIN_PASSWORD`) are Cloudflare secrets, set with `npx wrangler secret put`, and never in this repository. Database changes are in `migrations/`.

## Translations

The texts people see are in `src/bye-strings.js`, `src/ask-strings.js` and `src/language-strings.js`, written by Claude and not yet checked by native speakers. Corrections are welcome.

## License

[GNU General Public License v3.0](LICENSE). You may use, study, change and share this code; if you publish a changed version, it has to stay open under the same license.
