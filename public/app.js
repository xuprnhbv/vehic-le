// Client is animation-only. The server rolls the plate, fetches the record, and
// scores it; we just fetch the finished payload from /api/roll and play it back.

const GAME_URL = window.location.origin + '/';
const TIER_EMOJI = { S: '🌟', A: '🟣', B: '🔵', C: '🟢', D: '⚪', F: '💀' };

const plateEl = document.getElementById("plate");
const plateFrame = plateEl.closest(".plate-frame");
const plateSr = document.getElementById("plateSr");
const rollBtn = document.getElementById("rollBtn");
const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");
const resultFields = document.getElementById("resultFields");
const resultActions = resultEl.querySelector(".result-actions");
const stageEl = document.querySelector(".stage");
const shareBtn = document.getElementById("shareBtn");

// Label the server gives the colour field (FIELDS in server/scoring.js).
const COLOR_LABEL = "צבע";

let currentRoll = null;
let rolling = false;

Reveal.renderPlate(plateEl, null);

function showShareButton(payload, rank) {
  currentRoll = { ...payload, rank: rank ?? null };
  shareBtn.classList.remove("hidden");
}

shareBtn.addEventListener("click", async () => {
  if (!currentRoll) return;
  const { tier, score, plate, rank } = currentRoll;
  const rankStr = rank != null ? `(#${rank} today)` : '(unranked)';
  const details = Reveal.shareDetailLines(currentRoll);
  const perks = Reveal.sharePerkLines(currentRoll);
  const perksBlock = perks ? `${perks}\n\n` : '';
  const text = `Vehic-le 🚕 ${plate.display} 🚕\n\n${TIER_EMOJI[tier] ?? '⭐'} Tier ${tier} - ${score} points ${rankStr}\n\n${details}\n\n${perksBlock}${GAME_URL}`;
  if (navigator.share) {
    try { await navigator.share({ text }); } catch { /* user dismissed */ }
  } else {
    await navigator.clipboard.writeText(text);
    const orig = shareBtn.textContent;
    shareBtn.textContent = "הועתק!";
    setTimeout(() => { shareBtn.textContent = orig; }, 1500);
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function roll() {
  const res = await fetch("/api/roll");
  if (res.status === 429) throw Object.assign(new Error("daily_limit"), { dailyLimit: true });
  if (res.status === 503) throw Object.assign(new Error("dataset_unavailable"), { datasetUnavailable: true });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json(); // { plate, fields, platePerks, score, tier }
}

function makeSlotWindow() {
  const win = document.createElement("span");
  win.className = "slot-window";
  const reel = document.createElement("span");
  reel.className = "slot-reel slot-spinning";
  for (let cycle = 0; cycle < 2; cycle++) {
    for (let d = 0; d <= 9; d++) {
      const item = document.createElement("span");
      item.className = "slot-reel-digit";
      item.textContent = d;
      reel.appendChild(item);
    }
  }
  win.appendChild(reel);
  return { win, reel };
}

// Stop one reel on its digit: brake lights, sparks, and a small overshoot as it seats.
function lockSlot({ win, reel, final }, strength) {
  const stop = 10 + Number(final);
  reel.classList.remove("slot-spinning");
  reel.animate(
    [
      { transform: "translateY(0)", filter: "blur(2px)", easing: "cubic-bezier(0.2, 0.7, 0.3, 1)" },
      { transform: `translateY(-${stop + 0.16}em)`, filter: "blur(0)", offset: 0.7 },
      { transform: `translateY(-${stop}em)` },
    ],
    { duration: 420, fill: "forwards" }
  );
  win.classList.add("slot-locked");
  setTimeout(() => {
    Scene.brake(strength);
    Scene.sparks(win, { count: Math.round(8 + 10 * strength), power: 0.6 + strength * 0.5 });
  }, 260);
}

function buildSlotPlate(format) {
  plateEl.textContent = "";
  const slots = [];
  for (const c of format) {
    if (c === "-") {
      const sep = document.createElement("span");
      sep.className = "plate-sep";
      sep.textContent = "-";
      plateEl.appendChild(sep);
    } else {
      const { win, reel } = makeSlotWindow();
      plateEl.appendChild(win);
      slots.push({ win, reel, final: c });
    }
  }
  return slots;
}

// Pause before each digit lands. It starts brisk and stretches towards the end, so the
// suspense builds where the plate is nearly complete.
const LOCK_GAPS = [600, 620, 660, 720, 820, 980, 1200, 1500];
const TOP_SPEED = 42;

async function revealPlate(plate) {
  if (Scene.reduced) {
    Reveal.renderPlate(plateEl, plate.display);
    Scene.brake(1, 600);
    await sleep(400);
    return;
  }
  const slots = buildSlotPlate(plate.display);
  const gaps = LOCK_GAPS.slice(-slots.length);
  for (let i = 0; i < slots.length; i++) {
    await sleep(gaps[i]);
    const progress = (i + 1) / slots.length;
    lockSlot(slots[i], progress);
    Scene.drive(TOP_SPEED * (1 - progress * 0.72));
  }
  // Full stop, then the speed camera gets its shot of the whole plate.
  await sleep(380);
  Scene.drive(0);
  Scene.brake(2.2, 900);
  await sleep(220);
  Reveal.renderPlate(plateEl, plate.display);
  Scene.flash();
  plateFrame.classList.add("plate-lockedin");
  await sleep(900);
  plateFrame.classList.remove("plate-lockedin");
  Scene.drive(Scene.IDLE);
}

// The car picks up its real registry colour when the colour row is revealed.
const onField = (field) => {
  if (field.label === COLOR_LABEL) Scene.paint(field.value);
};

// Thin wrappers over the shared scoring-reveal helpers (see reveal.js), bound to
// this page's result containers.
const revealScoring = (payload) =>
  Reveal.revealScoring(payload, { resultEl, resultFields, onField });
function showResultInstant(payload) {
  Reveal.showResultInstant(payload, { plateEl, resultEl, resultFields });
  payload.fields.forEach(onField);
}

// The button lives on the road until there's a result, then docks in the result panel, so
// the car and its score fit on one screen and "again" sits next to "share".
function dockRollButton(inResult) {
  const focused = document.activeElement === rollBtn;
  if (inResult) resultActions.prepend(rollBtn);
  else statusEl.before(rollBtn);
  stageEl.classList.toggle("is-docked", inResult);
  if (focused) rollBtn.focus({ preventScroll: true });
}

async function loadTodayRoll() {
  try {
    const res = await fetch("/api/me/today");
    if (!res.ok) return;
    const { payload, rank } = await res.json();
    if (!payload) return;
    showResultInstant(payload);
    showShareButton(payload, rank);
    statusEl.textContent = "כבר גלגלת היום! חזור מחר.";
    rollBtn.disabled = true;
  } catch {
    // not critical — silent
  }
}

window.addEventListener("auth:loggedIn", loadTodayRoll);

window.addEventListener("auth:loggedOut", () => {
  dockRollButton(false);
  Reveal.renderPlate(plateEl, null);
  Scene.reset();
  resultEl.classList.add("hidden");
  resultFields.innerHTML = "";
  const rating = document.getElementById("rating");
  if (rating) rating.remove();
  resultEl.querySelector(".streak")?.remove();
  statusEl.textContent = "";
  rollBtn.disabled = false;
  shareBtn.classList.add("hidden");
  currentRoll = null;
});

rollBtn.addEventListener("click", async () => {
  rollBtn.disabled = true;
  rolling = true;
  plateSr.textContent = "";
  shareBtn.classList.add("hidden");
  dockRollButton(false);
  Scene.reset();
  Scene.drive(TOP_SPEED);
  stageEl.scrollIntoView({ block: "nearest" });
  // Show spinning slots immediately (8-digit placeholder: XXX-XX-XXX, more common than 7-digit)
  buildSlotPlate("000-00-000");
  statusEl.textContent = "מגלגל…";
  resultEl.classList.add("hidden");
  let hitDailyLimit = false;

  try {
    const payload = await roll();
    statusEl.textContent = "";
    await revealPlate(payload.plate);
    plateSr.textContent = payload.plate.display;
    dockRollButton(true);
    await revealScoring(payload);
    showShareButton(payload, payload.rank);
  } catch (err) {
    console.error(err);
    dockRollButton(false);
    Reveal.renderPlate(plateEl, null);
    Scene.drive(Scene.IDLE);
    if (err.dailyLimit) {
      hitDailyLimit = true;
      statusEl.textContent = "כבר גלגלת היום! חזור מחר.";
      loadTodayRoll();
    } else if (err.datasetUnavailable) {
      statusEl.textContent =
        "מאגר הרכבים הממשלתי לא זמין כרגע, נסה שוב מאוחר יותר. כל המשתמשים קיבלו 🛡️ מגן רצף במתנה (עד 10 במלאי), כך שהרצף שלך בטוח.";
    } else {
      statusEl.textContent = "תקלה ברשת, נסה שוב";
    }
  } finally {
    rolling = false;
    if (!hitDailyLimit) rollBtn.disabled = false;
  }
});

// Hovering or focusing the button blips the throttle: the road picks up before you commit.
const throttle = (on) => () => {
  if (!rolling && !rollBtn.disabled) Scene.drive(on ? 11 : Scene.IDLE);
};
rollBtn.addEventListener("pointerenter", throttle(true));
rollBtn.addEventListener("pointerleave", throttle(false));
rollBtn.addEventListener("focus", throttle(true));
rollBtn.addEventListener("blur", throttle(false));
