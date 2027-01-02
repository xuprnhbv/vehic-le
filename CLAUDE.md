# CLAUDE.md

Guidance for working in this repo. For a user-facing overview see [README.md](README.md).

## What this is

A small Node + Express web app. The browser rolls a random Israeli license plate; the
**server** picks the record from the public data.gov.il vehicle registry, scores it, and
returns a finished payload. The client only plays the reveal animation. This split is the
whole point — it stops users from picking their own rare plate or faking a score.

It also has a **user system**: register (username/email/password with email verification)
or sign in with Google, plus per-user saved roll history and a global leaderboard. Accounts,
sessions, and saved rolls live in a local SQLite file (the app's *own* store, separate from
the remote registry it reads to roll plates).

## Layout

```
package.json     deps + "npm start" → node server/index.js, engines node>=22.13
.env             runtime config (gitignored — copy from .env.example, fill in values)
.env.example     config template with all supported keys documented
server/
  index.js       Express app: session+passport wiring, static, GET /api/roll (+ saves roll)
  assets.js      serves public/: pages get ?v=<hash> on their js/css (cached forever), pages
                 themselves cached 5 min in production
  dataset.js     data.gov.il client: cached row count + random-offset record fetch
  scoring.js     all scoring tables/logic + buildRollPayload (the client-ready shape)
  db.js          node:sqlite store — schema bootstrap + all query helpers
  session-store.js  custom express-session store backed by the same node:sqlite db
  auth.js        passport (local + Google) strategies and /api/auth/* routes
  mailer.js      verification + password-reset emails via Brevo's HTTPS API; console log in dev
  rolls.js       GET /api/me/history, /api/leaderboard, /api/perks, /api/announce (read-only)
public/          static client, served as-is
  index.html     roll page + account dialog + announcement popup (Hebrew, RTL)
  styles.css     all styles: slot-reel/count-up animations + auth/table UI
  app.js         roll animation only — fetches /api/roll and plays it back
  reveal.js      shared scoring reveal (roll + rate pages): plate digits, rev gauge, streak banner
  scene.js       decorative only: night-road canvas, the car + its paint colours, particles
  breakdown.js   shared score breakdown + expandable table rows (leaderboard, history, profile)
  perks.js       shared perk-chip factory + tap-to-show description popover (uses /api/perks)
  announce.js    site popup: fetches /api/announce, renders it, shows once per browser (by id)
  markdown.js    tiny safe markdown → HTML (bold/italic/{color|…}); shared by popup + admin preview
  shell.js       runs right after the top bar: draws menu + account area from the last known
                 login (localStorage "nav-user", display only), pre-fetches the menu's pages
  auth.js        auth header, account dialog views (login/register/forgot/reset/sent), notices
  history.html   logged-in user's saved rolls, newest first
  leaderboard.html  global leaderboard: today/30d/all-time best rolls, overall score, streaks
  admin.html     admin dashboard: six views switched by URL hash (#overview, #messages, #users,
                 #rolls, #popups, #logs); sidebar on desktop, bottom tab bar on phones
  admin.js       admin dashboard logic: loads each view on open, paged lists, confirm dialog, toasts
  privacy.html   privacy policy (linked from every footer + Google's consent screen); update it
                 when the app starts storing or sharing new user data
data/app.db      SQLite file, auto-created on first boot (directory + file are gitignored)
```

There is no build step and no framework on the client. The app's own data lives in SQLite
via Node's **built-in `node:sqlite`** (no native addon to compile). The remote data.gov.il
datastore is the source of plate records only. No automated test suite.

## How a roll flows

1. Client click handler ([public/app.js](public/app.js)) calls `GET /api/roll`.
2. [`rollRecord`](server/dataset.js) picks `randInt(0, cachedTotal-1)` **server-side** and
   fetches that single record. This random offset is the anti-cheat core — never move it
   to the client.
3. [`buildRollPayload`](server/scoring.js) scores the record and returns
   `{ plate, fields, platePerks, score, tier }`.
4. Client animates: `revealPlate` (slot reels; each digit lock brakes the car) then
   `revealScoring` (rows pay into the rev gauge; the car takes its registry colour when the
   `צבע` row lands). `Scene.*` is safe to call under `prefers-reduced-motion`.
5. If a user is logged in, the **server** also persists the roll inside the `/api/roll`
   handler using its own authoritative payload — the client never submits a score. It also
   computes the **daily streak** here (see below) and attaches `streak`/`streakBonus` to the
   stored payload.

## Daily streaks

Logged-in users earn a **streak bonus** for rolling on consecutive days. The streak is
*never* stored as a counter — [`getCurrentStreak`](server/db.js) derives it at roll time by
walking back over the user's distinct roll dates, so an in-progress streak is always
real. The roll "day" resets at midnight Israel time, not UTC. Stored timestamps are
always bucketed with the `israel_date()` SQL function in [`server/db.js`](server/db.js),
which uses the offset in force **when the roll was made** — never `date(created_at,
<today's offset>)`, which re-dates rolls near midnight after each DST change and breaks
streaks. Only `date('now', israelOffset())` uses the current offset. The bonus comes from [`streakBonus`](server/scoring.js)
(Standard curve: +2/day, capped at day 20, plus milestone jumps at 7/30/100 days).

The bonus is added to the player's **overall score** (`users.total_score`) and to the
**overall-score leaderboard** (the one scope that sums scores), but **never** to the
per-plate score (`rolls.score`) or tier, and **not** to the per-roll leaderboards
(*today* / *30 days* / *all time* are pure plate-rarity contests). Each roll stores its
own `streak` and `streak_bonus` columns so totals stay
consistent through `insertRoll`/`deleteRoll`/`deleteTodayRoll`. The client shows an escalating
streak flourish (`renderStreak`/`streakTier` in [public/reveal.js](public/reveal.js), five
tiers in [public/styles.css](public/styles.css)); the anonymous `/api/rate` path sends no
`streak`, so no streak UI appears.

### Streak savers

A **streak saver** covers one missed day so the streak survives. Balance lives in
`users.streak_savers`; each covered day is a row in `streak_saves`. The streak walk
(`walkStreak`/`liveStreakFrom` in [server/db.js](server/db.js)) treats saved days as
bridges that **don't add** to the count (10 days → saver → roll = 11).

- **Cap:** a user holds at most `SAVER_MAX` (10, in [server/scoring.js](server/scoring.js)).
  Every grant is clamped to it and the excess is lost. The UI shows balances as `X/10`, using
  the `streakSaversMax` the server sends. `trimStreakSavers` runs on each boot, after the
  one-time migrations, and logs the old balance of anyone it cuts down.
- **Earn:** a roll whose streak hits a multiple of 10 (`earnsStreakSaver` in
  [server/scoring.js](server/scoring.js)) gets +1, flagged by `rolls.saver_earned` so
  `deleteRoll`/`deleteTodayRoll` take it back (no farming via re-rolls). At the cap
  the roll earns nothing: `saver_earned` stays 0 and the payload carries `saversFull`.
- **Spend:** `settleStreakSavers` spends one per fully-missed day since the last
  rolled/saved day, through *yesterday* — but only when the balance covers the **whole**
  gap; an unbridgeable gap means the streak is already dead, so nothing is spent. It runs
  at the start of `/api/roll` and every 10 min for all users (`settleAllStreakSavers`), so
  an active streak meets each missed day as a gap of one and spends a saver per day
  until they run out.
- **Outage gift:** when data.gov.il reports 0 rows, `dataset.js` fires `onOutage` and
  `grantOutageSaver` gives every user below the cap +1, at most once per Israel day (`outage_grants`).
  Generic fetch/HTTP failures don't trigger it.
- **Admin grant:** the dashboard's users table shows each balance; `POST
  /api/admin/users/:id/streak-savers` (`adjustStreakSavers`) adds ±N (negative removes,
  kept within 0–10) and `POST /api/admin/streak-savers/grant-all` gives +N to everyone
  below the cap. Amounts are whole numbers up to 10; each grant is logged with the admin's name.
- The roll payload carries `saversUsed`, `saverEarned`, `saversFull`, `streakSavers`,
  `streakSaversMax` for the banner.
- **Launch backfill:** `backfillStreakSavers` ran once at the first boot with savers, giving
  each user `floor(live streak / 10)`. The `data_migrations` table records it so it never
  repeats — reuse that table for other one-time data migrations.
- **Launch repair:** `refundDeadStreakSaves` (one-time) refunded savers that the first,
  buggy settle logic spent on dormant players' long-dead streaks.
- **DST repair:** `repairDstStreakRolls` (one-time) corrected rolls stored with streaks cut
  short by the Oct 2026 DST re-dating bug: streak, bonus, saver flag, `total_score`, and
  missed savers. Savers wrongly awarded were left with the player.

## How auth flows

- **Register:** `POST /api/auth/register` validates input, hashes the password with bcryptjs,
  creates the user with `email_verified = 0`, generates a single-use token in `email_tokens`,
  and emails the link. The account exists immediately; login is blocked until
  verification. If the send fails, the account is still created, the response says
  `emailStatus: "failed"`, and the verify link is logged so you can verify manually.
- **Verify:** `GET /api/auth/verify?token=...` consumes the token (deletes it), sets
  `email_verified = 1`, then redirects to `/?verified=1`. Tokens expire after 24h.
- **Login:** `POST /api/auth/login` (Passport LocalStrategy) accepts username or email,
  and checks the bcrypt hash. Correct password on an unverified account → `403
  {code: "unverified"}` and a fresh verification email. The "check your inbox" screen can
  also re-send via `POST /api/auth/resend-verification`.
- **Forgot password:** `POST /api/auth/forgot-password` always answers `{ok: true}` and
  doesn't await the send, so it never reveals whether an address is registered. The emailed
  `/?reset=TOKEN` link (1h, single-use) opens the dialog's reset view, which calls `POST
  /api/auth/reset-password`. That sets the password, verifies the email, kills the user's
  other sessions and outstanding tokens (`setPassword`), and logs them in. Google-only
  accounts can use it to add a password.
- **Email cooldown:** all sends go through `sendAccountEmail` in `server/auth.js`: at most
  one email per account and purpose per minute (in memory).
- **Google OAuth:** `GET /api/auth/google` → Google consent → `GET /api/auth/google/callback`.
  On callback, if a `users` row with the same Google ID exists, it's used. If an existing
  account shares the same email, the Google ID is linked to it; if that account was never
  verified its password is dropped first (someone else may have pre-registered the address).
  Google addresses without `email_verified` are refused. Otherwise a new account is
  created with a derived username and `email_verified = 1` (Google is trusted).
- **Session:** cookie-based via `express-session`. The store is a tiny custom class in
  `session-store.js` backed by the `sessions` table in `data/app.db`. Sessions expire after
  30 days; a cleanup timer runs every 15 minutes.

## Database structure (`data/app.db`)

All tables are created idempotently on boot in [`server/db.js`](server/db.js).

### `users`
| column | type | notes |
|---|---|---|
| `id` | INTEGER PK | auto-increment |
| `username` | TEXT UNIQUE | 3-20 chars, letters/digits/underscore/Hebrew |
| `email` | TEXT UNIQUE | always stored lowercase |
| `email_verified` | INTEGER | 0 = unverified, 1 = verified |
| `password_hash` | TEXT | bcryptjs hash; NULL for Google-only accounts |
| `google_id` | TEXT UNIQUE | NULL for password-only accounts |
| `created_at` | TEXT | ISO datetime (SQLite default) |

### `email_tokens`
| column | type | notes |
|---|---|---|
| `token` | TEXT PK | 32-byte random hex, single-use |
| `user_id` | INTEGER | FK → `users.id` (CASCADE DELETE) |
| `purpose` | TEXT | `'verify'` (24h) or `'reset'` (1h) |
| `expires_at` | TEXT | ISO datetime; token is invalid after this |

Tokens are deleted on consumption (`consumeEmailToken`) regardless of expiry, so they are
always single-use. Expired-but-unconsumed tokens are harmless (rejected on lookup).

### `rolls`
| column | type | notes |
|---|---|---|
| `id` | INTEGER PK | auto-increment |
| `user_id` | INTEGER | FK → `users.id` (CASCADE DELETE) |
| `plate_display` | TEXT | formatted plate string e.g. `12-345-67` |
| `score` | INTEGER | server-authoritative **plate** score (no streak bonus) |
| `tier` | TEXT | S / A / B / C / D / F (from the plate score) |
| `payload_json` | TEXT | full JSON of the roll payload (incl. `streak`/`streakBonus`) |
| `streak` | INTEGER | consecutive-day count for this roll (1 = no streak) |
| `streak_bonus` | INTEGER | points the streak added to the user's total (not to `score`) |
| `saver_earned` | INTEGER | 1 if this roll awarded a streak saver (reverted on delete) |
| `created_at` | TEXT | ISO datetime |

Indexed on `(user_id, created_at DESC)` for history queries and on `score DESC` for the
leaderboard. Anonymous rolls are never written here. `users.total_score` =
`SUM(score) + SUM(streak_bonus)` — keep both sides in sync when mutating rolls.

### `sessions`
| column | type | notes |
|---|---|---|
| `sid` | TEXT PK | session ID (from express-session) |
| `data` | TEXT | JSON-serialised session object |
| `expires_at` | INTEGER | Unix-ms timestamp; rows past this are ignored and purged |

Managed entirely by `session-store.js` — do not write to this table directly.

### `announcements`
| column | type | notes |
|---|---|---|
| `id` | INTEGER PK | auto-increment; also the client's once-per-browser key |
| `body` | TEXT | markdown source (see [public/markdown.js](public/markdown.js)) |
| `starts_at` | TEXT | datetime (UTC); defaults to creation time |
| `ends_at` | TEXT | datetime (UTC); popup hidden once `datetime('now')` passes this |
| `created_at` | TEXT | ISO datetime (SQLite default) |

Admins create these in the dashboard (body + duration in hours). `getActiveAnnouncement`
returns the **newest** row whose `[starts_at, ends_at]` window is open; the public
`GET /api/announce` exposes only `{ id, body }`. The client renders the markdown and shows
it at most once per browser, keyed by `id` in `localStorage` (`announce-seen-ids`) — a new
announcement re-triggers, a dismissed one never does. See [`How announcements flow`](#how-announcements-flow).

## How announcements flow

1. An admin composes a popup in the dashboard ([public/admin.html](public/admin.html)): markdown
   body + how many hours it stays live. A live preview (shared renderer) shows exactly what
   visitors will see. `POST /api/admin/announcements` stores it with `ends_at = now + hours`.
2. On every page load, [public/announce.js](public/announce.js) calls `GET /api/announce`.
   The server returns the active announcement (or null) — the **window is enforced
   server-side**, so an expired popup never reaches the client.
3. If there's an active one whose `id` isn't already in the browser's `announce-seen-ids`,
   the client renders its markdown into the modal, shows it, and records the `id`.
4. Markdown is intentionally tiny and **HTML-escaped first** ([public/markdown.js](public/markdown.js)):
   `**bold**`, `*italic*`, `{accent|…}`/`{green|…}`/`{blue|…}`/`{red|…}`/`{muted|…}` color
   spans (whitelisted names only), blank line = paragraph. The body can't inject markup.

## Conventions & gotchas

- **Keep scoring server-only.** All tables (`MANUFACTURER_POINTS`, `MODEL_SCORES`,
  `COLOR_POINTS`, `FUEL_POINTS`, `PLATE_PERKS`, the `SCORERS` map) live in
  [server/scoring.js](server/scoring.js). Do **not** reintroduce them, the dataset URL, or
  the random roll into `public/`. The client keeps only a tiny duplicate `tierFor` used to
  animate the gauge mid-count-up (`TIERS` in [public/reveal.js](public/reveal.js), which also
  sizes the dial's zones, so keep it in step with the server's `tierFor`); the server still sends the authoritative final `tier`.
- **Lookup tables are order-sensitive.** `lookupPoints` returns the first substring match,
  so more specific keys must precede ones they contain (e.g. `"חשמל/בנזין"` before
  `"בנזין"`, `"כסף"` before `"אפור"`). Comments in the tables flag these — preserve order
  when editing.
- **`buildRollPayload` drops empty fields** (null/undefined/"") and emits `fields` in
  `FIELDS` order. The client renders the array verbatim — it no longer knows field labels
  or order, so any display change to which/how fields show happens here.
- **Hebrew + RTL.** Field labels, perk names, and UI text are Hebrew. Source strings are
  literal Hebrew, not escaped.
- **Row count is cached, not per-roll.** [`startRefreshTimer`](server/dataset.js) fetches
  the total once at boot and every 6h (`REFRESH_MS`). Don't add a count fetch to the roll
  path; `rollRecord` only lazily refreshes if the cache is still empty. Exception: a
  successful count of **0** is trusted (data.gov.il empties the table while re-importing),
  so rolls answer `503 dataset_unavailable` and re-check the count at most once a minute
  until rows return; an empty offset also triggers a refresh + one retry.
- **Node 22.13+ required** — for global `fetch` *and* the built-in `node:sqlite` module
  including `db.function` (declared in `package.json` engines). `node:sqlite` emits an `ExperimentalWarning` on
  boot; that's expected.
- **Saving a roll stays server-side.** Rows in `rolls` are written only inside `/api/roll`
  from the server's own payload. `rolls.js` is read-only — never add a client-driven
  "save my score" endpoint.
- **Email verification is required for password login.** Google accounts skip this (trusted
  as verified). Without `BREVO_API_KEY`, `mailer.js` logs the whole email to the console
  in dev; with `NODE_ENV=production` it fails instead. Failed verification sends log the
  link as a fallback (registration never 500s); reset links are never logged on failure.
- **Brevo config:** `MAIL_FROM` must be a sender verified in Brevo. Without an authenticated
  domain Brevo rewrites the visible From address to one of its own. Keep Brevo's "block
  unknown IPs" off for the API key: Fly's outgoing IP can change.
- **Config via `.env`** (loaded by `dotenv` at the top of `index.js`): `SESSION_SECRET`,
  `APP_BASE_URL`, `GOOGLE_CLIENT_ID/SECRET`, `BREVO_API_KEY`, `MAIL_FROM`. See `.env.example`. `PORT` overrides default `3000`. Google
  sign-in is silently disabled when `GOOGLE_CLIENT_ID/SECRET` are absent.

## Resetting the database (dev)

To wipe all accounts, sessions, rolls, and tokens without dropping the schema:

```bash
node -e "
const {DatabaseSync}=require('node:sqlite');
const db=new DatabaseSync('data/app.db');
db.exec('PRAGMA foreign_keys=ON');
db.exec('DELETE FROM rolls');
db.exec('DELETE FROM email_tokens');
db.exec('DELETE FROM sessions');
db.exec('DELETE FROM users');
console.log('DB reset');
"
```

## Running

```bash
npm install
cp .env.example .env   # then fill in SESSION_SECRET and BREVO_API_KEY
npm start              # http://localhost:3000
```

Manual verification: `curl http://localhost:3000/api/roll` a few times (each returns a
different scored payload), and load the page to eyeball the animation. There are no
automated tests.
