// Runs right after the top bar, on every page. Draws the menu and account area from the
// last known login, so they don't pop in after a network request. nav.js / auth.js then
// confirm with the server and call Shell.show again. Display only: access is always
// checked server-side. Also warms the browser cache with the menu's other pages.
(function () {
  const KEY = "nav-user";
  const authArea = document.getElementById("authArea");
  let shown; // JSON of the user on screen; undefined until something is drawn

  let known; // { id, username, isAdmin }, null (logged out) or undefined (never checked)
  try { known = JSON.parse(localStorage.getItem(KEY) ?? undefined); } catch { /* none saved */ }

  function show(user) {
    known = user ? { id: user.id, username: user.username, isAdmin: user.isAdmin } : null;
    const json = JSON.stringify(known);
    if (json === shown) return;
    shown = json;
    try { localStorage.setItem(KEY, json); } catch { /* storage unavailable */ }

    document.getElementById("historyLink")?.classList.toggle("hidden", !known);
    document.getElementById("adminLink")?.classList.toggle("hidden", !known?.isAdmin);
    if (!known) {
      authArea.innerHTML = `<button type="button" class="login-trigger">התחבר / הרשם</button>`;
      return;
    }
    authArea.innerHTML = `
      <span class="user-name"><span class="nav-wide">שלום, </span><a class="username-link" dir="auto" href="/profile.html?user=${encodeURIComponent(known.username)}" title="הפרופיל שלי"></a></span>
      <button type="button" class="logout-btn">התנתק</button>`;
    authArea.querySelector(".username-link").textContent = known.username;
  }

  // Login/logout buttons are redrawn by show(), so pages listen here instead of on them.
  function onAccountClick({ login, logout }) {
    authArea.addEventListener("click", (e) => {
      if (e.target.closest(".login-trigger")) login();
      else if (e.target.closest(".logout-btn")) logout();
    });
  }

  if (known !== undefined) show(known);

  function warmPages() {
    if (navigator.connection?.saveData) return;
    for (const link of document.querySelectorAll(".nav-links a:not(.hidden):not(.nav-active)")) {
      fetch(link.href, { priority: "low" }).catch(() => {});
    }
  }
  addEventListener("load", () => setTimeout(warmPages, 300));

  window.Shell = { get user() { return known; }, show, onAccountClick };
})();
