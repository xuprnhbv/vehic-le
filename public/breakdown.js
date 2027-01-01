// Shared roll-breakdown renderer used by the leaderboard, history and profile pages. Builds the
// field-by-field <dl> (label → value + point badge) plus the plate-perk chip row. Perk
// chips come from the shared Perks factory (perks.js must load first).
(function () {
  function pulseClassFor(points) {
    if (points >= 20) return "pulse-high";
    if (points >= 10) return "pulse-mid";
    if (points >= 3)  return "pulse-low";
    return "pulse-min";
  }

  function addRow(dl, label, value, points) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    if (!(value instanceof Node)) {
      const span = document.createElement("span");
      span.className = "field-value";
      span.textContent = value;
      value = span;
    }
    dd.append(value);
    if (points) {
      const pts = document.createElement("span");
      pts.className = `field-points ${pulseClassFor(points)}`;
      pts.textContent = `+${points}`;
      dd.append(pts);
    }
    dl.append(dt, dd);
  }

  // `streak: true` adds the streak bonus and earned-saver rows (the player's own history).
  function buildBreakdownDl(payload, { streak = false } = {}) {
    const dl = document.createElement("dl");
    dl.className = "roll-breakdown";
    for (const f of payload.fields) addRow(dl, f.label, f.value, f.points);
    if (payload.platePerks?.length) {
      const chips = document.createElement("span");
      chips.className = "field-value perk-chips";
      chips.append(...payload.platePerks.map((p) => Perks.createChip(p.name, p.pts, { pop: true })));
      addRow(dl, "בונוס לוחית", chips, payload.platePerks.reduce((sum, p) => sum + p.pts, 0));
    }
    if (streak && payload.streak > 1 && payload.streakBonus > 0) {
      addRow(dl, "רצף ימים", `🔥 ${payload.streak} ימים`, payload.streakBonus);
    }
    if (streak && payload.saverEarned) {
      addRow(dl, "מגן רצף", `🛡️ +1 על ${payload.streak} ימים ברצף`);
    }
    return dl;
  }

  const EXPAND_CELL =
    `<td class="expand-toggle"><button type="button" class="expand-btn" aria-expanded="false" aria-label="פירוט הניקוד"></button></td>`;

  // Adds a collapsed detail row under `tr`. The whole row toggles it; the chevron button
  // (EXPAND_CELL) is the keyboard path, and its click simply bubbles up to the row.
  function attachDetail(tr, ...content) {
    const detail = document.createElement("tr");
    detail.className = "roll-detail hidden";
    const td = document.createElement("td");
    td.colSpan = tr.cells.length;
    td.append(...content);
    detail.append(td);
    tr.after(detail);
    tr.addEventListener("click", (e) => {
      if (e.target.closest("a")) return; // let links navigate
      const open = !detail.classList.toggle("hidden");
      tr.querySelector(".expand-btn").setAttribute("aria-expanded", open);
    });
  }

  window.Breakdown = { buildBreakdownDl, attachDetail, EXPAND_CELL };
})();
