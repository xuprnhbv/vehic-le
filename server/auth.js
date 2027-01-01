// Authentication: Passport strategies (local + Google) and the /api/auth routes.
// Local accounts must verify their email before they can log in; Google accounts
// are trusted as verified. Sessions are cookie-based (configured in index.js).

const express = require("express");
const passport = require("passport");
const bcrypt = require("bcryptjs");
const { Strategy: LocalStrategy } = require("passport-local");
const { Strategy: GoogleStrategy } = require("passport-google-oauth20");

const db = require("./db");
const { sendVerificationEmail, sendPasswordResetEmail, verifyUrl } = require("./mailer");

const APP_BASE_URL = (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, "");

// ── Passport session (de)serialization ───────────────────────────────────────

passport.serializeUser((user, done) => done(null, user.id));
passport.deserializeUser((id, done) => {
  try {
    done(null, db.findUserById(id) || false);
  } catch (err) {
    done(err);
  }
});

// ── Local strategy: username OR email + password ──────────────────────────────

passport.use(
  new LocalStrategy({ usernameField: "identifier", passwordField: "password" }, (identifier, password, done) => {
    try {
      const id = String(identifier || "").trim();
      const user = id.includes("@") ? db.findUserByEmail(id) : db.findUserByUsername(id);
      if (!user || !user.password_hash) {
        return done(null, false, { message: "שם משתמש או סיסמה שגויים" });
      }
      if (!bcrypt.compareSync(password, user.password_hash)) {
        return done(null, false, { message: "שם משתמש או סיסמה שגויים" });
      }
      if (!user.email_verified) {
        // Password was right, so it's safe for the login route to act on this account.
        return done(null, false, { unverifiedUser: user });
      }
      return done(null, user);
    } catch (err) {
      return done(err);
    }
  })
);

// Derive a free username from the Google profile. The display name is free text, so keep
// only the characters registration allows (usernames are rendered into the page).
function uniqueUsername(displayName, email) {
  const clean = (s) => String(s || "").replace(/[^A-Za-z0-9_\u0590-\u05FF]/g, "").slice(0, 20);
  const base = [clean(displayName), clean(email.split("@")[0])].find((s) => s.length >= 3) || "user";
  let username = base;
  for (let n = 1; db.findUserByUsername(username); n++) {
    username = base.slice(0, 20 - String(n).length) + n;
  }
  return username;
}

// ── Google strategy (only registered if credentials are present) ──────────────

const googleEnabled = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
if (googleEnabled) {
  passport.use(
    new GoogleStrategy(
      {
        clientID: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        callbackURL: `${APP_BASE_URL}/api/auth/google/callback`,
        state: true, // CSRF protection: the callback must match the session that started it
      },
      (accessToken, refreshToken, profile, done) => {
        try {
          let user = db.findUserByGoogleId(profile.id);
          if (user) return done(null, user);

          // Only an address Google itself verified may claim or create an account.
          const { value, verified } = profile.emails?.[0] || {};
          const email = verified ? value?.toLowerCase() : null;
          if (!email) return done(null, false);

          // Link to an existing account with the same email, if any.
          const existing = db.findUserByEmail(email);
          if (existing) {
            if (!existing.email_verified) {
              // Nobody proved they own this address, so the password may belong to
              // someone who pre-registered it. Drop it before handing the account over.
              db.setPassword(existing.id, null);
              db.verifyUserEmail(existing.id);
            }
            db.setGoogleId(existing.id, profile.id);
            return done(null, db.findUserById(existing.id));
          }

          // Fresh Google account.
          const username = uniqueUsername(profile.displayName, email);
          user = db.createUser({
            username,
            email,
            googleId: profile.id,
            emailVerified: true,
          });
          return done(null, user);
        } catch (err) {
          return done(err);
        }
      }
    )
  );
}

// ── Tiny in-memory rate limiter (slows brute force on register/login) ─────────

function rateLimit({ windowMs, max }) {
  const hits = new Map();
  return (req, res, next) => {
    const key = req.ip;
    const now = Date.now();
    const entry = hits.get(key);
    if (!entry || now > entry.reset) {
      hits.set(key, { count: 1, reset: now + windowMs });
      return next();
    }
    if (entry.count >= max) {
      return res.status(429).json({ error: "יותר מדי נסיונות, נסה שוב מאוחר יותר" });
    }
    entry.count++;
    next();
  };
}

// ── Account emails ────────────────────────────────────────────────────────────

// At most one email of each kind per account per minute, so nobody can flood an inbox.
const EMAIL_COOLDOWN_MS = 60 * 1000;
const lastEmailAt = new Map(); // "purpose:userId" → ms timestamp

// Returns "sent", "cooldown" (one went out moments ago) or "failed". Never throws: a mail
// outage must not break registration or login.
async function sendAccountEmail(user, purpose) {
  const key = `${purpose}:${user.id}`;
  if (Date.now() - (lastEmailAt.get(key) || 0) < EMAIL_COOLDOWN_MS) return "cooldown";
  lastEmailAt.set(key, Date.now());

  let token;
  try {
    token = db.createEmailToken(user.id, purpose);
    await (purpose === "reset" ? sendPasswordResetEmail : sendVerificationEmail)(user, token);
    return "sent";
  } catch (err) {
    lastEmailAt.delete(key);
    console.error(`[auth] ${purpose} email failed for ${user.email}: ${err.message}`);
    // Lets an admin verify the account by hand. Reset links are never logged here.
    if (token && purpose === "verify") console.error(`[auth] fallback verify link: ${verifyUrl(token)}`);
    return "failed";
  }
}

// ── Validation helpers ────────────────────────────────────────────────────────

const USERNAME_RE = /^[A-Za-z0-9_֐-׿]{3,20}$/; // letters/digits/underscore/Hebrew
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const passwordError = (password) =>
  password.length < 8 ? "הסיסמה חייבת להכיל לפחות 8 תווים" : null;

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    emailVerified: Boolean(user.email_verified),
    isAdmin: Boolean(user.is_admin),
  };
}

// ── Router ────────────────────────────────────────────────────────────────────

const router = express.Router();
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20 });
const emailLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });

router.post("/register", authLimiter, async (req, res, next) => {
  try {
    const username = String(req.body.username || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (!USERNAME_RE.test(username)) {
      return res.status(400).json({ field: "username", error: "שם משתמש: 3-20 תווים, אותיות, ספרות וקו תחתון בלבד" });
    }
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ field: "email", error: "כתובת מייל לא תקינה" });
    }
    if (passwordError(password)) {
      return res.status(400).json({ field: "password", error: passwordError(password) });
    }
    if (db.findUserByUsername(username)) {
      return res.status(409).json({ field: "username", error: "שם המשתמש כבר תפוס" });
    }
    if (db.findUserByEmail(email)) {
      return res.status(409).json({ field: "email", error: "כתובת המייל כבר רשומה. אפשר להתחבר או לאפס סיסמה" });
    }

    const passwordHash = bcrypt.hashSync(password, 12);
    const user = db.createUser({ username, email, passwordHash, emailVerified: false });
    const emailStatus = await sendAccountEmail(user, "verify");
    res.status(201).json({ email: user.email, emailStatus });
  } catch (err) {
    next(err);
  }
});

router.get("/verify", (req, res, next) => {
  try {
    const userId = db.consumeEmailToken(String(req.query.token || ""), "verify");
    if (!userId) return res.redirect("/?verified=invalid");
    db.verifyUserEmail(userId);
    // Log the freshly verified user into this browser session so they don't
    // have to type their credentials again. If login fails for any reason we
    // still redirect with the success flag — they can log in manually.
    const user = db.findUserById(userId);
    if (!user) return res.redirect("/?verified=1");
    req.login(user, (loginErr) => {
      if (loginErr) return res.redirect("/?verified=1");
      res.redirect("/?verified=1");
    });
  } catch (err) {
    next(err);
  }
});

// Re-send the verification email from the "check your inbox" screen. Answers the same
// whether or not the address has an account.
router.post("/resend-verification", emailLimiter, (req, res, next) => {
  try {
    const user = db.findUserByEmail(String(req.body.email || ""));
    if (user && !user.email_verified) sendAccountEmail(user, "verify");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// Email a password-reset link. Same answer either way, and the send isn't awaited, so
// neither the response nor its timing reveals which addresses are registered.
router.post("/forgot-password", emailLimiter, (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!EMAIL_RE.test(email)) {
      return res.status(400).json({ field: "email", error: "כתובת מייל לא תקינה" });
    }
    const user = db.findUserByEmail(email);
    if (user) sendAccountEmail(user, "reset");
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

router.post("/reset-password", authLimiter, (req, res, next) => {
  try {
    // Check the password before consuming the token, so a typo doesn't burn the link.
    const password = String(req.body.password || "");
    if (passwordError(password)) {
      return res.status(400).json({ field: "password", error: passwordError(password) });
    }
    const userId = db.consumeEmailToken(String(req.body.token || ""), "reset");
    if (!userId) {
      return res.status(400).json({ code: "invalid_token", error: "הקישור לא תקין או שפג תוקפו" });
    }
    db.setPassword(userId, bcrypt.hashSync(password, 12));
    db.verifyUserEmail(userId); // the link reached their inbox, which proves ownership
    const user = db.findUserById(userId);
    req.login(user, (loginErr) => {
      if (loginErr) return next(loginErr);
      res.json({ user: publicUser(user) });
    });
  } catch (err) {
    next(err);
  }
});

router.post("/login", authLimiter, (req, res, next) => {
  passport.authenticate("local", async (err, user, info) => {
    if (err) return next(err);
    if (info?.unverifiedUser) {
      try {
        const emailStatus = await sendAccountEmail(info.unverifiedUser, "verify");
        return res.status(403).json({
          code: "unverified",
          error: "יש לאמת את כתובת המייל לפני ההתחברות",
          email: info.unverifiedUser.email,
          emailStatus,
        });
      } catch (sendErr) {
        return next(sendErr);
      }
    }
    if (!user) return res.status(401).json({ error: info?.message || "ההתחברות נכשלה" });
    req.login(user, (loginErr) => {
      if (loginErr) return next(loginErr);
      res.json({ user: publicUser(user) });
    });
  })(req, res, next);
});

router.post("/logout", (req, res, next) => {
  req.logout((err) => {
    if (err) return next(err);
    req.session.destroy(() => {
      res.clearCookie("connect.sid");
      res.json({ ok: true });
    });
  });
});

router.get("/me", (req, res) => {
  res.json({ user: publicUser(req.user), googleEnabled });
});

if (googleEnabled) {
  router.get("/google", passport.authenticate("google", { scope: ["profile", "email"] }));
  router.get(
    "/google/callback",
    passport.authenticate("google", { failureRedirect: "/?auth=google_failed" }),
    (req, res) => res.redirect("/"),
    // Token-exchange errors land here; send the visitor back to the site, not to raw JSON.
    (err, req, res, _next) => {
      console.error(`[auth] Google sign-in failed: ${err.message}`);
      res.redirect("/?auth=google_failed");
    }
  );
}

// Guard for protected routes (used by history endpoint).
function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: "נדרשת התחברות" });
  next();
}

function requireAdmin(req, res, next) {
  if (!req.isAuthenticated() || req.user.is_admin !== 1) {
    return res.status(403).json({ error: "גישה אסורה" });
  }
  next();
}

module.exports = { router, requireAuth, requireAdmin, publicUser };
