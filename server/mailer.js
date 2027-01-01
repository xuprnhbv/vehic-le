// Account emails (verification + password reset), sent through Brevo's HTTPS API
// (https://developers.brevo.com/reference/sendtransacemail), so there is no mailbox or
// SMTP server to run. Without BREVO_API_KEY the email is logged to the console in dev;
// in production a missing key is an error, so reset links never end up in the logs.

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const SEND_TIMEOUT_MS = 10 * 1000;

const APP_BASE_URL = (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/$/, "");
const SENDER = parseSender(process.env.MAIL_FROM || "Vehic-le <no-reply@example.com>");

// "Name <a@b.c>" or a bare address → Brevo's { name, email } sender object.
function parseSender(from) {
  const m = from.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  return m ? { name: m[1] || "Vehic-le", email: m[2].trim() } : { name: "Vehic-le", email: from.trim() };
}

const verifyUrl = (token) => `${APP_BASE_URL}/api/auth/verify?token=${token}`;
const resetUrl = (token) => `${APP_BASE_URL}/?reset=${token}`;

async function sendEmail({ to, subject, text, html, tag }) {
  const apiKey = process.env.BREVO_API_KEY;
  if (!apiKey) {
    if (process.env.NODE_ENV === "production") throw new Error("BREVO_API_KEY is not set");
    console.log(`[mailer] (no BREVO_API_KEY) ${tag} email for ${to}:\n${text}`);
    return;
  }

  const res = await fetch(BREVO_URL, {
    method: "POST",
    headers: { "api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      sender: SENDER,
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
      tags: [tag],
    }),
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new Error(`Brevo responded ${res.status}: ${detail}`);
  }
  console.log(`[mailer] ${tag} email sent to ${to}`);
}

// Shared layout: heading, one line of text, one button, the raw link, a footnote.
function renderEmail({ heading, intro, button, url, footnote }) {
  return {
    text: `${heading}\n\n${intro}\n${url}\n\n${footnote}`,
    html: `
      <div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.6;max-width:480px;margin:0 auto;padding:24px;color:#0f172a;text-align:right;">
        <h2 style="margin:0 0 12px;">${heading}</h2>
        <p>${intro}</p>
        <p style="margin:24px 0;"><a href="${url}" style="background:#fbbf24;color:#1c1917;font-weight:bold;padding:12px 24px;border-radius:8px;text-decoration:none;display:inline-block;">${button}</a></p>
        <p style="color:#64748b;font-size:13px;">הכפתור לא עובד? העתיקו את הקישור לדפדפן:<br><span dir="ltr" style="word-break:break-all;">${url}</span></p>
        <p style="color:#64748b;font-size:13px;">${footnote}</p>
      </div>`,
  };
}

function sendVerificationEmail(user, token) {
  return sendEmail({
    to: user.email,
    subject: "אימות חשבון · Vehic-le",
    tag: "verify",
    ...renderEmail({
      heading: `שלום ${user.username}, ברוכים הבאים ל-Vehic-le`,
      intro: "נשאר רק לאמת את כתובת המייל כדי להתחיל לשמור גלגולים ולצבור רצף:",
      button: "אימות החשבון",
      url: verifyUrl(token),
      footnote: "הקישור תקף ל-24 שעות. לא נרשמתם? אפשר להתעלם מהמייל הזה.",
    }),
  });
}

function sendPasswordResetEmail(user, token) {
  return sendEmail({
    to: user.email,
    subject: "איפוס סיסמה · Vehic-le",
    tag: "password-reset",
    ...renderEmail({
      heading: `שלום ${user.username}`,
      intro: "קיבלנו בקשה לאפס את הסיסמה שלך. לבחירת סיסמה חדשה:",
      button: "בחירת סיסמה חדשה",
      url: resetUrl(token),
      footnote: "הקישור תקף לשעה אחת. לא ביקשתם לאפס? אפשר להתעלם, הסיסמה לא תשתנה.",
    }),
  });
}

module.exports = { sendVerificationEmail, sendPasswordResetEmail, verifyUrl };
