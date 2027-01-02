// Shared scoring-reveal helpers used by both the roll page (app.js) and the
// rate page (rate.js), so the count-up animation and result rendering can't drift.
// Each function takes its container elements as arguments instead of closing over
// page-specific globals.

window.Reveal = (function () {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Local tier thresholds — used ONLY to animate the gauge as the running total climbs
  // during the count-up. The server still sends the authoritative final tier.
  const TIERS = [["F", 0], ["D", 17], ["C", 25], ["B", 32], ["A", 40], ["S", 58]];
  const tierFor = (score) => TIERS.findLast(([, min]) => score >= min)?.[0] ?? "F";

  function pulseClassFor(points) {
    if (points >= 20) return "pulse-high";
    if (points >= 10) return "pulse-mid";
    if (points >= 3) return "pulse-low";
    return "pulse-min";
  }

  // Fanciness tier for the streak flourish — the longer the streak, the showier.
  function streakTier(streak) {
    if (streak >= 100) return 5;
    if (streak >= 30) return 4;
    if (streak >= 7) return 3;
    if (streak >= 2) return 2;
    return 1;
  }

  // One flame per tier, so the row visibly grows with the streak.
  const FLAME = `<svg class="flame" viewBox="0 0 24 30" aria-hidden="true"><path class="flame-outer" d="M12.8 1c.9 5-5.9 8.1-8.3 13.3C1.2 21.5 5 29 12 29s11-6 9.7-12.4c-.6-3-2.200-5.200-3.700-7-.2 2.200-1 3.700-2.400 4.600C16.300 9.3 16 4.4 12.800 1Z"/><path class="flame-inner" d="M12.6 14c.2 2.800-4.100 4.600-4.100 8.900 0 2.700 1.600 4.600 3.700 4.600s4-1.800 3.900-4.600c0-3.400-2.300-5.400-3.500-8.900Z"/></svg>`;
  const streakFlames = (tier) => FLAME.repeat(tier);

  // Streak-saver lines for the banner: savers spent on missed days since the last
  // roll, and one earned by this roll (every 10 days) or missed because the stock is full.
  // Empty when none of these happened.
  function saverNotes(payload) {
    const lines = [];
    const used = payload.saversUsed ?? 0;
    if (used === 1) lines.push("🛡️ מגן רצף הציל את הרצף שלך!");
    else if (used > 1) lines.push(`🛡️ ${used} מגיני רצף הצילו את הרצף שלך!`);
    if (payload.saverEarned) lines.push("🛡️ +1 מגן רצף על 10 ימים ברצף!");
    // Rolls saved before the cap existed carry no max.
    const max = payload.streakSaversMax;
    const left = `${payload.streakSavers ?? 0}${max ? `/${max}` : ""}`;
    if (payload.saversFull) lines.push(`🛡️ מלאי מגיני הרצף מלא (${left})`);
    if (!lines.length) return "";
    return lines.map((t) => `<span class="streak-saver">${t}</span>`).join("") +
      (payload.saversFull ? "" : `<span class="streak-note">מגיני רצף במלאי: ${left}</span>`);
  }

  // Build (and optionally animate) the streak banner shown under the rating. The
  // bonus counts toward the overall/total score — never the plate score or tier.
  // Returns the node, or null when there's no streak to show.
  async function renderStreak(payload, resultEl, animate) {
    const streak = payload?.streak;
    if (!streak) return null;
    const bonus = payload.streakBonus ?? 0;
    const tier = streakTier(streak);

    // Remove any prior banner (e.g. re-render on reload).
    resultEl.querySelector(".streak")?.remove();

    const el = document.createElement("div");
    el.className = `streak streak-tier-${tier}`;
    el.innerHTML = `
      <span class="streak-flames">${streakFlames(tier)}</span>
      <span class="streak-body">
        <span class="streak-count">רצף של ${streak} ${streak === 1 ? "יום" : "ימים"}!</span>
        <span class="streak-bonus">+0</span>
        <span class="streak-note">לניקוד הכולל</span>
        ${saverNotes(payload)}
      </span>`;
    // Place right after the rating block.
    const rating = resultEl.querySelector("#rating");
    if (rating && rating.nextSibling) resultEl.insertBefore(el, rating.nextSibling);
    else resultEl.appendChild(el);

    const bonusEl = el.querySelector(".streak-bonus");
    if (animate) {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      el.classList.add("streak-in");
      keepInView(el);
      await countUp(bonusEl, 0, bonus, 600, (v) => `+${v}`);
      el.classList.add("streak-pop");
      if (tier >= 2) {
        window.Scene?.sparks(el.querySelector(".streak-flames"), {
          color: tier >= 4 ? "#f87171" : "#fb923c", count: 8 * tier, power: 0.5 + tier * 0.12,
        });
      }
    } else {
      el.classList.add("streak-in");
      bonusEl.textContent = `+${bonus}`;
    }
    return el;
  }

  // Colored circle for a per-field score, matching the on-screen pulse colors
  // (min→grey, low→blue, mid→purple, high→gold) so a shared score carries the
  // same at-a-glance rarity cues as the page.
  function pointEmoji(points) {
    if (points >= 20) return "🟡";
    if (points >= 10) return "🟣";
    if (points >= 3) return "🔵";
    return "⚪";
  }

  // One colored line per scored detail (יצרן, דגם, שנת ייצור…) for share text.
  // The circle's color signals how rare/valuable that detail is — no need to
  // spell out the points.
  function shareDetailLines(payload) {
    return payload.fields
      .map((f) => `${pointEmoji(f.points ?? 0)} ${f.label}: ${f.value}`)
      .join("\n");
  }

  // The top 3 plate-number perks (by points) as Hebrew lines for share text. Perk
  // names are already Hebrew, so they slot straight into the rest of the message.
  // Returns "" when the plate earned no perks.
  function sharePerkLines(payload) {
    return (payload.platePerks ?? [])
      .slice()
      .sort((a, b) => (b.pts ?? 0) - (a.pts ?? 0))
      .slice(0, 3)
      .map((p) => `🏅 ${p.name}`)
      .join("\n");
  }

  // Calls onValue(v, progress) every frame; lands exactly on `to`. Instant when reduced
  // motion is on.
  function tween(from, to, duration, onValue) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) duration = 0;
    return new Promise((resolve) => {
      const start = performance.now();
      function frame(now) {
        const t = duration ? Math.min(1, Math.max(0, (now - start) / duration)) : 1;
        onValue(from + (to - from) * (1 - (1 - t) ** 3), t);
        if (t < 1) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  }

  const countUp = (el, from, to, duration, format) =>
    tween(from, to, duration, (v) => { el.textContent = format(Math.round(v)); });

  // ── Plate digits ─────────────────────────────────────────────────────────────
  // Fixed-width cells, identical to the slot windows, so swapping reels for final digits
  // never shifts the plate. Pass null for the blank, not-yet-rolled plate.
  function renderPlate(plateEl, display) {
    plateEl.textContent = "";
    for (const c of display ?? "???-??-???") {
      const cell = document.createElement("span");
      cell.className = c === "-" ? "plate-sep" : c === "?" ? "plate-digit is-blank" : "plate-digit";
      cell.textContent = c === "?" ? "" : c;
      plateEl.appendChild(cell);
    }
  }

  // ── Rev gauge ────────────────────────────────────────────────────────────────
  // Each tier is a zone on the dial, sized by its real score range. Scores past the top
  // of the scale peg the needle at the redline.
  const DIAL = { max: 76, start: 150, sweep: 240 };
  const dialAngle = (score) => DIAL.start + DIAL.sweep * Math.min(score / DIAL.max, 1);

  function polar(r, deg) {
    const a = (deg * Math.PI) / 180;
    return `${(120 + r * Math.cos(a)).toFixed(2)} ${(116 + r * Math.sin(a)).toFixed(2)}`;
  }

  function gaugeSvg() {
    const zones = TIERS.map(([tier, min], i) => {
      const a = dialAngle(min) + 1.4;
      const b = dialAngle(TIERS[i + 1]?.[1] ?? DIAL.max) - 1.4;
      const label = polar(106, (a + b) / 2).split(" ");
      return `
        <path class="zone tier-${tier.toLowerCase()}" d="M${polar(86, a)}A86 86 0 0 1 ${polar(86, b)}"/>
        <text class="zone-label tier-${tier.toLowerCase()}" x="${label[0]}" y="${label[1]}">${tier}</text>`;
    }).join("");
    let ticks = "";
    for (let i = 0; i <= 24; i++) {
      const a = DIAL.start + (DIAL.sweep / 24) * i;
      ticks += `M${polar(74, a)}L${polar(i % 4 ? 70 : 64, a)}`;
    }
    return `
      <svg class="gauge" viewBox="0 0 240 200" aria-hidden="true">
        ${zones}
        <path class="gauge-ticks" d="${ticks}"/>
        <g class="gauge-shake"><path class="gauge-needle" d="M108 112.5 198 115.3v1.400L108 119.5Z"/></g>
        <circle class="gauge-hub" cx="120" cy="116" r="9"/>
      </svg>`;
  }

  function ensureRatingNode(resultEl) {
    let rating = document.getElementById("rating");
    if (!rating) {
      rating = document.createElement("div");
      rating.id = "rating";
      rating.innerHTML = `
        <div class="rating-label">דירוג נדירות</div>
        <div class="gauge-wrap">${gaugeSvg()}<div class="rating-score"></div></div>
        <div class="rating-tier tier-pill"></div>
      `;
      resultEl.insertBefore(rating, resultEl.firstChild);
    }
    return rating;
  }

  function setNeedle(rating, score) {
    rating.querySelector(".gauge-needle")
      .setAttribute("transform", `rotate(${dialAngle(Math.max(0, score))} 120 116)`);
  }

  // Colours the whole rating block and lights every zone up to `tier`.
  function setTier(rating, tier) {
    rating.className = `rating tier-${tier.toLowerCase()}`;
    const reached = TIERS.findIndex(([t]) => t === tier);
    rating.querySelectorAll(".zone").forEach((z, i) => z.classList.toggle("is-lit", i <= reached));
    const pill = rating.querySelector(".rating-tier");
    pill.className = `rating-tier tier-pill tier-${tier.toLowerCase()}`;
    pill.textContent = tier;
  }

  // Needle kicks past the mark and settles back; the number climbs without overshoot.
  function revTo(rating, from, to, duration) {
    const scoreEl = rating.querySelector(".rating-score");
    return tween(from, to, duration, (v, t) => {
      const kick = Math.sin(t * Math.PI) * Math.min(5, (to - from) * 0.35);
      setNeedle(rating, v + kick);
      scoreEl.textContent = Math.round(v);
    });
  }

  // One label/value row. `hidden` rows wait for the reveal to un-hide them.
  function addRow(resultFields, label, hidden) {
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    for (const el of [dt, dd]) el.classList.add(hidden ? "field-hidden" : "field-revealed");
    resultFields.append(dt, dd);
    return { dt, dd };
  }

  function addFieldRow(resultFields, field, hidden) {
    const row = addRow(resultFields, field.label, hidden);
    const value = document.createElement("span");
    value.className = "field-value";
    value.textContent = field.value;
    const points = field.points ?? 0;
    const pointsEl = document.createElement("span");
    pointsEl.className = hidden ? "field-points" : `field-points ${pulseClassFor(points)}`;
    pointsEl.textContent = hidden ? "+0" : `+${points}`;
    row.dd.append(value, pointsEl);
    return { ...row, field, points, pointsEl };
  }

  function addPerkRow(resultFields, perks, hidden) {
    const row = addRow(resultFields, "בונוס לוחית", hidden);
    row.dd.classList.add("perk-dd");
    const wrap = document.createElement("span");
    wrap.className = "field-value perk-chips";
    const chips = perks.map((p) => Perks.createChip(p.name, p.pts, { pop: !hidden }));
    wrap.append(...chips);
    row.dd.append(wrap);
    return { ...row, chips };
  }

  const show = ({ dt, dd }) => {
    dt.classList.add("field-revealed");
    dd.classList.add("field-revealed");
  };

  const keepInView = (el) => el.scrollIntoView({
    block: "nearest",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });

  const flightColor = (points) =>
    points >= 20 ? "#fde047" : points >= 10 ? "#c084fc" : points >= 3 ? "#60a5fa" : "#94a3b8";

  // `onField(field)` fires as each row lands, so the page can react to it (the car takes
  // on its real colour when the colour row appears).
  async function revealScoring(payload, { resultEl, resultFields, onField }) {
    resultFields.innerHTML = "";
    resultEl.querySelector(".streak")?.remove();
    const rows = payload.fields.map((f) => addFieldRow(resultFields, f, true));
    const perks = payload.platePerks ?? [];
    const perkRow = perks.length ? addPerkRow(resultFields, perks, true) : null;

    // A phone can't fit the car and the colour row at once, so paint the car first, while
    // it's still on screen.
    const colour = payload.fields.find((f) => f.label === "צבע");
    if (colour && matchMedia("(max-width: 760px), (max-height: 600px)").matches) {
      onField?.(colour);
      if (document.querySelector(".is-painted")) await sleep(1000);
    }

    const rating = ensureRatingNode(resultEl);
    const gauge = rating.querySelector(".gauge-wrap");
    setTier(rating, "F");
    setNeedle(rating, 0);
    rating.querySelector(".rating-score").textContent = "0";
    resultEl.classList.remove("hidden");
    // Scroll only as far as each piece needs, so the car stays on screen long enough to
    // be seen taking on its colour.
    keepInView(rating);

    // Ignition: the needle sweeps the whole dial and drops back, like a real cluster.
    await tween(0, DIAL.max, 380, (v) => setNeedle(rating, v));
    await tween(DIAL.max, 0, 320, (v) => setNeedle(rating, v));

    let score = 0;
    let tier = "F";
    async function add(points, duration) {
      const from = score;
      score += points;
      await revTo(rating, from, score, duration);
      const next = tierFor(score);
      if (next === tier) return;
      tier = next;
      setTier(rating, tier);
      void rating.offsetWidth; // restart the flip when tiers change back to back
      rating.classList.add("tier-up");
      window.Scene?.sparks(rating.querySelector(".rating-tier"), {
        color: Scene.TIER_COLORS[tier], count: 16, power: 0.8,
      });
    }

    for (const row of rows) {
      show(row);
      keepInView(row.dd);
      onField?.(row.field);
      await countUp(row.pointsEl, 0, row.points, 140, (v) => `+${v}`);
      row.pointsEl.classList.add(pulseClassFor(row.points));
      if (row.points >= 3) {
        await window.Scene?.fly(row.pointsEl, gauge, {
          color: flightColor(row.points), count: row.points >= 10 ? 4 : 2,
        });
      }
      await add(row.points, 220);
      await sleep(40);
    }

    if (perkRow) {
      show(perkRow);
      keepInView(perkRow.dd);
      await sleep(120);
      // Every perk pops, then pays into the gauge on its own. The beat shortens as perks
      // pile up, so a plate with sixteen of them takes no longer than one with five.
      const beat = Math.min(560, 2800 / perks.length);
      for (let i = 0; i < perks.length; i++) {
        const chip = perkRow.chips[i];
        chip.classList.add("perk-chip-pop");
        window.Scene?.fly(chip, gauge, { color: "#fde047", count: 3 });
        await sleep(beat * 0.55);
        await add(perks[i].pts, beat * 0.45);
      }
    }

    keepInView(rating);
    // The server's score and tier are the authoritative ones; the climb above is theatre.
    setTier(rating, payload.tier);
    setNeedle(rating, payload.score);
    rating.querySelector(".rating-score").textContent = payload.score;
    rating.classList.add("is-final");
    window.Scene?.celebrate(payload.tier, gauge);

    // Streak flourish plays after the plate score is fully revealed.
    await sleep(450);
    await renderStreak(payload, resultEl, true);
  }

  // Show a scored result immediately, with no animation.
  function showResultInstant(payload, { plateEl, resultEl, resultFields }) {
    renderPlate(plateEl, payload.plate.display);

    resultFields.innerHTML = "";
    for (const field of payload.fields) addFieldRow(resultFields, field, false);
    if (payload.platePerks?.length) addPerkRow(resultFields, payload.platePerks, false);

    const rating = ensureRatingNode(resultEl);
    setTier(rating, payload.tier);
    setNeedle(rating, payload.score);
    rating.querySelector(".rating-score").textContent = payload.score;

    renderStreak(payload, resultEl, false);

    resultEl.classList.remove("hidden");
  }

  return { shareDetailLines, sharePerkLines, countUp, renderPlate, revealScoring, showResultInstant };
})();
