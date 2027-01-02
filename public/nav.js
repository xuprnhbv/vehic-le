// Shared nav auth for non-index pages: confirms the login that shell.js drew from memory.
(function () {
  const authChannel = new BroadcastChannel("vehic-le-auth");

  function setUser(user) {
    Shell.show(user);
    window.dispatchEvent(new CustomEvent(user ? "auth:loggedIn" : "auth:loggedOut"));
  }

  Shell.onAccountClick({
    login: () => { location.href = "/?login=1"; },
    async logout() {
      await fetch("/api/auth/logout", { method: "POST" });
      Shell.show(null);
      authChannel.postMessage({ type: "logout" });
      location.reload();
    },
  });

  authChannel.onmessage = ({ data }) => {
    if (data.type === "login") setUser(data.user);
    else if (data.type === "logout") setUser(null);
  };

  fetch("/api/auth/me")
    .then((r) => r.json())
    .then(({ user }) => setUser(user))
    .catch(() => { if (!Shell.user) setUser(null); }); // offline: keep what's on screen
})();
