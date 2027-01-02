// Admin dashboard (admin.html): six views switched by the URL hash. Each view reloads its
// data when opened. All authority is server-side (requireAdmin on /api/admin/*).
(async function () {
  const $ = (id) => document.getElementById(id);

  // Start from the remembered login when it's an admin; the server check still runs, and
  // the API refuses everyone else regardless.
  const checked = fetch("/api/auth/me").then((r) => r.json()).then((d) => d.user).catch(() => null);
  const leaveUnlessAdmin = (user) => { if (!user?.isAdmin) location.href = "/"; return user; };
  let me = Shell.user;
  if (me?.isAdmin) checked.then(leaveUnlessAdmin);
  else me = leaveUnlessAdmin(await checked);
  if (!me?.isAdmin) return;

  // ── Helpers ──────────────────────────────────────────────────────────────

  const ENTITIES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);
  const icon = (name, cls = "") => `<svg class="icon ${cls}" aria-hidden="true"><use href="#i-${name}" /></svg>`;
  const num = (n) => Number(n).toLocaleString("he-IL");

  const toDate = (s) => new Date(s.replace(" ", "T") + "Z"); // SQLite UTC → Date
  const fmtDay = (s) => toDate(s).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "2-digit" });
  const fmtTime = (s) => toDate(s).toLocaleString("he-IL", { day: "numeric", month: "numeric", year: "2-digit", hour: "2-digit", minute: "2-digit" });

  async function api(path, method = "GET", body) {
    const res = await fetch(`/api/admin${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "הפעולה נכשלה, נסו שוב");
    return data;
  }

  let toastTimer;
  function toast(text, isError = false) {
    const el = $("toast");
    el.textContent = text;
    el.className = `ad-toast show${isError ? " err" : ""}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), isError ? 6000 : 3000);
  }

  // Runs a button's request: locks the button, reports the outcome, then reloads.
  async function act(btn, request, done, ...reload) {
    btn.disabled = true;
    try {
      const data = await request();
      toast(typeof done === "function" ? done(data) : done);
      await Promise.all(reload.map((load) => load()));
    } catch (err) {
      toast(err instanceof TypeError ? "אין חיבור לשרת, נסו שוב" : err.message, true);
    } finally {
      btn.disabled = false;
    }
  }

  function ask({ title, text, ok, danger = true }) {
    const dialog = $("confirmDialog");
    $("confirmTitle").textContent = title;
    $("confirmText").textContent = text;
    $("confirmOk").textContent = ok;
    $("confirmOk").className = `ad-btn ${danger ? "ad-btn-danger" : "ad-btn-primary"}`;
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) =>
      dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true }));
  }

  function showError(el, load) {
    el.innerHTML = `<div class="ad-empty"><p>הטעינה נכשלה.</p><button type="button" class="ad-btn">נסו שוב</button></div>`;
    el.querySelector("button").addEventListener("click", () => load());
  }

  // ── Paged lists (client-side, 20 rows per page) ──────────────────────────

  const PAGE_SIZE = 20;

  // `fetchRows` → array, `row` → HTML. load(true) goes back to page one (new search).
  // Otherwise the page and any expanded row survive the reload.
  function pagedList(key, { fetchRows, row, empty }) {
    const list = $(`${key}List`);
    const pagerEl = $(`${key}Pager`);
    let rows = [];
    let page = 0;
    let request = 0;

    function render() {
      const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
      page = Math.min(page, pages - 1);
      const openId = list.querySelector("details[open]")?.dataset.id;
      list.innerHTML = rows.length
        ? rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(row).join("")
        : `<p class="ad-empty">${empty()}</p>`;
      const reopen = openId && list.querySelector(`details[data-id="${openId}"]`);
      if (reopen) reopen.open = true;
      pagerEl.classList.toggle("hidden", pages === 1);
      pagerEl.innerHTML = `
        <button type="button" class="ad-btn" data-step="-1" ${page === 0 ? "disabled" : ""}>הקודם</button>
        <span>עמוד ${page + 1} מתוך ${pages}</span>
        <button type="button" class="ad-btn" data-step="1" ${page === pages - 1 ? "disabled" : ""}>הבא</button>`;
    }

    pagerEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-step]");
      if (!btn) return;
      page += Number(btn.dataset.step);
      render();
      scrollTo({ top: 0 });
    });

    return async function load(reset = false) {
      const mine = ++request;
      try {
        const result = await fetchRows();
        if (mine !== request) return; // a newer search is on its way
        rows = result;
        if (reset) page = 0;
        render();
      } catch {
        if (mine !== request) return;
        pagerEl.classList.add("hidden");
        showError(list, load);
      }
    };
  }

  function debounce(fn) {
    let timer;
    return () => { clearTimeout(timer); timer = setTimeout(fn, 300); };
  }

  // ── Messages ─────────────────────────────────────────────────────────────

  let unread = 0;

  const loadMessages = pagedList("messages", {
    async fetchRows() {
      const data = await api("/messages");
      unread = data.unread;
      const badge = $("msgUnreadBadge");
      badge.textContent = unread;
      badge.setAttribute("aria-label", `${unread} שלא נקראו`);
      badge.classList.toggle("hidden", !unread);
      return data.messages;
    },
    empty: () => "אין הודעות. פניות מדף יצירת הקשר יופיעו כאן.",
    row: (m) => `
      <details class="ad-row ad-msg ${m.is_read ? "" : "is-unread"}" data-id="${m.id}">
        <summary>
          <bdi class="ad-name">${m.username ? esc(m.username) : "אנונימי"}</bdi>
          <span class="ad-excerpt">${m.is_read ? "" : '<span class="sr-only">לא נקראה. </span>'}${esc(m.body)}</span>
          <time>${fmtTime(m.created_at)}</time>
          ${icon("chevron", "ad-chevron")}
        </summary>
        <div class="ad-row-body">
          <p class="ad-msg-text" dir="auto">${esc(m.body)}</p>
          ${m.email ? `<a class="ad-mail" dir="ltr" href="mailto:${esc(encodeURIComponent(m.email).replace("%40", "@"))}">${esc(m.email)}</a>` : ""}
          <div class="ad-actions">
            <button type="button" class="ad-btn" data-act="read" data-read="${m.is_read}">${m.is_read ? "סמן כלא נקרא" : "סמן כנקרא"}</button>
            <button type="button" class="ad-btn ad-btn-danger" data-act="delete">מחק הודעה</button>
          </div>
        </div>
      </details>`,
  });

  $("messagesList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const { id } = btn.closest(".ad-row").dataset;
    if (btn.dataset.act === "read") {
      const isRead = btn.dataset.read !== "1";
      act(btn, () => api(`/messages/${id}/read`, "PATCH", { isRead }),
        isRead ? "ההודעה סומנה כנקראה" : "ההודעה סומנה כלא נקראה", loadMessages);
    } else if (await ask({ title: "למחוק את ההודעה?", text: "אי אפשר לשחזר הודעה שנמחקה.", ok: "מחק הודעה" })) {
      act(btn, () => api(`/messages/${id}`, "DELETE"), "ההודעה נמחקה", loadMessages);
    }
  });

  // ── Users ────────────────────────────────────────────────────────────────

  let saversMax; // sent with the users list

  const loadUsers = pagedList("users", {
    async fetchRows() {
      const q = $("userSearch").value.trim();
      const data = await api(q ? `/users?q=${encodeURIComponent(q)}` : "/users");
      saversMax = data.streakSaversMax;
      $("grantAllAmount").max = saversMax;
      return data.users;
    },
    empty: () => ($("userSearch").value.trim() ? "לא נמצאו משתמשים שמתאימים לחיפוש." : "עדיין אין משתמשים."),
    row: (u) => `
      <details class="ad-row ad-user" data-id="${u.id}" data-name="${esc(u.username)}" data-admin="${u.is_admin}">
        <summary>
          <span class="ad-who">
            <bdi class="ad-name">${esc(u.username)}</bdi>
            ${u.id === me.id ? '<span class="ad-tag">אתה</span>' : ""}
            ${u.is_admin ? '<span class="ad-tag ad-tag-accent">מנהל</span>' : ""}
            ${u.email_verified ? "" : '<span class="ad-tag ad-tag-warn">לא מאומת</span>'}
          </span>
          <bdi class="ad-email" dir="ltr">${esc(u.email)}</bdi>
          <span class="ad-facts">
            <span><b>${num(u.roll_count)}</b> גלגולים</span>
            <span><b dir="ltr">${u.streak_savers}/${saversMax}</b> שומרים</span>
            <span>נרשם <b>${fmtDay(u.created_at)}</b></span>
          </span>
          ${icon("chevron", "ad-chevron")}
        </summary>
        <div class="ad-row-body">
          <form class="ad-savers">
            <label for="savers-${u.id}">שומרי רצף</label>
            <input id="savers-${u.id}" class="ad-input" type="number" inputmode="numeric" min="1" max="${saversMax}" step="1" value="1" required />
            <button class="ad-btn" value="1" ${u.streak_savers >= saversMax ? "disabled" : ""}>הוסף</button>
            <button class="ad-btn" value="-1" ${u.streak_savers <= 0 ? "disabled" : ""}>הורד</button>
          </form>
          <div class="ad-actions">
            <a class="ad-btn" href="/profile.html?user=${encodeURIComponent(u.username)}">לפרופיל</a>
            <button type="button" class="ad-btn" data-act="reset" ${u.rolled_today ? "" : "disabled"}>${u.rolled_today ? "אפס גלגול היום" : "לא גלגל היום"}</button>
            ${u.id === me.id ? "" : `
              <button type="button" class="ad-btn" data-act="admin">${u.is_admin ? "הסר מנהל" : "הפוך למנהל"}</button>
              <button type="button" class="ad-btn ad-btn-danger" data-act="delete">מחק משתמש</button>`}
          </div>
        </div>
      </details>`,
  });

  $("usersList").addEventListener("submit", (e) => {
    e.preventDefault();
    const { id, name } = e.target.closest(".ad-row").dataset;
    const amount = Number(e.target.querySelector("input").value) * Number(e.submitter.value);
    act(e.submitter, () => api(`/users/${id}/streak-savers`, "POST", { amount }),
      (d) => `היתרה של ${name}: ${d.streakSavers} מתוך ${saversMax} שומרים`, loadUsers);
  });

  $("usersList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const { id, name, admin } = btn.closest(".ad-row").dataset;

    if (btn.dataset.act === "reset") {
      if (!await ask({ title: `לאפס את גלגול היום של ${name}?`, text: "הגלגול והניקוד שלו יימחקו, ויהיה אפשר לגלגל שוב היום.", ok: "אפס גלגול" })) return;
      act(btn, () => api(`/users/${id}/today-roll`, "DELETE"), `גלגול היום של ${name} אופס`, loadUsers);
    } else if (btn.dataset.act === "admin") {
      const isAdmin = admin !== "1";
      if (!await ask(isAdmin
        ? { title: `להפוך את ${name} למנהל?`, text: "מנהלים רואים ומשנים את כל מה שיש בלוח הזה.", ok: "הפוך למנהל", danger: false }
        : { title: `להסיר את ${name} מהמנהלים?`, text: "הגישה ללוח הניהול תיחסם מיד.", ok: "הסר מנהל" })) return;
      act(btn, () => api(`/users/${id}/admin`, "PATCH", { isAdmin }),
        isAdmin ? `הרשאות מנהל ניתנו ל-${name}` : `הרשאות המנהל של ${name} הוסרו`, loadUsers);
    } else {
      if (!await ask({ title: `למחוק את ${name}?`, text: "החשבון וכל הגלגולים שלו יימחקו לצמיתות.", ok: "מחק משתמש" })) return;
      act(btn, () => api(`/users/${id}`, "DELETE"), `המשתמש ${name} נמחק`, loadUsers);
    }
  });

  $("grantAllForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = Number($("grantAllAmount").value);
    if (!await ask({
      title: amount === 1 ? "להעניק שומר רצף לכולם?" : `להעניק ${amount} שומרי רצף לכולם?`,
      text: `מי שמגיע ל-${saversMax ?? 10} שומרים לא יקבל מעבר לזה.`,
      ok: "הענק לכולם",
      danger: false,
    })) return;
    act(e.submitter, () => api("/streak-savers/grant-all", "POST", { amount }),
      (d) => `שומרי רצף הוענקו ל-${num(d.users)} משתמשים`, loadUsers);
  });

  $("userSearch").addEventListener("input", debounce(() => loadUsers(true)));

  // ── Rolls ────────────────────────────────────────────────────────────────

  const loadRolls = pagedList("rolls", {
    async fetchRows() {
      const params = new URLSearchParams({ user: $("rollUserFilter").value.trim(), tier: $("rollTierFilter").value });
      return (await api(`/rolls?${params}`)).rolls;
    },
    empty: () => ($("rollUserFilter").value.trim() || $("rollTierFilter").value
      ? "אין גלגולים שמתאימים לסינון." : "עדיין אין גלגולים."),
    row: (r) => `
      <div class="ad-row ad-roll" data-id="${r.id}" data-plate="${esc(r.plate_display)}" data-name="${esc(r.username)}">
        <span class="plate-tag">${esc(r.plate_display)}</span>
        <span class="ad-result"><span class="tier-pill tier-${esc(r.tier.toLowerCase())}">${esc(r.tier)}</span><b class="mono">${num(r.score)}</b></span>
        <bdi class="ad-name">${esc(r.username)}</bdi>
        <time>${fmtTime(r.created_at)}</time>
        <button type="button" class="ad-icon-btn" data-act="delete" aria-label="מחק גלגול ${esc(r.plate_display)}">${icon("trash")}</button>
      </div>`,
  });

  $("rollsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const { id, plate, name } = btn.closest(".ad-row").dataset;
    // Isolate the plate (U+2066…U+2069) so its digit groups keep their order in Hebrew text.
    if (!await ask({ title: `למחוק את הגלגול \u2066${plate}\u2069?`, text: `הניקוד יירד מהסך הכולל של ${name}.`, ok: "מחק גלגול" })) return;
    act(btn, () => api(`/rolls/${id}`, "DELETE"), "הגלגול נמחק", loadRolls);
  });

  $("rollUserFilter").addEventListener("input", debounce(() => loadRolls(true)));
  $("rollTierFilter").addEventListener("change", () => loadRolls(true));

  // ── Popups (site announcements) ──────────────────────────────────────────

  const announceText = $("announceText");

  function renderPreview() {
    const src = announceText.value.trim();
    $("announcePreview").innerHTML = src ? AnnounceMD.render(src) : '<p class="md-muted">מה שתכתבו יופיע כאן.</p>';
  }
  announceText.addEventListener("input", renderPreview);
  renderPreview();

  // Wrap the selected text in the chosen markup and keep it selected.
  $("announceFormat").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const { open, close } = btn.dataset;
    const { selectionStart: start, selectionEnd: end } = announceText;
    const picked = announceText.value.slice(start, end) || "טקסט";
    announceText.setRangeText(open + picked + close, start, end);
    announceText.focus();
    announceText.setSelectionRange(start + open.length, start + open.length + picked.length);
    renderPreview();
  });

  let activePopup = null;

  async function loadAnnouncements() {
    const list = $("announcementsList");
    try {
      const { announcements } = await api("/announcements");
      activePopup = announcements.find((a) => a.active) || null; // newest active is the one shown
      list.innerHTML = announcements.map((a) => `
        <div class="ad-row ad-popup" data-id="${a.id}">
          <div class="announce-body">${AnnounceMD.render(a.body)}</div>
          <p class="ad-facts">
            <span class="ad-tag ${a.active ? "ad-tag-ok" : ""}">${a.active ? "פעיל" : "הסתיים"}</span>
            <span>מ-${fmtTime(a.starts_at)}</span>
            <span>עד ${fmtTime(a.ends_at)}</span>
          </p>
          <button type="button" class="ad-icon-btn" data-act="delete" aria-label="מחק פופאפ ${a.id}">${icon("trash")}</button>
        </div>`).join("") || '<p class="ad-empty">עדיין לא פורסמו פופאפים.</p>';
    } catch {
      showError(list, loadAnnouncements);
    }
  }

  $("announceForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const body = announceText.value.trim();
    const hours = Number($("announceHours").value);
    act(e.submitter, async () => {
      await api("/announcements", "POST", { body, hours });
      announceText.value = "";
      renderPreview();
    }, "הפופאפ פורסם", loadAnnouncements);
  });

  $("announcementsList").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-act]");
    if (!btn) return;
    const { id } = btn.closest(".ad-row").dataset;
    if (!await ask({ title: "למחוק את הפופאפ?", text: "אם הוא פעיל, הוא יפסיק להופיע למבקרים.", ok: "מחק פופאפ" })) return;
    act(btn, () => api(`/announcements/${id}`, "DELETE"), "הפופאפ נמחק", loadAnnouncements);
  });

  // ── Overview ─────────────────────────────────────────────────────────────

  function statPanel(title, total, rows, extra = "") {
    return `
      <section class="ad-stat">
        <h3>${title} <b class="mono">${num(total)}</b></h3>
        <dl>${rows.map(([label, value]) => `<div><dt>${label}</dt><dd class="mono">${num(value)}</dd></div>`).join("")}</dl>
        ${extra}
      </section>`;
  }

  async function loadStats() {
    const el = $("overviewStats");
    try {
      const s = await api("/stats");
      const counts = Object.fromEntries(s.tierDist.map((t) => [t.tier, t.cnt]));
      const top = Math.max(1, ...s.tierDist.map((t) => t.cnt));
      const tiers = ["S", "A", "B", "C", "D", "F"].map((t) => {
        const n = counts[t] ?? 0;
        return `
          <li class="tier-${t.toLowerCase()}">
            <span class="tier-pill tier-${t.toLowerCase()}">${t}</span>
            <span class="ad-bar"><i style="width:${(n / top) * 100}%"></i></span>
            <b class="mono">${num(n)}</b>
            <span class="ad-pct">${s.totalRolls ? Math.round((n / s.totalRolls) * 100) : 0}%</span>
          </li>`;
      }).join("");
      el.innerHTML =
        statPanel("משתמשים", s.totalUsers, [
          ["פעילים היום", s.activeToday],
          ["חדשים היום", s.newToday],
          ["חדשים ב-7 ימים", s.newLast7],
          ["חדשים ב-30 ימים", s.newLast30],
        ]) +
        statPanel("גלגולים", s.totalRolls, [
          ["היום", s.rollsToday],
          ["ב-7 ימים", s.rollsLast7],
        ], `<h4>לפי דירוג</h4><ul class="ad-tiers">${tiers}</ul>`);
    } catch {
      showError(el, loadStats);
    }
  }

  async function loadOverview() {
    await Promise.all([loadStats(), loadMessages(), loadAnnouncements()]);
    const messages = unread === 0 ? "אין הודעות חדשות" : unread === 1 ? "הודעה אחת שלא נקראה" : `${unread} הודעות שלא נקראו`;
    $("overviewNow").innerHTML = `
      <a class="ad-row ad-now ${unread ? "is-hot" : ""}" href="#messages">${icon("messages")}<span>${messages}</span>${icon("chevron", "ad-go")}</a>
      <a class="ad-row ad-now" href="#popups">${icon("popups")}<span>${activePopup ? `פופאפ פעיל עד ${fmtTime(activePopup.ends_at)}` : "אין פופאפ פעיל"}</span>${icon("chevron", "ad-go")}</a>`;
  }

  // ── Logs ─────────────────────────────────────────────────────────────────

  async function loadLogs() {
    const viewer = $("logViewer");
    // Follow new lines only when already at the bottom, so reading isn't interrupted.
    const follow = viewer.scrollHeight - viewer.scrollTop - viewer.clientHeight < 40;
    try {
      const { logs } = await api(`/logs?limit=${$("logLimit").value}`);
      viewer.innerHTML = logs.map((entry) =>
        `<span class="log-${esc(entry.level)}">[${new Date(entry.ts).toLocaleTimeString("he-IL")}] ${esc(entry.msg)}</span>`
      ).join("\n") || "אין לוגים עדיין.";
      if (follow) viewer.scrollTop = viewer.scrollHeight;
    } catch {
      viewer.textContent = "טעינת הלוגים נכשלה. אפשר ללחוץ על רענן.";
    }
  }

  $("logLimit").addEventListener("change", loadLogs);
  $("refreshLogsBtn").addEventListener("click", loadLogs);
  setInterval(() => { if (view === "logs" && !document.hidden) loadLogs(); }, 10_000);

  // ── Views ────────────────────────────────────────────────────────────────

  const loaders = {
    overview: loadOverview,
    messages: loadMessages,
    users: loadUsers,
    rolls: loadRolls,
    popups: loadAnnouncements,
    logs: loadLogs,
  };
  let view;

  function showView() {
    const hash = location.hash.slice(1);
    const next = Object.hasOwn(loaders, hash) ? hash : "overview";
    if (next === view) return;
    view = next;
    for (const name of Object.keys(loaders)) $(`view-${name}`).classList.toggle("hidden", name !== view);
    for (const link of $("adminNav").children) {
      if (link.hash === `#${view}`) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    document.title = `Vehic-le · ניהול · ${$(`t-${view}`).textContent}`;
    scrollTo({ top: 0 });
    loaders[view]();
  }

  addEventListener("hashchange", showView);
  showView();
  if (view !== "overview" && view !== "messages") loadMessages(); // for the unread badge
})();
