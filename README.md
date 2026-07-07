# TLScontact Appointment Watcher

Watches a **TLScontact** "Appointment booking" page — **legalization *or* visa** — and sends you a **Telegram alert the moment a slot opens**, including slots the calendar hides until they're officially "in range."

It logs in through **your own browser window** (you type the password and solve the CAPTCHA yourself), so **your password is never stored or seen by the tool**. By default it only **watches and alerts** — it does not book or change anything unless you explicitly turn that on.

---

## What you'll need

- A computer that can stay on while it watches (your laptop is fine — just don't let it sleep).
- **[Node.js](https://nodejs.org) v20 or newer** (check with `node -v`).
- **Google Chrome** installed (recommended — the watcher drives your real Chrome so it looks like a normal browser; it falls back to a bundled browser if Chrome isn't present).
- A **Telegram** account (to receive alerts).
- A TLScontact account (legalization or visa) with an application that has reached the **"Appointment booking"** step.

---

## Install (one time)

Open a Terminal in this folder and run:

```bash
npm install
npx playwright install chromium
```

The second command downloads the browser the watcher drives.

---

## Set it up (one time)

```bash
npm run setup
```

This walks you through four steps:

1. **Legalization or Visa?** — type `1` for legalization (`legalization-de.tlscontact.com`) or `2` for visa (`visas-de.tlscontact.com`). This just labels your alerts and guides the next step.
2. **Create a Telegram bot** — message [@BotFather](https://t.me/BotFather), send `/newbot`, and paste the token it gives you.
3. **Pick who gets alerts** — open your new bot in Telegram and tap **Start** (have anyone else who wants alerts do the same). The wizard detects everyone automatically.
4. **Choose what to watch** — paste your **Appointment booking** URL. To get it: log in to the matching TLScontact site in your normal browser, open/start an application, go to the *Appointment booking* step, and copy the address bar. It looks like:
   ```
   https://legalization-de.tlscontact.com/workflow/appointment-booking/<centre>/<id>   (legalization)
   https://visas-de.tlscontact.com/workflow/appointment-booking/<centre>/<id>          (visa)
   ```

You'll get a test message in Telegram when it's done. Everything is saved to a local `.env` file.

> Run `npm run setup` again any time to change the bot or the watched page.

---

## Run it

### Legalization
```bash
npm run watch
```
- A **browser window opens.** Log in to TLScontact and pass any check **once**, in that window.
- After that it watches automatically and messages you on Telegram.

### Visa (sits behind a Cloudflare "verify you are human" check)
The visa site blocks a bot-launched browser, so you launch Chrome yourself and the watcher
**attaches** to it — you clear the check as a human, it just rides your cleared session:
```bash
npm run chrome    # opens your real Chrome. Log in + click "verify you are human". Leave it open.
```
then, in a **second terminal**:
```bash
npm run watch     # attaches to that Chrome and starts watching
```
(`npm run setup` turns this on automatically when you pick **Visa**.)

### For both
- **Keep the Terminal(s) and the browser window open.** To keep your laptop awake (macOS): `caffeinate -i npm run watch`.
- **Stop it** any time with `Ctrl + C` (you'll get a "watcher stopped" alert).

---

## What the alerts look like

- **▶️ Started** — confirms it's running.
- **🚨 Appointment slot found: `<date> <time>`** — fires the instant a slot appears, then repeats every few seconds until you reply **`stop`** to the bot in Telegram. Open TLScontact and book it.
- **🔐 Login required** — your TLS session expired. The watcher **pauses without refreshing** so you can log back in + solve the CAPTCHA in the open window; it resumes on its own.
- **📊 Hourly summary** — a heartbeat so you know it's alive (if these stop, it's down).
- **🛑 Stopped** — it went down (with the reason).

---

## Options (edit `.env`, then restart)

| Setting | Default | What it does |
|---|---|---|
| `TLS_ONLY_BEFORE_DATE` | _(blank)_ | Set to a date (`YYYY-MM-DD`) to only alert for slots **before** it — e.g. you already hold a later appointment and only want earlier ones. Blank = alert for **any** availability. |
| `TLS_BOOK_APPOINTMENT_WHEN_FOUND` | `false` | `true` makes it auto-click **Book** when a slot is found. ⚠️ Leave `false` unless you understand the risks (see below). |
| `TLS_POLL_INTERVAL_MS` | `45000` | How often it checks (ms). Lower = faster but more likely to get rate-limited / logged out. |
| `ALERT_FOUND_SPAM_INTERVAL_MS` | `5000` | How often the "found" alert repeats until you reply `stop`. |
| `ALERT_TIMEZONE` | `UTC` | Timezone for the hourly summary (any IANA name, e.g. `Europe/Berlin`). |

---

## Important to know (honest limits)

- **You must solve the login CAPTCHA yourself.** When the TLS session expires (it does, periodically), the watcher pauses and pings you — it can't log back in on its own. While logged out, it's blind.
- **The visa site is a harder target than legalization.** `visas-de.tlscontact.com` sits behind a **Cloudflare "verifying you are human" check** that legalization doesn't have. Driving your real Chrome (the default) gives it the best legitimate chance, but Cloudflare may still challenge or block the automated browser. If it gets stuck on "just a moment…", the tool can't force its way through — you'd need to watch/book that site manually in your own browser.
- **Booking/payment is yours.** Even with auto-book on, it can only *reserve* a slot; **you** complete payment (usually within ~30 min). The tool never handles payment.
- **Already have an appointment?** Set `TLS_ONLY_BEFORE_DATE` and keep `TLS_BOOK_APPOINTMENT_WHEN_FOUND=false`. On TLScontact, changing an appointment **cancels the current one first** — so let the bot only *alert*, and decide for yourself whether to risk rescheduling. The watcher (read-only) never touches your booking.
- **It's an underdog against commercial booking farms** (many accounts, rotating IPs, paid CAPTCHA solvers). Your edge is seeing hidden inventory and reacting fast — not guaranteed wins.
- Run **one** watcher at a time, and don't open a separate login window while it's running (they fight over the same browser profile).
- Automated access may be against TLScontact's terms — use responsibly, for your own appointment.

---

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Configure legalization/visa + Telegram + the watched page (re-runnable). |
| `npm run chrome` | **(Visa only)** Open your real Chrome with debugging so the watcher can attach to it. Log in + clear the "verify you are human" check here. |
| `npm run watch` | Start watching (legalization: opens a browser; visa: attaches to the Chrome from `npm run chrome`). |
| `npm run login` | Open a browser just to log in / refresh your session (legalization). |
| `npm run test:notify` | Send a test Telegram alert to confirm it's wired up. |
| `npm run inspect` | One-off check of the current page state (no booking). |
| `npm test` | Run the test suite. |

---

## Troubleshooting

- **"Not configured yet"** → run `npm run setup`.
- **No Telegram messages** → run `npm run test:notify`. If it errors, re-run `npm run setup` (token or chat id is off).
- **Browser opens then bounces to the home page** → your session is logged out; the watcher will pause and ask you to log in. Do so in that window.
- **Blank browser tabs keep opening** → a previous run is still holding the browser. Stop everything and remove the lock:
  ```bash
  pkill -f "cli.js watch"; rm -f playwright-profile/SingletonLock data/watcher.lock
  ```
- **Visa site stuck on "verify you are human"** → don't let the watcher launch its own browser for the visa site. Use `npm run chrome`, clear the check **yourself** in that window, then `npm run watch` (it attaches to your cleared session). If it re-challenges later, the watcher pauses and pings you — just re-clear it in that Chrome window.
- **`npm run watch` says "Could not connect to Chrome…"** (visa) → you skipped `npm run chrome`, or that window was closed. Start it first and leave it open.
- **It logged out overnight** → expected; log back in when it pings you. Lower `TLS_POLL_INTERVAL_MS` cautiously if it happens too often, or run it on an always-on machine.

---

## Privacy & safety

- Your TLS password is **never stored** — you type it into the real browser yourself.
- All settings live in a local `.env` file (git-ignored). Your Telegram bot token is in there — keep the folder private.
- By default the tool is **read-only**: it watches and alerts, and changes nothing on your account.
