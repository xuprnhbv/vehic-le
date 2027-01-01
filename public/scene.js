// The night-road scene behind the plate on the roll and rate pages: a canvas road, the
// "mystery car" the plate is bolted to, and a viewport-wide particle layer. Purely
// decorative: it knows nothing about scoring and only reacts to what the page tells it.
//
// Every method is safe to call under prefers-reduced-motion. The road then stays a still
// picture, and particles, shakes and flashes are skipped; paint and brake lights still show.

window.Scene = (function () {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const TIER_COLORS = {
    F: "#f87171", D: "#94a3b8", C: "#4ade80", B: "#60a5fa", A: "#c084fc", S: "#fde047",
  };

  const stage = document.querySelector(".stage");
  const rig = document.querySelector(".rig");

  // ── The car ───────────────────────────────────────────────────────────────────
  // Three stacked SVGs sharing one viewBox: the unlit silhouette, the paint (wiped in by
  // a clip-path once the colour is revealed), and the details that sit on top of both.
  const BODY =
    "M84 344C66 344 57 331 57 306V238C57 200 76 176 122 166L168 158C190 92 214 52 250 43" +
    "C300 33 420 33 470 43C506 52 530 92 552 158L598 166C644 176 663 200 663 238V306" +
    "C663 331 654 344 636 344Z";

  const svg = (cls, inner) =>
    `<svg class="${cls}" viewBox="0 0 720 390" focusable="false">${inner}</svg>`;
  const mirrored = (s) => `${s}<g transform="translate(720 0) scale(-1 1)">${s}</g>`;

  function carMarkup() {
    const base = svg("car-base", `
      <defs>
        <radialGradient id="carShadow"><stop offset=".55" stop-color="#020617"/><stop offset="1" stop-color="#020617" stop-opacity="0"/></radialGradient>
        <linearGradient id="carDark" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#33425a"/><stop offset=".5" stop-color="#1e293b"/><stop offset="1" stop-color="#151f33"/></linearGradient>
      </defs>
      <ellipse cx="360" cy="366" rx="345" ry="22" fill="url(#carShadow)"/>
      ${mirrored('<rect x="88" y="300" width="86" height="74" rx="14" fill="#060b16"/><path d="M98 366h66M98 356h66" stroke="#1e293b" stroke-width="3"/>')}
      <path d="${BODY}" fill="url(#carDark)"/>`);

    const paint = svg("car-paint", `
      <defs><linearGradient id="carMulti"><stop stop-color="#60a5fa"/><stop offset=".25" stop-color="#4ade80"/><stop offset=".5" stop-color="#fde047"/><stop offset=".75" stop-color="#fb923c"/><stop offset="1" stop-color="#c084fc"/></linearGradient></defs>
      <path d="${BODY}"/>`);

    const details = svg("car-details", `
      <defs>
        <linearGradient id="carShade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff" stop-opacity=".2"/><stop offset=".42" stop-color="#fff" stop-opacity=".05"/><stop offset=".6" stop-color="#020617" stop-opacity=".12"/><stop offset="1" stop-color="#020617" stop-opacity=".62"/></linearGradient>
        <linearGradient id="carGlass" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#1b2943"/><stop offset="1" stop-color="#090f1d"/></linearGradient>
        <linearGradient id="carLamp" x1="0" y1="0" x2="1" y2="0"><stop stop-color="#7f1d1d"/><stop offset="1" stop-color="#b91c1c"/></linearGradient>
        <radialGradient id="carGlow"><stop stop-color="#f87171" stop-opacity=".85"/><stop offset=".35" stop-color="#ef4444" stop-opacity=".35"/><stop offset="1" stop-color="#ef4444" stop-opacity="0"/></radialGradient>
        <clipPath id="carGlassClip"><path d="M206 156C222 104 238 75 263 68C312 60 408 60 457 68C482 75 498 104 514 156Z"/></clipPath>
      </defs>
      <path d="${BODY}" fill="url(#carShade)"/>
      <path d="M206 156C222 104 238 75 263 68C312 60 408 60 457 68C482 75 498 104 514 156Z" fill="url(#carGlass)"/>
      <g clip-path="url(#carGlassClip)">
        <path d="M262 156v-24c0-13 8-20 22-20h22c14 0 22 7 22 20v24zM392 156v-24c0-13 8-20 22-20h22c14 0 22 7 22 20v24z" fill="#050a14"/>
        <path d="M300 50h58l-64 116h-58zM374 50h18l-64 116h-18z" fill="#94a3b8" opacity=".1"/>
        <path d="M352 158 452 132" stroke="#334155" stroke-width="4" stroke-linecap="round"/>
      </g>
      <rect x="322" y="50" width="76" height="6" rx="3" class="car-lamp"/>
      <path d="M150 176H570" stroke="#020617" stroke-opacity=".45" stroke-width="2.5"/>
      <path d="M150 179H570" stroke="#fff" stroke-opacity=".14" stroke-width="1.5"/>
      <rect x="156" y="196" width="408" height="88" rx="12" fill="#020617" fill-opacity=".5"/>
      <path d="M57 296H663V306C663 331 654 344 636 344H84C66 344 57 331 57 306Z" fill="#020617" fill-opacity=".5"/>
      <path d="M60 297H660" stroke="#fff" stroke-opacity=".12" stroke-width="2"/>
      ${mirrored(`
        <path d="M62 224C67 202 80 191 104 187L140 183C147 182 151 187 149 194L139 238C137 246 132 250 124 250H62C59 250 58 248 58 245Z" fill="url(#carLamp)"/>
        <path d="M62 224C67 202 80 191 104 187L140 183C147 182 151 187 149 194L139 238C137 246 132 250 124 250H62C59 250 58 248 58 245Z" class="car-lamp"/>
        <path d="M76 229C81 212 92 204 110 201L136 198" fill="none" stroke="#fecaca" stroke-width="4" stroke-linecap="round" opacity=".55"/>
        <rect x="78" y="312" width="66" height="11" rx="5" fill="#7f1d1d"/>
        <rect x="186" y="333" width="62" height="15" rx="7.5" fill="#050a14" stroke="#64748b" stroke-width="2"/>
        <ellipse cx="100" cy="222" rx="150" ry="110" fill="url(#carGlow)" class="car-glow"/>
        <ellipse cx="104" cy="368" rx="120" ry="20" fill="url(#carGlow)" class="car-glow"/>`)}`);

    return base + paint + details;
  }

  const carEl = rig?.querySelector(".rig-car");
  if (carEl) carEl.innerHTML = carMarkup();

  // Registry colour name → paint. First substring match wins, so keep specific names
  // above the ones they contain (same rule as COLOR_POINTS on the server).
  const PAINTS = [
    ["רב גווני", "url(#carMulti)"],
    ["שנהב", "#f3efe2"], ["שן פיל", "#efe6cf"], ["לבן", "#eef2f6"],
    ["כסף", "#b6bfca"], ["כסוף", "#a9b3c0"], ["פלטינה", "#cfd3d6"],
    ["אפור", "#727d8c"], ["שחור", "#141821"],
    ["תכלת", "#7cc4ea"], ["טורקיז", "#1fa9a5"], ["כחול", "#2357b8"],
    ["בורדו", "#6f1628"], ["אדום", "#c81e2b"], ["ורוד", "#ee86b2"],
    ["ירקרק", "#8ba888"], ["ירוק", "#23734a"],
    ["ברונזה", "#8f6438"], ["נחושת", "#b0653a"], ["קפה", "#5b4031"], ["חום", "#6a4630"],
    ["קרם", "#eadfc0"], ["בז", "#cbb995"],
    ["כתום", "#ea6c1a"], ["צהוב", "#f5c816"], ["זהב", "#c79a3b"], ["זהוב", "#c79a3b"],
    ["חציל", "#402049"], ["סגול", "#6d3aa8"],
  ];

  // Wipe the car from silhouette to its registry colour. Unknown colours stay dark.
  function paint(colorName) {
    const hit = PAINTS.find(([key]) => String(colorName ?? "").includes(key));
    const layer = carEl?.querySelector(".car-paint");
    if (!layer || !hit) return;
    layer.querySelector("path").setAttribute("fill", hit[1]);
    rig.classList.add("is-painted");
  }

  // Back to an anonymous silhouette, lights off.
  function reset() {
    rig?.classList.remove("is-painted", "is-braking", "is-driving");
  }

  // ── The road ──────────────────────────────────────────────────────────────────
  const IDLE = 2.5;
  const FAR = 60;
  let speed = IDLE;
  let target = IDLE;
  let braking = false;
  let travelled = 0;

  function initRoad() {
    if (!stage || !rig) return;
    const canvas = document.createElement("canvas");
    canvas.className = "stage-road";
    canvas.setAttribute("aria-hidden", "true");
    stage.prepend(canvas);
    const ctx = canvas.getContext("2d");
    const g = { w: 0, h: 0, cx: 0, hy: 0, ground: 0, lane: 0 };
    let skyline = null;
    let visible = true;
    let frame = 0;
    let last = 0;

    // Everything is derived from where the car actually sits, so the lane always fits it.
    function measure() {
      const c = canvas.getBoundingClientRect();
      const width = rig.offsetWidth;
      const top = rig.getBoundingClientRect().top - c.top;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      g.w = c.width;
      g.h = c.height;
      canvas.width = Math.round(g.w * dpr);
      canvas.height = Math.round(g.h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.cx = g.w / 2;
      g.hy = top + width * 0.2;
      g.ground = g.h - g.hy;
      const carScale = (width * 0.31) / g.ground; // rear tyres, as a fraction of the ground
      g.lane = (width * 0.62) / carScale;
      buildSkyline();
      draw();
    }

    function buildSkyline() {
      skyline = [];
      // Deterministic, so a resize never reshuffles the city.
      let seed = 7;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      for (let x = -20; x < g.w + 20; ) {
        const w = 22 + rnd() * 44;
        const edge = Math.abs(x + w / 2 - g.cx) / Math.max(g.cx, 1);
        const h = (14 + rnd() * 62) * (0.45 + edge * 0.75);
        const windows = [];
        for (let i = 0; i < (w * h) / 420; i++) {
          if (rnd() > 0.45) windows.push([x + 5 + rnd() * (w - 12), g.hy - 6 - rnd() * (h - 12)]);
        }
        skyline.push({ x, w, h, windows });
        x += w + rnd() * 10;
      }
    }

    const px = (X, s) => g.cx + X * s;
    const py = (s) => g.hy + g.ground * s;

    function strip(X, halfWidth, z0, z1) {
      const a = 1 / z0, b = 1 / z1;
      ctx.beginPath();
      ctx.moveTo(px(X - halfWidth, a), py(a));
      ctx.lineTo(px(X + halfWidth, a), py(a));
      ctx.lineTo(px(X + halfWidth, b), py(b));
      ctx.lineTo(px(X - halfWidth, b), py(b));
      ctx.fill();
    }

    function draw() {
      ctx.clearRect(0, 0, g.w, g.h);

      ctx.fillStyle = "#15203a";
      for (const b of skyline) ctx.fillRect(b.x, g.hy - b.h, b.w, b.h);
      ctx.fillStyle = "rgba(251, 191, 36, 0.5)";
      for (const b of skyline) for (const [x, y] of b.windows) ctx.fillRect(x, y, 2, 3);

      const tarmac = ctx.createLinearGradient(0, g.hy, 0, g.h);
      tarmac.addColorStop(0, "#1b2740");
      tarmac.addColorStop(0.35, "#131c31");
      tarmac.addColorStop(1, "#0d1526");
      ctx.fillStyle = tarmac;
      ctx.fillRect(0, g.hy, g.w, g.ground);

      // Yellow shoulder lines, white lane dashes: how Israeli roads are marked.
      ctx.fillStyle = "rgba(251, 191, 36, 0.55)";
      strip(-g.lane * 3, 9, 0.9, FAR);
      strip(g.lane * 3, 9, 0.9, FAR);
      ctx.fillStyle = "rgba(241, 245, 249, 0.5)";
      const gap = 5;
      for (let z = gap - (travelled % gap); z < FAR; z += gap) {
        const near = Math.max(z - 2.2, 0.9);
        if (z <= near) continue;
        strip(-g.lane, 7, near, z);
        strip(g.lane, 7, near, z);
      }

      // Streetlights. Each is drawn from where it is to where it was a moment ago, so
      // points at cruising speed stretch into light trails when the car floors it.
      const spacing = 6;
      const trail = 0.25 + speed * 0.11;
      ctx.lineCap = "round";
      for (let z = spacing - (travelled % spacing); z < FAR; z += spacing) {
        const a = 1 / Math.max(z, 0.5), b = 1 / (z + trail);
        const alpha = Math.min(1, (FAR - z) / 30);
        for (const side of [-1, 1]) {
          const X = g.lane * 4.2 * side;
          const Y = g.ground * 2.1;
          ctx.strokeStyle = `rgba(253, 224, 71, ${0.85 * alpha})`;
          ctx.lineWidth = Math.min(7, 1 + 16 * a);
          ctx.beginPath();
          ctx.moveTo(px(X, a), g.hy - Y * a);
          ctx.lineTo(px(X, b), g.hy - Y * b);
          ctx.stroke();
          // Its reflection on the road.
          ctx.strokeStyle = `rgba(251, 191, 36, ${0.1 * alpha})`;
          ctx.lineWidth = Math.min(26, 2 + 60 * a);
          ctx.beginPath();
          ctx.moveTo(px(X * 0.86, a), py(a));
          ctx.lineTo(px(X * 0.86, b), py(b));
          ctx.stroke();
        }
      }
    }

    function tick(now) {
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      speed += (target - speed) * (1 - Math.exp(-dt * (braking ? 9 : 2.6)));
      travelled += speed * dt;
      draw();
      frame = requestAnimationFrame(tick);
    }

    function sync() {
      cancelAnimationFrame(frame);
      frame = 0;
      if (visible && !reduced.matches) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      } else if (reduced.matches) {
        speed = IDLE;
        draw();
      }
    }

    new ResizeObserver(measure).observe(canvas);
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; sync(); }).observe(canvas);
    reduced.addEventListener("change", sync);
    measure();
    sync();
  }

  function drive(v) {
    braking = v < target;
    target = v;
    rig?.classList.toggle("is-driving", v >= 15);
  }

  // Hit the brakes: lights flare, the nose dives, the car looms closer.
  let brakeTimer = 0;
  function brake(strength = 1, hold = 260) {
    if (!rig) return;
    rig.classList.add("is-braking");
    clearTimeout(brakeTimer);
    brakeTimer = setTimeout(() => rig.classList.remove("is-braking"), hold);
    if (reduced.matches) return;
    rig.querySelector(".rig-body").animate(
      [
        { transform: "none" },
        { transform: `translateY(${5 * strength}px) scale(${1 + 0.022 * strength})`, offset: 0.25 },
        { transform: "none" },
      ],
      { duration: 340 + 160 * strength, easing: "cubic-bezier(0.16, 1, 0.3, 1)" }
    );
  }

  // One speed-camera flash over the stage. Single pulse only (photosensitivity).
  function flash() {
    if (!stage || reduced.matches) return;
    const el = document.createElement("div");
    el.className = "stage-flash";
    stage.appendChild(el);
    el.addEventListener("animationend", () => el.remove());
  }

  // ── Particles ─────────────────────────────────────────────────────────────────
  // One fixed canvas over the page, created on first use and idle whenever it's empty.
  let fx = null;
  const parts = [];

  function layer() {
    if (fx) return fx;
    const canvas = document.createElement("canvas");
    canvas.className = "fx-layer";
    canvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(canvas);
    const ctx = canvas.getContext("2d");
    const fit = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = innerWidth * dpr;
      canvas.height = innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    window.addEventListener("resize", fit);
    fx = { ctx, running: false, last: 0 };
    return fx;
  }

  function emit(list) {
    parts.push(...list);
    const f = layer();
    if (f.running) return;
    f.running = true;
    f.last = performance.now();
    requestAnimationFrame(step);
  }

  function step(now) {
    const { ctx } = fx;
    const dt = Math.min(0.04, (now - fx.last) / 1000);
    fx.last = now;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      p.t += dt;
      if (p.t >= p.life || p.y > innerHeight + 60) {
        parts.splice(i, 1);
        p.done?.();
        continue;
      }
      if (p.t > 0) DRAW[p.kind](ctx, p, dt);
    }
    ctx.globalAlpha = 1;
    if (parts.length) requestAnimationFrame(step);
    else fx.running = false;
  }

  const DRAW = {
    spark(ctx, p, dt) {
      p.vy += 900 * dt;
      p.vx *= 1 - 1.6 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.globalAlpha = 1 - (p.t / p.life) ** 2;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
      ctx.stroke();
    },
    // Travels along a curve from a points chip into the gauge, tail first.
    fly(ctx, p) {
      ctx.strokeStyle = p.color;
      ctx.lineCap = "round";
      const k = p.t / p.life;
      const at = (q) => {
        const e = q * q * (3 - 2 * q);
        const m = 1 - e;
        return [
          m * m * p.x0 + 2 * m * e * p.mx + e * e * p.x1,
          m * m * p.y0 + 2 * m * e * p.my + e * e * p.y1,
        ];
      };
      for (let i = 0; i < 6; i++) {
        const q = Math.max(0, k - i * 0.035);
        const [ax, ay] = at(q);
        const [bx, by] = at(Math.max(0, q - 0.035));
        ctx.globalAlpha = 1 - i / 6;
        ctx.lineWidth = p.size * (1 - i / 8);
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();
      }
    },
    // Confetti cut from number plates.
    plate(ctx, p, dt) {
      p.vy += 620 * dt;
      p.vx *= 1 - 1.4 * dt;
      p.vy *= 1 - 1.5 * dt;
      p.x += (p.vx + Math.sin(p.t * 5 + p.spin) * 40) * dt;
      p.y += p.vy * dt;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.spin + p.t * p.rot);
      ctx.scale(1, Math.cos(p.t * p.flip));
      ctx.globalAlpha = Math.min(1, (p.life - p.t) * 2);
      ctx.fillStyle = "#1c1917";
      ctx.fillRect(-p.size, -p.size * 0.3, p.size * 2, p.size * 0.6);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size + 1.5, -p.size * 0.3 + 1.5, p.size * 2 - 3, p.size * 0.6 - 3);
      ctx.restore();
    },
  };

  const centre = (el) => {
    const r = el.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };

  function sparks(el, { color = "#fbbf24", count = 14, power = 1 } = {}) {
    if (reduced.matches || !el) return;
    const [x, y] = centre(el);
    emit(Array.from({ length: count }, () => {
      const a = Math.random() * Math.PI * 2;
      const v = (120 + Math.random() * 360) * power;
      return {
        kind: "spark", x, y, t: 0, color: Math.random() < 0.25 ? "#f1f5f9" : color,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v - 160 * power,
        size: 1.5 + Math.random() * 1.8, life: 0.45 + Math.random() * 0.5,
      };
    }));
  }

  // Resolves when the points land, so the caller can move the needle on impact.
  function fly(from, to, { color = "#fbbf24", count = 3 } = {}) {
    if (reduced.matches || !from || !to) return Promise.resolve();
    const [x0, y0] = centre(from);
    const [x1, y1] = centre(to);
    return new Promise((done) => {
      // The particle loop runs on rAF, which a hidden tab suspends. Never let a cosmetic
      // flight hold up the score.
      const safety = setTimeout(done, 600);
      const landed = () => { clearTimeout(safety); done(); };
      emit(Array.from({ length: count }, (_, i) => ({
        kind: "fly", x0, y0, x1, y1, y: 0, t: -i * 0.035, life: 0.34, color,
        mx: (x0 + x1) / 2, my: Math.min(y0, y1) - 40 - i * 34, size: 4 - i * 0.6,
        done: i === 0 ? landed : null,
      })));
    });
  }

  // End-of-roll celebration, scaled to what the plate is worth. F and D get none.
  function celebrate(tier, el) {
    if (reduced.matches) return;
    const color = TIER_COLORS[tier];
    // Fewer pieces on a narrow screen, where the same number would bury the text.
    const room = Math.min(1, Math.max(0.35, innerWidth / 1000));
    const amount = Math.round({ C: 24, B: 44, A: 80, S: 120 }[tier] * room);
    if (!amount) return;
    sparks(el, { color, count: amount, power: tier === "S" ? 1.9 : 1.35 });
    if (tier !== "A" && tier !== "S") return;
    const count = Math.round((tier === "S" ? 110 : 40) * room);
    emit(Array.from({ length: count }, (_, i) => {
      const left = i % 2 === 0;
      return {
        kind: "plate", x: left ? -20 : innerWidth + 20, y: innerHeight * (0.55 + Math.random() * 0.3),
        vx: (left ? 1 : -1) * (250 + Math.random() * innerWidth * 1.1), vy: -500 - Math.random() * 900,
        t: -Math.random() * (tier === "S" ? 0.9 : 0.25), life: 3.4, size: 9 + Math.random() * 10,
        spin: Math.random() * 6, rot: (Math.random() - 0.5) * 6, flip: 3 + Math.random() * 6,
        color: i % 4 === 0 ? color : "#facc15",
      };
    }));
  }

  initRoad();

  return {
    IDLE, TIER_COLORS, drive, brake, flash, paint, reset, sparks, fly, celebrate,
    get reduced() { return reduced.matches; },
  };
})();
