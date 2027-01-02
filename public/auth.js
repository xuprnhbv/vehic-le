// Client auth: renders the header auth area, drives the account dialog (login, register,
// forgot/reset password, check-your-inbox), and surfaces verification / OAuth notices. No scoring or roll logic lives here.

(function () {
  const authChannel = new BroadcastChannel("vehic-le-auth");
  const authArea = document.getElementById("authArea");
  const historyLink = document.getElementById("historyLink");
  const notice = document.getElementById("authNotice");
  const modal = document.getElementById("authModal");
  const modalClose = document.getElementById("modalClose");
  const views = modal.querySelectorAll(".auth-view");
  const title = document.getElementById("authTitle");
  const subtitle = document.getElementById("authSubtitle");
  const loginForm = document.getElementById("loginForm");
  const registerForm = document.getElementById("registerForm");
  const forgotForm = document.getElementById("forgotForm");
  const resetForm = document.getElementById("resetForm");
  const sentView = document.getElementById("sentView");
  const sentEmail = document.getElementById("sentEmail");
  const resendBtn = document.getElementById("resendBtn");
  const googleWrap = document.getElementById("googleWrap");

  const RESEND_WAIT_S = 60; // matches the server's per-account email cooldown
  const VIEW_TEXT = {
    login: ["ברוכים השבים", "התחברו כדי לשמור גלגולים ולהמשיך את הרצף"],
    register: ["יצירת חשבון", "שומרים כל גלגול, צוברים רצף ועולים בטבלה"],
    forgot: ["שכחת סיסמה?", "נשלח לך קישור לבחירת סיסמה חדשה"],
    reset: ["בחירת סיסמה חדשה", "אחרי השמירה תתבצע התחברות, ושאר המכשירים ינותקו"],
  };

  let googleEnabled = false;
  let resetToken = null;
  let resend = null; // { endpoint, email } behind the "check your inbox" screen
  let resendTimer = null;

  function showNotice(text, kind) {
    notice.textContent = text;
    notice.className = `auth-notice ${kind || ""}`;
  }

  // Surface ?verified / ?auth flags from server redirects, then clean the URL.
  // Returns true when this load is a successful email verification, so init()
  // can announce the auto-login to other tabs once /me confirms the session.
  function handleRedirectFlags() {
    const params = new URLSearchParams(location.search);
    let justVerified = false;
    if (params.get("verified") === "1") {
      justVerified = true;
    } else if (params.get("verified") === "invalid") {
      showNotice("קישור האימות לא תקין או שפג תוקפו. אפשר להתחבר כדי לקבל קישור חדש.", "err");
    } else if (params.get("auth") === "google_failed") {
      showNotice("ההתחברות עם Google נכשלה.", "err");
    }
    if (params.get("reset")) {
      resetToken = params.get("reset");
      openModal("reset");
    } else if (params.has("login")) {
      openModal("login");
    }
    if (["verified", "auth", "reset", "login"].some((p) => params.has(p))) {
      history.replaceState({}, "", location.pathname);
    }
    return justVerified;
  }

  function renderLoggedOut() {
    authArea.innerHTML = `<button type="button" class="login-trigger">התחבר / הרשם</button>`;
    authArea.querySelector(".login-trigger").addEventListener("click", () => openModal("login"));
    historyLink.classList.add("hidden");
  }

  function renderLoggedIn(user) {
    authArea.innerHTML = `
      <span class="user-name"><span class="nav-wide">שלום, </span><a class="username-link" dir="auto" href="/profile.html?user=${encodeURIComponent(user.username)}" title="הפרופיל שלי">${user.username}</a></span>
      <button type="button" class="logout-btn">התנתק</button>`;
    authArea.querySelector(".logout-btn").addEventListener("click", logout);
    historyLink.classList.remove("hidden");
    const adminLink = document.getElementById("adminLink");
    if (adminLink) adminLink.classList.toggle("hidden", !user.isAdmin);
    window.dispatchEvent(new CustomEvent("auth:loggedIn"));
  }

  // ── Account dialog ─────────────────────────────────────────────────────────

  function showView(name, [heading, sub] = VIEW_TEXT[name]) {
    views.forEach((v) => v.classList.toggle("hidden", v.dataset.view !== name));
    title.textContent = heading;
    subtitle.textContent = sub;
    googleWrap.classList.toggle("hidden", !googleEnabled || !["login", "register"].includes(name));
    views.forEach((v) => setMsg(v, ""));
    const view = modal.querySelector(`[data-view="${name}"]`);
    (view.querySelector("input") || title).focus();
  }

  function openModal(name) {
    if (!modal.open) modal.showModal();
    showView(name);
  }

  function setMsg(view, text, kind = "err") {
    const msg = view.querySelector(".form-msg");
    msg.className = `form-msg ${kind}`;
    msg.textContent = text;
    view.querySelectorAll("[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid"));
  }

  async function post(path, body) {
    try {
      const res = await fetch(`/api/auth/${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { ok: res.ok, data: await res.json() };
    } catch {
      return { ok: false, data: { error: "תקלת רשת, נסו שוב" } };
    }
  }

  // Shared submit handling: busy button, inline error, marks the offending field.
  // onError may return true to say it dealt with the failure itself.
  function onSubmit(form, path, getBody, onOk, onError) {
    const button = form.querySelector(".auth-submit");
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      setMsg(form, "");
      button.disabled = true;
      const { ok, data } = await post(path, getBody(form));
      button.disabled = false;
      if (ok) return onOk(data);
      if (onError?.(data)) return;
      setMsg(form, data.error || "משהו השתבש, נסו שוב");
      const field = data.field && form.elements[data.field];
      if (field) {
        field.setAttribute("aria-invalid", "true");
        field.focus();
      }
    });
  }

  function finishLogin({ user }) {
    modal.close();
    renderLoggedIn(user);
    authChannel.postMessage({ type: "login", user });
  }

  function startResendCountdown() {
    clearInterval(resendTimer);
    let left = RESEND_WAIT_S;
    const tick = () => {
      resendBtn.disabled = left > 0;
      resendBtn.textContent = left > 0 ? `שליחה חוזרת (${left})` : "שליחה חוזרת";
      if (left-- <= 0) clearInterval(resendTimer);
    };
    tick();
    resendTimer = setInterval(tick, 1000);
  }

  function stopResendCountdown() {
    clearInterval(resendTimer);
    resendBtn.disabled = false;
    resendBtn.textContent = "שליחה חוזרת";
  }

  // "Check your inbox" after registering, logging in unverified, or asking for a reset.
  function showSent({ endpoint, email, text, emailStatus = "sent" }) {
    resend = { endpoint, email };
    sentEmail.textContent = email;
    if (emailStatus === "failed") {
      showView("sent", ["המייל לא נשלח", "החשבון קיים, אבל שליחת מייל האימות נכשלה. נסו שוב:"]);
      stopResendCountdown();
    } else {
      showView("sent", text);
      if (emailStatus === "cooldown") setMsg(sentView, "כבר שלחנו מייל ברגעים האחרונים", "ok");
      startResendCountdown();
    }
  }

  onSubmit(
    loginForm,
    "login",
    (f) => ({ identifier: f.identifier.value, password: f.password.value }),
    finishLogin,
    (data) => {
      if (data.code !== "unverified") return false;
      showSent({
        endpoint: "resend-verification",
        email: data.email,
        emailStatus: data.emailStatus,
        text: ["צריך לאמת את המייל", "החשבון עוד לא אומת. שלחנו קישור אימות חדש לכתובת:"],
      });
      return true;
    }
  );

  onSubmit(
    registerForm,
    "register",
    (f) => ({ username: f.username.value, email: f.email.value, password: f.password.value }),
    (data) => {
      registerForm.reset();
      showSent({
        endpoint: "resend-verification",
        email: data.email,
        emailStatus: data.emailStatus,
        text: ["כמעט סיימנו", "שלחנו קישור לאימות החשבון לכתובת:"],
      });
    }
  );

  onSubmit(
    forgotForm,
    "forgot-password",
    (f) => ({ email: f.email.value }),
    () =>
      showSent({
        endpoint: "forgot-password",
        email: forgotForm.email.value.trim(),
        text: ["בדקו את המייל", "אם יש חשבון עם הכתובת הזו, נשלח אליה קישור לאיפוס:"],
      })
  );

  onSubmit(
    resetForm,
    "reset-password",
    (f) => ({ token: resetToken, password: f.password.value }),
    (data) => {
      resetToken = null;
      resetForm.reset();
      finishLogin(data);
      showNotice("הסיסמה עודכנה והתחברת לחשבון.", "ok");
    },
    (data) => {
      if (data.code !== "invalid_token") return false;
      showView("forgot");
      setMsg(forgotForm, "הקישור לא תקין או שפג תוקפו. אפשר לבקש קישור חדש כאן.");
      return true;
    }
  );

  resendBtn.addEventListener("click", async () => {
    resendBtn.disabled = true;
    const { ok, data } = await post(resend.endpoint, { email: resend.email });
    if (!ok) {
      resendBtn.disabled = false;
      return setMsg(sentView, data.error || "משהו השתבש, נסו שוב");
    }
    setMsg(sentView, "הבקשה התקבלה, המייל אמור להגיע תוך דקה", "ok");
    startResendCountdown();
  });

  modal.querySelectorAll("[data-goto]").forEach((btn) => {
    btn.addEventListener("click", () => {
      // Carry an address typed on the login screen over to "forgot password".
      const typed = loginForm.identifier.value.trim();
      if (btn.dataset.goto === "forgot" && typed.includes("@")) forgotForm.email.value = typed;
      showView(btn.dataset.goto);
    });
  });

  modal.querySelectorAll(".password-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = btn.previousElementSibling;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "הסתר" : "הצג";
      btn.setAttribute("aria-pressed", String(show));
    });
  });

  modalClose.addEventListener("click", () => modal.close());
  modal.addEventListener("mousedown", (e) => {
    if (e.target === modal) modal.close(); // backdrop: .auth-card covers the dialog itself
  });

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    authChannel.postMessage({ type: "logout" });
    renderLoggedOut();
    window.dispatchEvent(new CustomEvent("auth:loggedOut"));
  }

  // Boot: figure out who we are and whether Google is available.
  async function init() {
    const justVerified = handleRedirectFlags();
    try {
      const res = await fetch("/api/auth/me");
      const data = await res.json();
      googleEnabled = data.googleEnabled;
      const openView = modal.querySelector(".auth-view:not(.hidden)")?.dataset.view;
      googleWrap.classList.toggle("hidden", !googleEnabled || !["login", "register"].includes(openView));
      if (data.user) {
        renderLoggedIn(data.user);
        // The verify link logs the user in server-side; tell other open tabs
        // (e.g. the one they registered in) and confirm it in the notice.
        if (justVerified) {
          showNotice(`המייל אומת בהצלחה! התחברת בתור ${data.user.username}.`, "ok");
          authChannel.postMessage({ type: "login", user: data.user });
        }
      } else {
        renderLoggedOut();
        // Verified but not logged in (e.g. session login failed) — let them in manually.
        if (justVerified) showNotice("המייל אומת בהצלחה! אפשר להתחבר עכשיו.", "ok");
      }
    } catch {
      renderLoggedOut();
    }
  }

  authChannel.onmessage = ({ data }) => {
    if (data.type === "login") renderLoggedIn(data.user);
    else if (data.type === "logout") renderLoggedOut();
  };

  init();
})();
