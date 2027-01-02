require("./logger"); // must be first — patches console before any other module loads
require("dotenv").config();

const express = require("express");
const session = require("express-session");
const SqliteStore = require("./session-store")(session);
const passport = require("passport");

const { startRefreshTimer, rollRecord, takeCachedRecord, fetchRecordByPlate, isDatasetEmpty, onOutage } = require("./dataset");
const { buildRollPayload, streakBonus, earnsStreakSaver, SAVER_MAX } = require("./scoring");
const {
  insertRoll, hasRolledToday, getTodayRank, getCurrentStreak, createMessage,
  settleStreakSavers, settleAllStreakSavers, countSavesSinceLastRoll, getStreakSavers, grantOutageSaver,
  backfillStreakSavers, refundDeadStreakSaves, repairDstStreakRolls, trimStreakSavers,
} = require("./db");
const assets = require("./assets");
const auth = require("./auth");
const rolls = require("./rolls");
const reactions = require("./reactions");
const admin = require("./admin");
const push = require("./push");

const app = express();
const PORT = process.env.PORT || 3000;

// Fly.io (and most reverse proxies) terminate TLS and forward requests over
// plain HTTP. Without this, Express sees req.secure=false and won't set the
// session cookie when secure:true is configured, logging users out on every request.
app.set("trust proxy", 1);

app.use((req, _res, next) => {
  console.log(`[http] ${req.method} ${req.path}`);
  next();
});

// Pages and assets need no session, so they're served before the session lookup.
app.use(assets.router);

app.use(express.json());

// Cookie session, persisted in the same SQLite file as everything else.
app.use(
  session({
    store: new SqliteStore(),
    secret: process.env.SESSION_SECRET || "dev-insecure-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    },
  })
);

app.use(passport.initialize());
app.use(passport.session());

// Auth + user-data routes.
app.use("/api/auth", auth.router);
app.use("/api", rolls.router);
app.use("/api", reactions.router);
app.use("/api/admin", admin.router);
app.use("/api/push", push.router);

// Public contact form. Anyone (logged-in or anonymous) may send a message; it
// lands in the admin dashboard. Tiny in-memory rate limiter slows spam per IP.
const contactHits = new Map();
const CONTACT_WINDOW_MS = 15 * 60 * 1000;
const CONTACT_MAX = 10;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

app.post("/api/contact", (req, res, next) => {
  const now = Date.now();
  const entry = contactHits.get(req.ip);
  if (!entry || now > entry.reset) {
    contactHits.set(req.ip, { count: 1, reset: now + CONTACT_WINDOW_MS });
  } else if (entry.count >= CONTACT_MAX) {
    return res.status(429).json({ error: "יותר מדי הודעות, נסו שוב מאוחר יותר" });
  } else {
    entry.count++;
  }

  try {
    const body = String(req.body.body || "").trim();
    let email = String(req.body.email || "").trim().toLowerCase();
    if (!body) {
      return res.status(400).json({ error: "לא ניתן לשלוח הודעה ריקה" });
    }
    if (body.length > 2000) {
      return res.status(400).json({ error: "ההודעה ארוכה מדי (עד 2000 תווים)" });
    }
    if (email && !EMAIL_RE.test(email)) {
      return res.status(400).json({ error: "כתובת מייל לא תקינה" });
    }
    let userId = null;
    if (req.user) {
      userId = req.user.id;
      if (!email) email = req.user.email;
    }
    createMessage({ userId, email: email || null, body });
    res.status(201).json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// The one endpoint that matters: the server rolls a random record, scores it,
// and hands the client a finished payload it can only animate — not influence.
// For a logged-in user we also persist the roll (using the server's own score).
app.get("/api/roll", async (req, res) => {
  if (req.user && hasRolledToday(req.user.id)) {
    return res.status(429).json({ error: "daily_limit" });
  }
  try {
    // Logged-in rolls are served instantly from the pre-fetched pool (refilled
    // in the background); anonymous rolls stay fully on-demand.
    const record = req.user ? await takeCachedRecord() : await rollRecord();
    const payload = buildRollPayload(record);
    let rank = null;
    if (req.user) {
      try {
        // Streak is derived from past rolls (no stored counter), so an in-progress
        // streak is always real. The bonus feeds the overall total, not the plate score.
        // Spend savers on any missed days first so they bridge the streak.
        settleStreakSavers(req.user.id);
        const streak = getCurrentStreak(req.user.id);
        payload.streak = streak;
        payload.streakBonus = streakBonus(streak);
        payload.saversUsed = countSavesSinceLastRoll(req.user.id);
        // A milestone reached with a full stock awards nothing (and must not flag the roll,
        // or deleting it would take a saver back).
        const savers = getStreakSavers(req.user.id);
        const saverDue = earnsStreakSaver(streak);
        payload.saverEarned = saverDue && savers < SAVER_MAX;
        payload.saversFull = saverDue && savers >= SAVER_MAX;
        payload.streakSavers = savers + (payload.saverEarned ? 1 : 0);
        payload.streakSaversMax = SAVER_MAX;
        insertRoll(req.user.id, payload);
        rank = getTodayRank(req.user.id);
      } catch (err) {
        // Saving is best-effort; never fail the roll because history write failed.
        console.error(`[roll] history save failed: ${err.message}`);
      }
    }
    res.json({ ...payload, rank });
  } catch (err) {
    console.error(`[roll] failed: ${err.message}`);
    if (err.code === "DATASET_UNAVAILABLE") {
      return res.status(503).json({ error: "dataset_unavailable" });
    }
    res.status(502).json({ error: "roll failed" });
  }
});

// "Rate my plate": look up a specific plate the user typed and score it with the
// exact same scoring as a roll. This is read-only — it NEVER writes to `rolls`
// (saving stays exclusive to /api/roll's random, authoritative payload), so a
// manual lookup can't be ranked. A tiny per-IP limiter slows scraping of the
// external registry.
const rateHits = new Map();
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX = 30;

app.get("/api/rate", async (req, res) => {
  const now = Date.now();
  const entry = rateHits.get(req.ip);
  if (!entry || now > entry.reset) {
    rateHits.set(req.ip, { count: 1, reset: now + RATE_WINDOW_MS });
  } else if (entry.count >= RATE_MAX) {
    return res.status(429).json({ error: "יותר מדי בקשות, נסו שוב מאוחר יותר" });
  } else {
    entry.count++;
  }

  const digits = String(req.query.plate || "").replace(/\D/g, "");
  if (digits.length < 5 || digits.length > 8) {
    return res.status(400).json({ error: "מספר רכב לא תקין" });
  }
  try {
    const record = await fetchRecordByPlate(digits);
    if (!record && isDatasetEmpty()) {
      return res.status(503).json({ error: "מאגר הרכבים של data.gov.il לא זמין כרגע, נסו שוב מאוחר יותר" });
    }
    if (!record) {
      return res.status(404).json({ error: "הרכב לא נמצא במאגר הרכבים" });
    }
    res.json(buildRollPayload(record));
  } catch (err) {
    console.error(`[rate] failed: ${err.message}`);
    res.status(502).json({ error: "rate failed" });
  }
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(`[error] ${err.stack || err.message}`);
  res.status(500).json({ error: "server error" });
});

// Rolling is down (data.gov.il reports an empty registry) → one free streak saver
// for everyone below the cap, at most once per Israel day (grantOutageSaver is idempotent).
onOutage(() => {
  if (grantOutageSaver()) console.log("[savers] dataset outage — granted everyone a streak saver");
});

// Spend savers on missed days in the background so profiles and the streak
// leaderboard show saved streaks without waiting for the user's next roll.
function settleSavers() {
  try {
    const spent = settleAllStreakSavers();
    if (spent) console.log(`[savers] spent ${spent} streak saver(s) on missed days`);
  } catch (err) {
    console.error(`[savers] settle failed: ${err.message}`);
  }
}
// One-time launch grant: savers for streaks built before savers existed (no-op after
// the first boot).
try {
  const awarded = backfillStreakSavers();
  if (awarded !== null) console.log(`[savers] launch backfill awarded savers to ${awarded} user(s)`);
} catch (err) {
  console.error(`[savers] launch backfill failed: ${err.message}`);
}
// One-time repair: refund savers the first settle logic burned on dead streaks.
try {
  const refunded = refundDeadStreakSaves();
  if (refunded !== null) console.log(`[savers] refunded ${refunded} saver(s) spent on dead streaks`);
} catch (err) {
  console.error(`[savers] dead-save refund failed: ${err.message}`);
}
// One-time repair: rolls stored with streaks cut short by the DST re-dating bug.
try {
  const repaired = repairDstStreakRolls();
  if (repaired !== null) console.log(`[streaks] DST repair: ${JSON.stringify(repaired)}`);
} catch (err) {
  console.error(`[streaks] DST repair failed: ${err.message}`);
}
// Enforce the saver cap on older balances. Old balances are logged so they can be restored.
try {
  for (const { id, streak_savers } of trimStreakSavers()) {
    console.log(`[savers] trimmed user #${id} from ${streak_savers} to ${SAVER_MAX} streak savers`);
  }
} catch (err) {
  console.error(`[savers] trim failed: ${err.message}`);
}
settleSavers();
setInterval(settleSavers, 10 * 60 * 1000).unref();

startRefreshTimer();
push.startReminderTimer();
app.listen(PORT, () => console.log(`[server] listening on http://localhost:${PORT}`));
