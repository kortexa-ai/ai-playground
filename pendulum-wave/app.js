(() => {
  "use strict";

  // Pendulum Wave — the page remembers in pictures.
  //
  // Sixteen pendulums on one shared beat, each with a different length so the
  // array slowly un-stages itself into a wave. Every swing the middle bob is
  // one pixel of a remembered word; after a full beat the picture is finished
  // in the light, then the page lets it fall: the ink grains detach, sink,
  // and pile on the floor. Memory drawn, then released to gravity.

  const canvas = document.getElementById("stage");
  const context = canvas.getContext("2d", { alpha: false });
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const N = 16; // pendulums
  const TAU = Math.PI * 2;
  const MAX_GRAINS = 4200;
  const FLOOR_MARGIN = 6;

  const WORDS = [
    "hello",
    "remember",
    "forget",
    "pendulum",
    "wave",
    "playground",
    "curiosity",
    "drift",
    "gravity",
    "machine",
    "echo",
    "orbit",
    "lantern",
    "static",
    "dream",
    "wander",
    "signal",
    "night",
    "bloom",
    "tide",
    "feather",
    "copper",
    "horizon",
    "quiet",
  ];

  const els = {
    tempo: document.getElementById("tempo"),
    tempoOut: document.getElementById("tempo-out"),
    drift: document.getElementById("drift"),
    driftOut: document.getElementById("drift-out"),
    fade: document.getElementById("fade"),
    fadeOut: document.getElementById("fade-out"),
    spell: document.getElementById("spell"),
    auto: document.getElementById("auto"),
    forget: document.getElementById("forget"),
    memory: document.getElementById("stat-memory"),
    drawn: document.getElementById("stat-drawn"),
    released: document.getElementById("stat-released"),
    beat: document.getElementById("stat-beat"),
    queue: document.getElementById("queue"),
  };

  const state = {
    width: 1,
    height: 1,
    dpr: 1,
    tempo: Number(els.tempo.value), // seconds per swing
    drift: Number(els.drift.value) / 100, // beat detune per swing
    fade: Number(els.fade.value) / 100, // 0 = keep forever, 1 = instant fade
    auto: !reducedMotion,
    pendulums: [],
    strokes: [], // strokes of the current word being drawn
    current: null, // { word, points, index }
    finishedAt: 0, // simulated time when the current picture completed
    grains: [], // released ink: { x, y, vx, vy, size, warm }
    piles: new Float32Array(1), // floor height per column
    pileCols: 1,
    memory: 0, // words remembered
    drawn: 0, // words fully drawn
    releasedCount: 0, // grains released so far
    beat: 0, // swings completed
    lastSwing: 0, // simulated time of the last swing frame
    wordQueue: [],
    simTime: 0,
    lastFrame: 0,
    running: false,
  };

  // ---------------------------------------------------------------- layout

  function layout() {
    const rect = canvas.getBoundingClientRect();
    state.dpr = Math.min(devicePixelRatio || 1, 2);
    state.width = Math.max(1, Math.round(rect.width));
    state.height = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(state.width * state.dpr);
    canvas.height = Math.round(state.height * state.dpr);
    context.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    const pivotY = state.height * 0.16;
    const bobRestY = state.height * 0.62;
    const spread = Math.min(state.width * 0.9, 1100);
    const gap = spread / (N - 1);
    const startX = (state.width - spread) / 2;

    state.pendulums = Array.from({ length: N }, (_, i) => {
      const t = i / (N - 1);
      return {
        pivotX: startX + gap * i,
        pivotY,
        length: bobRestY - pivotY,
        // Frequency ratios 17..32: the classic pendulum-wave ladder. The
        // slowest pendulum takes `tempo` seconds per swing; the others keep
        // their ratios, so the whole wave rescales with the tempo dial.
        cycles: 17 + i,
        phase: 0, // accumulated swings
        x: startX + gap * i,
        y: bobRestY,
        prevX: startX + gap * i,
        prevY: bobRestY,
        lastSwingAt: -1,
        t,
      };
    });

    state.pileCols = Math.max(2, Math.round(state.width / 3));
    state.piles = new Float32Array(state.pileCols);
    buildWord();
    drawFrame(0);
  }

  // ------------------------------------------------------------ the wave

  function swingAngle(pendulum, swings) {
    // Amplitude eases with the detune so the far pendulums stay on stage.
    const amp = 0.42 * (1 - 0.25 * pendulum.t * state.drift);
    return amp * Math.sin(Math.PI * pendulum.cycles * swings);
  }

  function advanceSwings(now) {
    // Each pendulum completes a swing every `tempo * cycles/17` seconds;
    // we track the shared slow pendulum's beat and give each one its own
    // accumulated swing count.
    const dt = Math.min(0.05, now - state.lastFrame);
    state.lastFrame = now;
    state.simTime += dt;

    const basePeriod = state.tempo; // slowest pendulum, one full swing
    for (const p of state.pendulums) {
      const period = basePeriod * (17 / p.cycles) * (1 + state.drift * 0.06 * p.t);
      p.prevX = p.x;
      p.prevY = p.y;
      p.phase += dt / period;
      const swings = p.phase;
      const angle = swingAngle(p, swings);
      p.x = p.pivotX + Math.sin(angle) * p.length;
      p.y = p.pivotY + Math.cos(angle) * p.length;
    }

    const slow = state.pendulums[0];
    const beat = Math.floor(slow.phase * 2); // half-cycle = one swing landing
    if (beat !== state.beat) {
      state.beat = beat;
      landSwing();
      updateReadout();
    }

    updateGrains(dt);
  }

  // The middle bob is the pen: every beat it lifts the next points of the
  // word into the light at their true positions, so one wave cycle of about
  // twenty-four beats sweeps the whole picture into being.
  function landSwing() {
    if (!state.current || state.current.index >= state.current.points.length) {
      // Between words: keep the beat alive, draw nothing.
      return;
    }
    const perBeat = Math.max(1, Math.ceil(state.current.points.length / 24));
    for (let k = 0; k < perBeat; k++) {
      if (state.current.index >= state.current.points.length) break;
      state.current.points[state.current.index].done = true;
      state.current.index += 1;
    }
    updateReadout();
    if (state.current.index >= state.current.points.length) {
      finishWord();
    }
  }

  // -------------------------------------------------------------- words

  function shuffleQueue() {
    const pool = WORDS.slice();
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    state.wordQueue = pool;
  }

  function nextWord() {
    if (state.wordQueue.length === 0) shuffleQueue();
    return state.wordQueue.pop();
  }

  function buildWord() {
    const word = nextWord();
    state.memory += 1;
    // Rasterize the word into a target point list offscreen, then hand the
    // points to the wave in drawing order (left to right, top to bottom).
    const off = document.createElement("canvas");
    const scale = Math.min(
      1,
      (state.width * 0.62) / Math.max(120, word.length * 46),
    );
    const fontSize = Math.round(Math.min(state.height * 0.3, 190) * scale);
    off.width = Math.max(1, Math.round(word.length * fontSize * 0.72));
    off.height = Math.max(1, Math.round(fontSize * 1.35));
    const offCtx = off.getContext("2d", { willReadFrequently: true });
    offCtx.fillStyle = "#fff";
    offCtx.font =
      "300 " + fontSize + "px 'Helvetica Neue', Inter, system-ui, sans-serif";
    offCtx.textAlign = "center";
    offCtx.textBaseline = "middle";
    offCtx.letterSpacing = Math.round(fontSize * 0.12) + "px";
    offCtx.fillText(word, off.width / 2, off.height / 2);

    const pixels = offCtx.getImageData(0, 0, off.width, off.height).data;
    const step = Math.max(3, Math.round(fontSize / 26));
    const points = [];
    for (let y = 0; y < off.height; y += step) {
      for (let x = 0; x < off.width; x += step) {
        if (pixels[(y * off.width + x) * 4 + 3] > 100) {
          points.push({ x, y });
        }
      }
    }
    if (points.length === 0) {
      // Degenerate word (should not happen): keep the beat alive.
      state.current = { word, points: [{ x: 0, y: 0 }], index: 0 };
      return;
    }

    // Center the raster in the stage's lower-middle band.
    const targetW = off.width;
    const targetH = off.height;
    const originX = (state.width - targetW) / 2;
    const originY = state.height * 0.52 - targetH / 2;
    const mapped = points.map((p) => ({
      x: originX + p.x,
      y: originY + p.y,
      done: false,
    }));

    // Draw order: sort by x with a slight row jitter so the wave sweeps
    // left to right and the picture emerges gradually.
    mapped.sort((a, b) => a.x - b.x + (a.y - b.y) * 0.15);

    state.current = { word, points: mapped, index: 0 };
    state.finishedAt = 0;
    updateReadout();
  }

  function finishWord() {
    state.drawn += 1;
    state.finishedAt = state.simTime;
    state.autoSince = state.simTime;
    updateReadout();
  }

  function releaseWord() {
    // Turn the drawn picture into grains and let gravity have it.
    if (!state.current) return;
    const pts = state.current.points;
    const stride = Math.max(1, Math.floor(pts.length / 900));
    for (let i = 0; i < pts.length; i += stride) {
      if (state.grains.length >= MAX_GRAINS) break;
      const p = pts[i];
      state.grains.push({
        x: p.x,
        y: p.y,
        vx: (Math.random() - 0.5) * 14,
        vy: 8 + Math.random() * 26,
        size: 1 + Math.random() * 1.6,
        warm: Math.random() < 0.18,
      });
    }
    state.releasedCount += Math.min(pts.length, Math.ceil(pts.length / stride));
    state.current = null;
    state.autoSince = state.simTime;
    state.finishedAt = 0;
    updateReadout();
  }

  // -------------------------------------------------------------- grains

  function updateGrains(dt) {
    const floorY = state.height - FLOOR_MARGIN;
    const colW = state.width / state.pileCols;
    for (let i = state.grains.length - 1; i >= 0; i--) {
      const g = state.grains[i];
      g.vy += 240 * dt;
      g.x += g.vx * dt;
      g.y += g.vy * dt;
      if (g.x < 0 || g.x > state.width) g.vx *= -0.6;
      const col = Math.min(
        state.pileCols - 1,
        Math.max(0, Math.floor(g.x / colW)),
      );
      const restY = floorY - state.piles[col];
      if (g.y >= restY) {
        // Settle into the pile: raise a small neighborhood of columns.
        const lift = g.size * 0.55;
        for (let c = Math.max(0, col - 1); c <= Math.min(state.pileCols - 1, col + 1); c++) {
          state.piles[c] = Math.min(
            state.height * 0.3,
            state.piles[c] + lift / 3,
          );
        }
        state.grains.splice(i, 1);
      }
    }

    // Fade control: once a picture has finished and its hold time has
    // passed, release it. fade=0 keeps it forever; fade=1 releases at once.
    if (
      state.current &&
      state.current.index >= state.current.points.length &&
      state.finishedAt > 0
    ) {
      const hold = (1 - state.fade) * 6;
      if (state.simTime - state.finishedAt >= hold) releaseWord();
    }
    updateReadout();
    // Auto mode: begin the next word a moment after the release.
    if (state.auto && !state.current) {
      if (state.autoSince === undefined) state.autoSince = state.simTime;
      if (state.simTime - state.autoSince > 1.2) {
        state.autoSince = undefined;
        buildWord();
      }
    } else {
      state.autoSince = undefined;
    }
  }

  // ---------------------------------------------------------------- draw

  function drawFrame() {
    const { width, height } = state;
    context.fillStyle = "#0a0c12";
    context.fillRect(0, 0, width, height);

    drawPiles();
    drawGrains();
    drawCurrentWord();
    drawRig();
  }

  function drawPiles() {
    const floorY = state.height - FLOOR_MARGIN;
    const colW = state.width / state.pileCols;
    context.beginPath();
    context.moveTo(0, state.height);
    for (let c = 0; c < state.pileCols; c++) {
      const x = c * colW;
      context.lineTo(x + colW / 2, floorY - state.piles[c]);
      context.lineTo(x + colW, floorY - state.piles[c]);
    }
    context.lineTo(state.width, state.height);
    context.closePath();
    context.fillStyle = "rgba(122, 132, 158, 0.16)";
    context.fill();
    context.strokeStyle = "rgba(159, 216, 203, 0.12)";
    context.lineWidth = 1;
    context.stroke();
  }

  function drawGrains() {
    for (const g of state.grains) {
      context.fillStyle = g.warm
        ? "rgba(226, 180, 126, 0.75)"
        : "rgba(159, 216, 203, 0.6)";
      context.fillRect(g.x - g.size / 2, g.y - g.size / 2, g.size, g.size);
    }
  }

  function drawCurrentWord() {
    if (!state.current) return;
    const pts = state.current.points;
    const shown = state.current.index;
    // Undrawn points stay as a barely-there constellation; drawn ones glow.
    context.fillStyle = "rgba(140, 150, 175, 0.05)";
    for (let i = shown; i < pts.length; i++) {
      context.fillRect(pts[i].x, pts[i].y, 1.4, 1.4);
    }
    for (let i = 0; i < shown; i++) {
      const p = pts[i];
      context.fillStyle = "rgba(226, 180, 126, 0.9)";
      context.fillRect(p.x - 1, p.y - 1, 2.4, 2.4);
      context.fillStyle = "rgba(226, 180, 126, 0.16)";
      context.fillRect(p.x - 2.4, p.y - 2.4, 5.2, 5.2);
    }
  }

  function drawRig() {
    const { width } = state;
    // The beam.
    context.strokeStyle = "rgba(150, 158, 178, 0.35)";
    context.lineWidth = 2;
    context.beginPath();
    const first = state.pendulums[0];
    const last = state.pendulums[N - 1];
    if (first) {
      context.moveTo(first.pivotX - 26, first.pivotY);
      context.lineTo(last.pivotX + 26, last.pivotY);
      context.stroke();
    }

    for (const p of state.pendulums) {
      // Wire.
      context.strokeStyle = "rgba(150, 158, 178, 0.22)";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(p.pivotX, p.pivotY);
      context.lineTo(p.x, p.y);
      context.stroke();
      // Pivot.
      context.fillStyle = "rgba(150, 158, 178, 0.5)";
      context.fillRect(p.pivotX - 1.5, p.pivotY - 1.5, 3, 3);
      // Bob.
      const r = 4.5;
      const grad = context.createRadialGradient(
        p.x - r * 0.4,
        p.y - r * 0.4,
        r * 0.2,
        p.x,
        p.y,
        r,
      );
      grad.addColorStop(0, "#f0e6d2");
      grad.addColorStop(1, "#8d95aa");
      context.fillStyle = grad;
      context.beginPath();
      context.arc(p.x, p.y, r, 0, TAU);
      context.fill();
    }

    // The drawing bob gets a warm halo so you can see which one writes.
    const mid = state.pendulums[Math.floor(N / 2)];
    if (mid && state.current && state.current.index < state.current.points.length) {
      const halo = context.createRadialGradient(
        mid.x,
        mid.y,
        0,
        mid.x,
        mid.y,
        22,
      );
      halo.addColorStop(0, "rgba(226, 180, 126, 0.35)");
      halo.addColorStop(1, "rgba(226, 180, 126, 0)");
      context.fillStyle = halo;
      context.beginPath();
      context.arc(mid.x, mid.y, 22, 0, TAU);
      context.fill();
    }
    void width;
  }

  // ------------------------------------------------------------- controls

  function updateReadout() {
    els.memory.textContent = String(state.memory);
    els.drawn.textContent = String(state.drawn);
    els.released.textContent = String(state.releasedCount);
    els.beat.textContent = String(state.beat);
    const next =
      state.wordQueue[state.wordQueue.length - 1] ||
      (shuffleQueue(), state.wordQueue[state.wordQueue.length - 1]);
    els.queue.textContent = next ? next.toUpperCase() : "—";
  }

  function setAuto(on) {
    state.auto = on;
    els.auto.setAttribute("aria-pressed", on ? "true" : "false");
  }

  els.tempo.addEventListener("input", () => {
    state.tempo = Number(els.tempo.value);
    els.tempoOut.textContent = els.tempo.value;
  });
  els.drift.addEventListener("input", () => {
    state.drift = Number(els.drift.value) / 100;
    els.driftOut.textContent = els.drift.value;
  });
  els.fade.addEventListener("input", () => {
    state.fade = Number(els.fade.value) / 100;
    els.fadeOut.textContent = els.fade.value;
  });
  els.spell.addEventListener("click", () => {
    if (state.current) {
      if (state.current.index < state.current.points.length) {
        releaseWord();
      }
    }
    buildWord();
    canvas.focus({ preventScroll: true });
  });
  els.auto.addEventListener("click", () => setAuto(!state.auto));
  els.forget.addEventListener("click", () => {
    releaseWord();
    state.grains.length = 0;
    state.piles.fill(0);
    canvas.focus({ preventScroll: true });
  });

  addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    if (event.code === "Space") {
      event.preventDefault();
      els.spell.click();
    } else if (event.key === "a" || event.key === "A") {
      setAuto(!state.auto);
    } else if (event.key === "f" || event.key === "F") {
      els.forget.click();
    }
  });

  // Clicking the stage pours a little weight onto the wave: a gust that
  // nudges every grain and shivers the bobs.
  canvas.addEventListener("pointerdown", (event) => {
    const rect = canvas.getBoundingClientRect();
    const gx = event.clientX - rect.left;
    const gy = event.clientY - rect.top;
    for (const g of state.grains) {
      const dx = g.x - gx;
      const dy = g.y - gy;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist < 160) {
        const push = (1 - dist / 160) * 90;
        g.vx += (dx / dist) * push;
        g.vy += (dy / dist) * push - 30;
      }
    }
  });

  // ----------------------------------------------------------------- run

  function frame(nowMs) {
    if (!state.running) return;
    const now = nowMs / 1000;
    if (state.lastFrame === 0) state.lastFrame = now;
    advanceSwings(now);
    drawFrame();
    requestAnimationFrame(frame);
  }

  let resizeTimer = 0;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(layout, 120);
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      state.running = false;
    } else if (!state.running) {
      state.running = true;
      state.lastFrame = 0;
      requestAnimationFrame(frame);
    }
  });

  shuffleQueue();
  setAuto(state.auto);
  layout();
  state.running = true;
  requestAnimationFrame(frame);
})();