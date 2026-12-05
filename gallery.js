(() => {
  "use strict";

  const TAU = Math.PI * 2;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ambientCanvas = document.getElementById("ambient");
  const ambientContext = ambientCanvas.getContext("2d");
  const previews = [];
  let ambientWidth = 1;
  let ambientHeight = 1;
  let ambientDpr = 1;
  let ambientPoints = [];
  let pageVisible = !document.hidden;

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function lerp(a, b, amount) {
    return a + (b - a) * amount;
  }

  function smoothstep(value) {
    const x = clamp(value, 0, 1);
    return x * x * (3 - 2 * x);
  }

  function mix32(value) {
    let x = value >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x21f0aaad);
    x ^= x >>> 15;
    x = Math.imul(x, 0x735a2d97);
    x ^= x >>> 15;
    return (x ^ (x >>> 15)) >>> 0;
  }

  function randomAt(index, channel = 0) {
    return (
      mix32(
        Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(channel + 3, 0x85ebca6b),
      ) / 4294967296
    );
  }

  // A compact D8 drainage pass for the Watershed gallery preview. The piece's
  // own terrain.js carries the full, tested version; this one only has to draw
  // a still river network once per resize.
  function watershedFlow(map, cols, rows) {
    const count = cols * rows;
    const order = new Array(count);
    for (let i = 0; i < count; i++) order[i] = i;
    order.sort((a, b) => map[b] - map[a]);
    const accumulation = new Float32Array(count);
    accumulation.fill(1);
    for (const index of order) {
      const x = index % cols;
      const y = (index - x) / cols;
      let best = -1;
      let bestDrop = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= rows) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = x + dx;
          if (nx < 0 || nx >= cols) continue;
          const neighbour = ny * cols + nx;
          const drop = map[index] - map[neighbour];
          if (drop > bestDrop) {
            bestDrop = drop;
            best = neighbour;
          }
        }
      }
      if (best >= 0) accumulation[best] += accumulation[index];
    }
    return accumulation;
  }

  function sizeCanvas(canvas, context) {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width));
    const height = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { width, height, dpr };
  }

  function resizeAmbient() {
    const rect = ambientCanvas.getBoundingClientRect();
    ambientDpr = Math.min(devicePixelRatio || 1, 2);
    ambientWidth = Math.max(1, Math.round(rect.width));
    ambientHeight = Math.max(1, Math.round(rect.height));
    ambientCanvas.width = Math.round(ambientWidth * ambientDpr);
    ambientCanvas.height = Math.round(ambientHeight * ambientDpr);
    ambientContext.setTransform(ambientDpr, 0, 0, ambientDpr, 0, 0);
    const count = clamp(Math.round(ambientWidth / 17), 34, 92);
    ambientPoints = Array.from({ length: count }, (_, index) => ({
      x: 0.44 + randomAt(index, 1) * 0.56,
      y: 0.08 + randomAt(index, 2) * 0.72,
      size: 0.35 + randomAt(index, 3) * 1.05,
      phase: randomAt(index, 4) * TAU,
      speed: 0.05 + randomAt(index, 5) * 0.12,
    }));
  }

  function drawAmbient(time) {
    ambientContext.setTransform(ambientDpr, 0, 0, ambientDpr, 0, 0);
    ambientContext.clearRect(0, 0, ambientWidth, ambientHeight);
    const centerX = ambientWidth * 0.76;
    const centerY = ambientHeight * 0.39;

    ambientContext.save();
    ambientContext.strokeStyle = "rgba(225, 159, 124, 0.045)";
    ambientContext.lineWidth = 0.7;
    for (let ring = 1; ring <= 4; ring++) {
      ambientContext.beginPath();
      ambientContext.ellipse(
        centerX,
        centerY,
        ambientWidth * (0.09 + ring * 0.055),
        ambientHeight * (0.045 + ring * 0.034),
        -0.17,
        0,
        TAU,
      );
      ambientContext.stroke();
    }

    for (let i = 0; i < ambientPoints.length; i++) {
      const point = ambientPoints[i];
      const driftX = Math.sin(time * point.speed + point.phase) * 23;
      const driftY = Math.cos(time * point.speed * 0.73 + point.phase) * 13;
      const x = point.x * ambientWidth + driftX;
      const y = point.y * ambientHeight + driftY;
      const alpha =
        0.12 + (Math.sin(time * 0.33 + point.phase) * 0.5 + 0.5) * 0.2;
      ambientContext.fillStyle = "rgba(235, 226, 216, " + alpha + ")";
      ambientContext.fillRect(x, y, point.size, point.size);
      if (i % 9 === 0) {
        ambientContext.beginPath();
        ambientContext.moveTo(x, y);
        ambientContext.lineTo(centerX, centerY);
        ambientContext.strokeStyle = "rgba(217, 140, 103, 0.026)";
        ambientContext.stroke();
      }
    }
    ambientContext.restore();
  }

  class Study {
    constructor(canvas, kind) {
      this.canvas = canvas;
      this.context = canvas.getContext("2d", { alpha: false });
      this.kind = kind;
      this.active = true;
      this.width = 1;
      this.height = 1;
      this.dpr = 1;
      this.points = [];
      this.targets = [];
      this.resize();
    }

    resize() {
      const size = sizeCanvas(this.canvas, this.context);
      this.width = size.width;
      this.height = size.height;
      this.dpr = size.dpr;
      if (this.kind === "signals") this.makeSignals();
      if (this.kind === "letters") this.makeLetters();
      if (this.kind === "murmuration") this.makeMurmuration();
      if (this.kind === "photophore") this.makePhotophore();
      if (this.kind === "seasons") this.makeSeasons();
      if (this.kind === "echoes") this.makeEchoes();
      if (this.kind === "longitude") this.makeLongitude();
      if (this.kind === "brain") this.makeBrain();
      if (this.kind === "rounds") this.makeRounds();
      if (this.kind === "lean") this.makeLean();
      if (this.kind === "afteryou") this.makeAfteryou();
      if (this.kind === "storybook") this.makeStorybook();
      if (this.kind === "shortwave") this.makeShortwave();
      if (this.kind === "watershed") this.makeWatershed();
      if (this.kind === "pendulum") this.makePendulum();
      this.draw(3.4);
    }

    makeSignals() {
      const centers = [
        { x: 0.28, y: 0.34, hue: 155 },
        { x: 0.6, y: 0.3, hue: 184 },
        { x: 0.48, y: 0.62, hue: 126 },
        { x: 0.74, y: 0.68, hue: 204 },
        { x: 0.2, y: 0.73, hue: 43 },
      ];
      this.centers = centers;
      const count = clamp(
        Math.round((this.width * this.height) / 2400),
        95,
        190,
      );
      this.points = Array.from({ length: count }, (_, index) => {
        const center = centers[index % centers.length];
        return {
          center,
          angle: randomAt(index, 10) * TAU,
          radius:
            14 + randomAt(index, 11) * Math.min(this.width, this.height) * 0.18,
          speed: 0.09 + randomAt(index, 12) * 0.26,
          size: 0.65 + randomAt(index, 13) * 1.7,
          phase: randomAt(index, 14) * TAU,
        };
      });
    }

    makeLetters() {
      const sampleCanvas = document.createElement("canvas");
      sampleCanvas.width = Math.max(1, Math.round(this.width));
      sampleCanvas.height = Math.max(1, Math.round(this.height));
      const sample = sampleCanvas.getContext("2d", {
        willReadFrequently: true,
      });
      const label = this.width < 420 ? "FLY" : "NIGHT";
      const fontSize = Math.min(
        this.width / (label.length * 0.65),
        this.height * 0.31,
      );
      sample.clearRect(0, 0, this.width, this.height);
      sample.fillStyle = "#fff";
      sample.font = "400 " + fontSize + "px Georgia, serif";
      sample.textAlign = "center";
      sample.textBaseline = "middle";
      sample.fillText(label, this.width / 2, this.height * 0.48);
      const pixels = sample.getImageData(
        0,
        0,
        sampleCanvas.width,
        sampleCanvas.height,
      ).data;
      let step = clamp(Math.round(fontSize / 13), 4, 8);
      const targets = [];
      for (let y = 0; y < this.height; y += step) {
        for (let x = 0; x < this.width; x += step) {
          const alpha =
            pixels[
              (Math.floor(y) * sampleCanvas.width + Math.floor(x)) * 4 + 3
            ];
          if (alpha > 80) targets.push({ x, y });
        }
      }
      if (targets.length > 230) {
        targets.sort(
          (a, b) =>
            mix32(Math.round(a.x) ^ Math.imul(Math.round(a.y), 19349663)) -
            mix32(Math.round(b.x) ^ Math.imul(Math.round(b.y), 19349663)),
        );
        targets.length = 230;
      }
      this.targets = targets;
      this.points = targets.map((target, index) => ({
        target,
        angle: randomAt(index, 20) * TAU,
        radius: 0.18 + randomAt(index, 21) * 0.34,
        speed: 0.18 + randomAt(index, 22) * 0.23,
        size: 1.7 + randomAt(index, 23) * 1.9,
        phase: randomAt(index, 24) * TAU,
      }));
    }

    makeMurmuration() {
      const count = clamp(
        Math.round((this.width * this.height) / 1000),
        260,
        620,
      );
      this.points = Array.from({ length: count }, (_, index) => ({
        angle: randomAt(index, 30) * TAU,
        radius: Math.sqrt(randomAt(index, 31)),
        speed: 0.06 + randomAt(index, 32) * 0.11,
        band: randomAt(index, 33) * 2 - 1,
        size: 0.4 + randomAt(index, 34) * 1.1,
        phase: randomAt(index, 35) * TAU,
      }));
    }

    makeEchoes() {
      this.echoRoutes = [
        [
          { x: 0.2, y: 0.76 },
          { x: 0.2, y: 0.3 },
        ],
        [
          { x: 0.2, y: 0.76 },
          { x: 0.4, y: 0.68 },
          { x: 0.43, y: 0.46 },
        ],
        [
          { x: 0.2, y: 0.76 },
          { x: 0.49, y: 0.76 },
          { x: 0.49, y: 0.5 },
          { x: 0.73, y: 0.5 },
          { x: 0.82, y: 0.25 },
        ],
      ];
      const count = clamp(
        Math.round((this.width * this.height) / 4300),
        45,
        120,
      );
      this.points = Array.from({ length: count }, (_, index) => ({
        x: randomAt(index, 61),
        y: randomAt(index, 62),
        alpha: 0.015 + randomAt(index, 63) * 0.035,
      }));
    }

    makeLongitude() {
      this.longitudeRows = clamp(Math.round(this.height / 13), 24, 46);
      this.longitudeKnots = Array.from({ length: 11 }, (_, index) => ({
        row: 4 + Math.floor(randomAt(index, 72) * (this.longitudeRows - 7)),
        meridian: Math.floor(randomAt(index, 73) * 24),
        phase: randomAt(index, 74) * TAU,
      }));
      this.points = Array.from({ length: 70 }, (_, index) => ({
        x: randomAt(index, 75),
        y: randomAt(index, 76),
        alpha: 0.02 + randomAt(index, 77) * 0.06,
      }));
    }

    draw(time) {
      this.context.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      if (this.kind === "signals") this.drawSignals(time);
      if (this.kind === "letters") this.drawLetters(time);
      if (this.kind === "murmuration") this.drawMurmuration(time);
      if (this.kind === "photophore") this.drawPhotophore(time);
      if (this.kind === "seasons") this.drawSeasons(time);
      if (this.kind === "echoes") this.drawEchoes(time);
      if (this.kind === "longitude") this.drawLongitude(time);
      if (this.kind === "brain") this.drawBrain(time);
      if (this.kind === "rounds") this.drawRounds(time);
      if (this.kind === "lean") this.drawLean(time);
      if (this.kind === "afteryou") this.drawAfteryou(time);
      if (this.kind === "storybook") this.drawStorybook(time);
      if (this.kind === "babble") this.drawBabble(time);
      if (this.kind === "aquarium") this.drawAquarium(time);
      if (this.kind === "sounding") this.drawSounding(time);
      if (this.kind === "shortwave") this.drawShortwave(time);
      if (this.kind === "watershed") this.drawWatershed(time);
      if (this.kind === "pendulum") this.drawPendulum(time);
    }

    drawSounding(time) {
      const { context, width, height } = this;
      const water = context.createRadialGradient(
        width * 0.5,
        height * 0.28,
        0,
        width * 0.5,
        height * 0.48,
        Math.max(width, height) * 0.82,
      );
      water.addColorStop(0, "#07181a");
      water.addColorStop(0.52, "#031012");
      water.addColorStop(1, "#010405");
      context.fillStyle = water;
      context.fillRect(0, 0, width, height);

      context.strokeStyle = "rgba(149, 189, 179, 0.055)";
      context.lineWidth = 1;
      for (let row = 1; row < 9; row += 1) {
        const y = (row / 9) * height;
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(width, y);
        context.stroke();
      }

      context.save();
      context.globalCompositeOperation = "lighter";
      const count = clamp(Math.round((width * height) / 3300), 90, 220);
      for (let index = 0; index < count; index += 1) {
        const x = randomAt(index, 280) * width;
        const y =
          ((randomAt(index, 281) - time * (0.001 + randomAt(index, 282) * 0.002)) %
            1 +
            1) %
          1;
        context.fillStyle =
          "rgba(149, 189, 179, " + (0.06 + randomAt(index, 283) * 0.11) + ")";
        const size = 0.5 + randomAt(index, 284) * 1.2;
        context.fillRect(x, y * height, size, size);
      }
      context.restore();

      const probeX = width * 0.5 + Math.sin(time * 0.7) * 2;
      const probeY = height * 0.3;
      context.strokeStyle = "rgba(149, 189, 179, 0.32)";
      context.lineWidth = 1;
      context.beginPath();
      context.moveTo(width * 0.5, 0);
      context.quadraticCurveTo(width * 0.495, probeY * 0.6, probeX, probeY);
      context.stroke();
      context.fillStyle = "rgba(179, 211, 203, 0.78)";
      context.beginPath();
      context.arc(probeX, probeY, 2.2, 0, TAU);
      context.fill();

      const centerX = width * 0.54;
      const centerY = height * 0.84;
      context.fillStyle = "rgba(0, 2, 3, 0.72)";
      context.beginPath();
      context.ellipse(centerX, centerY, width * 0.82, height * 0.39, -0.02, 0, TAU);
      context.fill();

      const cycle = (time * 0.13) % 1;
      const pulseRadius = cycle * Math.hypot(width, height) * 0.82;
      context.strokeStyle =
        "rgba(149, 189, 179, " + Math.sin(cycle * Math.PI) * 0.22 + ")";
      context.lineWidth = 1;
      context.beginPath();
      context.arc(probeX, probeY, pulseRadius, 0, TAU);
      context.stroke();

      context.save();
      context.globalCompositeOperation = "lighter";
      for (let band = 0; band < 9; band += 1) {
        const radiusX = width * (0.18 + band * 0.078);
        const radiusY = height * (0.08 + band * 0.032);
        const alpha = 0.08 + (8 - band) * 0.012;
        context.strokeStyle = `rgba(149, 189, 179, ${alpha})`;
        context.lineWidth = 0.7;
        context.setLineDash([1.5 + band * 0.2, 5 + band * 0.8]);
        context.lineDashOffset = time * (0.25 + band * 0.025);
        context.beginPath();
        context.ellipse(
          centerX + width * 0.07,
          centerY - height * 0.17,
          radiusX,
          radiusY,
          -0.03,
          Math.PI * 1.02,
          Math.PI * 1.98,
        );
        context.stroke();
      }
      context.setLineDash([]);

      for (let rib = 0; rib < 12; rib += 1) {
        const x = width * (0.08 + rib * 0.078);
        const top =
          centerY -
          height * (0.24 + Math.sin((rib / 11) * Math.PI) * 0.11);
        context.strokeStyle = "rgba(149, 189, 179, 0.09)";
        context.beginPath();
        context.moveTo(x, top);
        context.quadraticCurveTo(x + Math.sin(rib) * 8, centerY, x + 4, height);
        context.stroke();
      }
      context.restore();

      const eyeX = centerX + width * 0.07;
      const eyeY = centerY - height * 0.17;
      context.fillStyle = "rgba(0, 1, 1, 0.95)";
      context.beginPath();
      context.ellipse(eyeX, eyeY, width * 0.052, height * 0.019, 0, 0, TAU);
      context.fill();
      context.fillStyle = "rgba(195, 107, 82, 0.72)";
      context.beginPath();
      context.arc(eyeX + Math.sin(time * 0.23) * 2, eyeY, 1.2, 0, TAU);
      context.fill();
    }

    makeWatershed() {
      const cols = clamp(Math.round(this.width / 5.5), 56, 132);
      const rows = clamp(Math.round(this.height / 5.5), 36, 92);
      const heights = new Float32Array(cols * rows);
      const bumps = Array.from({ length: 18 }, (_, index) => ({
        x: randomAt(index, 210),
        y: randomAt(index, 211),
        radius: 0.05 + randomAt(index, 212) * 0.18,
        weight: 0.16 + randomAt(index, 213) * 0.5,
      }));
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const nx = x / (cols - 1);
          const ny = y / (rows - 1);
          let height = 0.12;
          for (const bump of bumps) {
            const dx = nx - bump.x;
            const dy = ny - bump.y;
            height +=
              bump.weight *
              Math.exp(-(dx * dx + dy * dy) / (bump.radius * bump.radius));
          }
          height +=
            0.09 *
            Math.sin(nx * 8.4 + ny * 3.1) *
            Math.sin(ny * 6.7 - nx * 2.6);
          const edge = Math.min(nx, 1 - nx, ny, 1 - ny);
          height *= 0.3 + 0.7 * smoothstep(clamp(edge / 0.14, 0, 1));
          heights[y * cols + x] = height;
        }
      }

      let lowest = Infinity;
      let highest = -Infinity;
      for (const value of heights) {
        lowest = Math.min(lowest, value);
        highest = Math.max(highest, value);
      }
      const span = highest - lowest || 1;
      for (let i = 0; i < heights.length; i++) {
        heights[i] = (heights[i] - lowest) / span;
      }

      const accumulation = watershedFlow(heights, cols, rows);
      const previewCanvas = document.createElement("canvas");
      previewCanvas.width = cols;
      previewCanvas.height = rows;
      const previewContext = previewCanvas.getContext("2d");
      const image = previewContext.createImageData(cols, rows);
      const pixels = image.data;
      const palette = [
        [11, 20, 19],
        [28, 46, 39],
        [68, 78, 58],
        [130, 124, 100],
        [198, 188, 162],
        [240, 234, 216],
      ];
      const strength = cols * 0.95;
      let outlet = 0;
      let outletFlow = 0;
      for (let i = 0; i < accumulation.length; i++) {
        if (accumulation[i] > outletFlow) {
          outletFlow = accumulation[i];
          outlet = i;
        }
      }
      this.wsOutlet = {
        x: (outlet % cols) / (cols - 1),
        y: Math.floor(outlet / cols) / (rows - 1),
      };

      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const index = y * cols + x;
          const height = heights[index];
          const left = heights[y * cols + Math.max(0, x - 1)];
          const right = heights[y * cols + Math.min(cols - 1, x + 1)];
          const up = heights[Math.max(0, y - 1) * cols + x];
          const down = heights[Math.min(rows - 1, y + 1) * cols + x];
          const dzdx = (right - left) * 0.5 * strength;
          const dzdy = (down - up) * 0.5 * strength;
          const inverse = 1 / Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
          const lambert = (dzdx * 0.55 + dzdy * 0.62 + 0.56) * inverse;
          const shade = clamp(0.3 + 0.82 * lambert, 0.2, 1.2);
          const position = height * (palette.length - 1);
          const lower = Math.min(palette.length - 1, Math.floor(position));
          const upper = Math.min(palette.length - 1, lower + 1);
          const mix = position - lower;
          let red =
            (palette[lower][0] +
              (palette[upper][0] - palette[lower][0]) * mix) *
            shade;
          let green =
            (palette[lower][1] +
              (palette[upper][1] - palette[lower][1]) * mix) *
            shade;
          let blue =
            (palette[lower][2] +
              (palette[upper][2] - palette[lower][2]) * mix) *
            shade;
          if (accumulation[index] >= 28) {
            const alpha = Math.min(0.7, 0.25 + accumulation[index] / 180);
            red += (126 - red) * alpha;
            green += (202 - green) * alpha;
            blue += (190 - blue) * alpha;
          }
          const offset = index * 4;
          pixels[offset] = red;
          pixels[offset + 1] = green;
          pixels[offset + 2] = blue;
          pixels[offset + 3] = 255;
        }
      }
      previewContext.putImageData(image, 0, 0);
      this.wsCanvas = previewCanvas;
      this.wsRain = Array.from({ length: 54 }, (_, index) => ({
        x: randomAt(index, 220),
        y: randomAt(index, 221),
        speed: 0.06 + randomAt(index, 222) * 0.1,
        length: 8 + randomAt(index, 223) * 14,
      }));
    }

    makePendulum() {
      this.pwWord = "remember";
      this.pwPoints = [];
      this.pwPhase = randomAt(2, 230) * TAU;
      this.pwFloor = [];
      this.pwGrains = [];
      const count = clamp(Math.round(this.width / 46), 9, 16);
      this.pwCount = count;
      this.pwBob = Array.from({ length: count }, (_, index) => ({
        t: count === 1 ? 0.5 : index / (count - 1),
        phase: randomAt(index, 231) * TAU,
      }));
    }

    rasterPendulumWord() {
      const word = this.pwWord;
      const off = document.createElement("canvas");
      const fontSize = Math.min(this.height * 0.26, this.width / (word.length * 0.68));
      off.width = Math.max(1, Math.round(this.width * 0.74));
      off.height = Math.max(1, Math.round(fontSize * 1.4));
      const offCtx = off.getContext("2d", { willReadFrequently: true });
      offCtx.fillStyle = "#fff";
      offCtx.font = "300 " + fontSize + "px 'Helvetica Neue', Inter, system-ui, sans-serif";
      offCtx.textAlign = "center";
      offCtx.textBaseline = "middle";
      offCtx.fillText(word, off.width / 2, off.height / 2);
      const pixels = offCtx.getImageData(0, 0, off.width, off.height).data;
      const step = Math.max(3, Math.round(fontSize / 22));
      const points = [];
      for (let y = 0; y < off.height; y += step) {
        for (let x = 0; x < off.width; x += step) {
          if (pixels[(y * off.width + x) * 4 + 3] > 100) {
            points.push({
              x: (this.width - off.width) / 2 + x,
              y: this.height * 0.5 - off.height / 2 + y,
              done: false,
            });
          }
        }
      }
      points.sort((a, b) => a.x - b.x + (a.y - b.y) * 0.15);
      this.pwPoints = points;
      this.pwIndex = 0;
      this.pwBeat = 0;
      this.pwReleaseAt = 0;
      this.pwFloor = new Array(clamp(Math.round(this.width / 7), 24, 90)).fill(0);
      this.pwGrains = [];
    }

    drawPendulum(time) {
      const { context, width, height } = this;
      if (!this.pwPoints.length) this.rasterPendulumWord();
      context.fillStyle = "#0a0c12";
      context.fillRect(0, 0, width, height);

      const count = this.pwCount;
      const pivotY = height * 0.14;
      const spread = Math.min(width * 0.92, 620);
      const gap = spread / Math.max(1, count - 1);
      const startX = (width - spread) / 2;
      const len = height * 0.46;
      const beatPeriod = reducedMotion ? 0 : time * 0.55;
      const beats = Math.floor(beatPeriod);

      // Advance the picture: one point per beat from the middle bob.
      if (beats > this.pwBeat) {
        const added = Math.min(beats - this.pwBeat, this.pwPoints.length - this.pwIndex);
        for (let i = 0; i < added; i++) this.pwPoints[this.pwIndex + i].done = true;
        this.pwIndex += added;
        this.pwBeat = beats;
        if (this.pwIndex >= this.pwPoints.length) this.pwReleaseAt = time;
      }

      // Release the finished picture into falling grains.
      if (this.pwReleaseAt && time - this.pwReleaseAt > 2.2) {
        const stride = Math.max(1, Math.floor(this.pwPoints.length / 260));
        for (let i = 0; i < this.pwPoints.length; i += stride) {
          const p = this.pwPoints[i];
          this.pwGrains.push({
            x: p.x,
            y: p.y,
            vy: 20 + randomAt(i, 232) * 30,
            size: 1 + randomAt(i, 233) * 1.4,
            warm: randomAt(i, 234) < 0.2,
          });
        }
        this.pwReleaseAt = 0;
        this.pwWord = "remember";
        this.rasterPendulumWord();
      }

      const floorY = height - 6;
      const colW = width / this.pwFloor.length;
      for (const g of this.pwGrains) {
        g.vy += 160 * 0.016;
        g.y += g.vy * 0.016;
        const col = clamp(Math.floor(g.x / colW), 0, this.pwFloor.length - 1);
        const restY = floorY - this.pwFloor[col];
        if (g.y >= restY) {
          this.pwFloor[col] = Math.min(height * 0.2, this.pwFloor[col] + g.size * 0.5);
          g.dead = true;
        }
      }
      this.pwGrains = this.pwGrains.filter((g) => !g.dead);

      // Piles.
      context.beginPath();
      context.moveTo(0, height);
      for (let c = 0; c < this.pwFloor.length; c++) {
        context.lineTo(c * colW + colW / 2, floorY - this.pwFloor[c]);
        context.lineTo((c + 1) * colW, floorY - this.pwFloor[c]);
      }
      context.lineTo(width, height);
      context.closePath();
      context.fillStyle = "rgba(122, 132, 158, 0.14)";
      context.fill();

      // Grains.
      for (const g of this.pwGrains) {
        context.fillStyle = g.warm
          ? "rgba(226, 180, 126, 0.7)"
          : "rgba(159, 216, 203, 0.55)";
        context.fillRect(g.x, g.y, g.size, g.size);
      }

      // The word: faint constellation for what is left, warm ink for what
      // the wave has drawn.
      for (let i = 0; i < this.pwPoints.length; i++) {
        const p = this.pwPoints[i];
        if (p.done) {
          context.fillStyle = "rgba(226, 180, 126, 0.85)";
          context.fillRect(p.x - 1, p.y - 1, 2.2, 2.2);
        } else {
          context.fillStyle = "rgba(140, 150, 175, 0.06)";
          context.fillRect(p.x, p.y, 1.3, 1.3);
        }
      }

      // Rig and bobs.
      context.strokeStyle = "rgba(150, 158, 178, 0.3)";
      context.lineWidth = 1.4;
      context.beginPath();
      context.moveTo(startX - 18, pivotY);
      context.lineTo(startX + spread + 18, pivotY);
      context.stroke();
      const midIndex = Math.floor(count / 2);
      for (let i = 0; i < count; i++) {
        const bob = this.pwBob[i];
        const drift = 1 + this.pwPhase * 0 + bob.t * 0.06;
        const angle =
          (reducedMotion ? 0.12 : 0.34) *
          Math.sin(Math.PI * (17 + i * 0.9) * beatPeriod * drift + bob.phase * 0.02);
        const px = startX + gap * i;
        const bx = px + Math.sin(angle) * len;
        const by = pivotY + Math.cos(angle) * len;
        context.strokeStyle = "rgba(150, 158, 178, 0.2)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(px, pivotY);
        context.lineTo(bx, by);
        context.stroke();
        context.fillStyle = i === midIndex ? "#e2b47e" : "rgba(200, 206, 220, 0.85)";
        context.beginPath();
        context.arc(bx, by, i === midIndex ? 3.4 : 2.6, 0, TAU);
        context.fill();
      }
    }

    drawWatershed(time) {
      const { context, width, height } = this;
      context.fillStyle = "#0a0f0e";
      context.fillRect(0, 0, width, height);
      context.imageSmoothingEnabled = true;
      context.drawImage(this.wsCanvas, 0, 0, width, height);

      const outletX = this.wsOutlet.x * width;
      const outletY = this.wsOutlet.y * height;
      const pulse = reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(time * 0.8);
      const glow = context.createRadialGradient(
        outletX,
        outletY,
        0,
        outletX,
        outletY,
        width * 0.16,
      );
      glow.addColorStop(0, "rgba(126, 202, 190, " + (0.13 + pulse * 0.12) + ")");
      glow.addColorStop(1, "rgba(126, 202, 190, 0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);

      const drift = reducedMotion ? 2.4 : time * 0.9;
      context.strokeStyle = "rgba(196, 217, 207, 0.1)";
      context.lineWidth = 1;
      context.beginPath();
      for (const drop of this.wsRain) {
        const y = ((drop.y + drift * drop.speed) % 1) * (height + 30) - 15;
        const x = ((drop.x + drift * drop.speed * 0.12) % 1) * width;
        context.moveTo(x, y);
        context.lineTo(x + drop.length * 0.25, y + drop.length);
      }
      context.stroke();
    }

    makeShortwave() {
      this.swFloor = new Array(96).fill(0.06);
      this.swStations = [0.064, 0.18, 0.357, 0.576, 0.825];
      this.swPhase = randomAt(1, 90) * TAU;
    }

    drawShortwave(time) {
      const { context, width, height } = this;
      const night = 0.5 + 0.5 * Math.sin(time * 0.05 + this.swPhase);
      const bg = context.createLinearGradient(0, 0, 0, height);
      bg.addColorStop(0, night > 0.5 ? "#05060b" : "#0b0e15");
      bg.addColorStop(1, "#030408");
      context.fillStyle = bg;
      context.fillRect(0, 0, width, height);

      if (night > 0.5) {
        for (let i = 0; i < 14; i++) {
          const twinkle = reducedMotion
            ? 0.7
            : 0.6 + 0.4 * Math.sin(time * 0.6 + i * 1.7);
          context.fillStyle =
            "rgba(214, 224, 240, " + (0.32 * night * twinkle).toFixed(3) + ")";
          context.fillRect(
            randomAt(i, 91) * width,
            randomAt(i, 92) * height * 0.5,
            1,
            1,
          );
        }
      }

      for (let i = 0; i < this.swFloor.length; i++) {
        this.swFloor[i] = clamp(
          this.swFloor[i] + (Math.random() - 0.5) * 0.02,
          0.02,
          0.16,
        );
      }

      const baseY = height - 8;
      const scale = height - 16;
      context.beginPath();
      context.moveTo(0, baseY);
      for (let i = 0; i < this.swFloor.length; i++) {
        const x = i / (this.swFloor.length - 1);
        let level = this.swFloor[i];
        for (const s of this.swStations) {
          const d = x - s;
          level += Math.exp(-(d * d) / 0.0006) * (0.3 + 0.55 * night) * 0.7;
        }
        context.lineTo(x * width, baseY - clamp(level, 0, 1) * scale);
      }
      context.lineTo(width, baseY);
      context.closePath();
      const fill = context.createLinearGradient(0, 0, 0, baseY);
      fill.addColorStop(0, "rgba(232, 160, 92, 0.32)");
      fill.addColorStop(1, "rgba(232, 160, 92, 0.03)");
      context.fillStyle = fill;
      context.fill();
      context.strokeStyle = "rgba(232, 160, 92, 0.7)";
      context.lineWidth = 1;
      context.stroke();

      const nx = (0.5 + 0.44 * Math.sin(time * 0.09 + this.swPhase)) * width;
      context.strokeStyle = "rgba(255, 217, 160, 0.85)";
      context.lineWidth = 1.2;
      context.beginPath();
      context.moveTo(nx, 5);
      context.lineTo(nx, baseY);
      context.stroke();
      context.fillStyle = "rgba(255, 217, 160, 0.9)";
      context.beginPath();
      context.moveTo(nx - 3.5, 2);
      context.lineTo(nx + 3.5, 2);
      context.lineTo(nx, 7);
      context.closePath();
      context.fill();

      const cx = width - 14;
      const cy = 14;
      if (night > 0.5) {
        context.fillStyle = "rgba(214, 224, 240, 0.8)";
        context.beginPath();
        context.arc(cx, cy, 4.5, 0, TAU);
        context.fill();
        context.fillStyle = "#05060b";
        context.beginPath();
        context.arc(cx - 2.8, cy - 1.5, 4, 0, TAU);
        context.fill();
      } else {
        context.fillStyle = "rgba(232, 160, 92, 0.85)";
        context.beginPath();
        context.arc(cx, cy, 4.5, 0, TAU);
        context.fill();
      }
    }

    drawAquarium(time) {
      const { context, width, height } = this;
      const water = context.createLinearGradient(0, 0, 0, height);
      water.addColorStop(0, "#0b3442");
      water.addColorStop(0.55, "#082431");
      water.addColorStop(1, "#03131d");
      context.fillStyle = water;
      context.fillRect(0, 0, width, height);

      const layers = 10;
      const experts = 9;
      context.save();
      context.globalCompositeOperation = "lighter";
      for (let layer = 0; layer < layers; layer += 1) {
        const x = width * (0.09 + (layer / (layers - 1)) * 0.82);
        context.strokeStyle = "rgba(125, 221, 225, 0.08)";
        context.lineWidth = 1;
        context.beginPath();
        context.moveTo(x, height * 0.15);
        context.lineTo(x, height * 0.84);
        context.stroke();
        for (let expert = 0; expert < experts; expert += 1) {
          const y = height * (0.2 + (expert / (experts - 1)) * 0.58);
          const routed = (expert + layer * 3) % experts === Math.floor((time * 0.7 + layer) % experts);
          const cached = expert < 2 + (layer % 3);
          if (cached) {
            context.strokeStyle = "rgba(125, 221, 225, 0.42)";
            context.beginPath();
            context.arc(x, y, 6, 0, TAU);
            context.stroke();
          }
          if (routed) {
            const glow = context.createRadialGradient(x, y, 0, x, y, 22);
            glow.addColorStop(0, "rgba(184, 239, 135, 0.65)");
            glow.addColorStop(1, "rgba(184, 239, 135, 0)");
            context.fillStyle = glow;
            context.beginPath();
            context.arc(x, y, 22, 0, TAU);
            context.fill();
          }
          context.fillStyle = routed ? "rgba(198, 244, 153, 0.92)" : "rgba(116, 176, 164, 0.4)";
          context.beginPath();
          context.arc(x, y, routed ? 4.2 : 2.6, 0, TAU);
          context.fill();
        }
      }

      for (let token = 0; token < 7; token += 1) {
        const progress = (time * (0.055 + token * 0.002) + token * 0.17) % 1;
        const x = width * (0.035 + progress * 0.93);
        const y = height * (0.32 + token * 0.057 + Math.sin(time * 1.2 + token) * 0.045);
        const tail = width * 0.045;
        const trail = context.createLinearGradient(x - tail, y, x, y);
        trail.addColorStop(0, "rgba(255, 155, 114, 0)");
        trail.addColorStop(1, "rgba(255, 174, 133, 0.82)");
        context.strokeStyle = trail;
        context.lineWidth = 1.8;
        context.beginPath();
        context.moveTo(x - tail, y);
        context.lineTo(x, y);
        context.stroke();
        context.shadowColor = "rgba(255, 155, 114, 0.9)";
        context.shadowBlur = 12;
        context.fillStyle = "#ffb089";
        context.beginPath();
        context.ellipse(x, y, 4.5, 2.5, 0, 0, TAU);
        context.fill();
        context.shadowBlur = 0;
      }
      context.restore();

      context.fillStyle = "rgba(22, 54, 54, 0.55)";
      context.beginPath();
      context.moveTo(0, height);
      for (let x = 0; x <= width; x += 20) {
        context.lineTo(x, height * (0.92 + randomAt(Math.round(x / 20), 99) * 0.04));
      }
      context.lineTo(width, height);
      context.closePath();
      context.fill();
    }

    drawBabble(time) {
      const { context, width, height } = this;
      context.fillStyle = "#dce8e4";
      context.fillRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height * 0.72;
      context.strokeStyle = "#cfdeda";
      context.lineWidth = 2;
      for (let r = height * 0.14; r < height * 0.7; r += height * 0.16) {
        context.beginPath();
        context.arc(cx, cy, r, 0, Math.PI * 2);
        context.stroke();
      }
      context.fillStyle = "#2e4643";
      context.beginPath();
      context.arc(cx, cy, height * 0.045, 0, Math.PI * 2);
      context.fill();
      const lens = [height * 0.3, height * 0.22];
      let x = cx;
      let y = cy;
      let angle = -Math.PI / 2;
      let px = x;
      let py = y;
      lens.forEach((len, index) => {
        angle +=
          Math.sin(time * (1.3 + index * 0.7) + index * 2.1) *
          (0.55 - index * 0.15);
        const nx = x + Math.cos(angle) * len;
        const ny = y + Math.sin(angle) * len;
        context.strokeStyle = "#e8623d";
        context.lineWidth = height * (0.075 - index * 0.02);
        context.lineCap = "round";
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(nx, ny);
        context.stroke();
        px = x;
        py = y;
        x = nx;
        y = ny;
      });
      const gaze = Math.atan2(y - py, x - px);
      context.fillStyle = "#ffffff";
      context.beginPath();
      context.arc(x, y, height * 0.055, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "#2e4643";
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = "#2e4643";
      context.beginPath();
      context.arc(
        x + Math.cos(gaze) * height * 0.02,
        y + Math.sin(gaze) * height * 0.02,
        height * 0.024,
        0,
        Math.PI * 2,
      );
      context.fill();
    }

    makeBrain() {
      // The real Clifford attractor from ascii-brain, pre-rendered as ASCII
      // layers for each specimen so the frame loop only crossfades images.
      const ramp = " .:-=+*#%@";
      const specimens = [
        [-1.7, 1.8, -1.9, -0.4], // cortex
        [-1.4, 1.6, 1.0, 0.7], // jellyfish
        [1.6, -0.6, -1.2, 1.6], // moth
        [-1.8, -2.0, -0.5, -0.9], // vortex
        [-1.7, 1.3, -0.1, -1.2], // ribbon
        [1.5, -1.8, 1.6, 0.9], // orchid
      ];
      const cols = clamp(Math.round(this.width / 8), 60, 120);
      const rows = clamp(Math.round(this.height / 13), 26, 46);
      const cellWidth = this.width / cols;
      const cellHeight = this.height / rows;
      const lo = -2.4;
      const span = 4.8;
      const iters = cols * rows * 50;
      this.brainFrames = specimens.map(([a, b, c, d]) => {
        const grid = new Float32Array(cols * rows);
        let x = 0;
        let y = 0;
        for (let i = 0; i < iters; i++) {
          const nx = Math.sin(a * y) + c * Math.cos(a * x);
          y = Math.sin(b * x) + d * Math.cos(b * y);
          x = nx;
          const px = Math.floor(((x - lo) / span) * (cols - 1));
          const py = Math.floor(((y - lo) / span) * (rows - 1));
          if (px >= 0 && px < cols && py >= 0 && py < rows) {
            grid[py * cols + px]++;
          }
        }
        let peak = 1;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] > peak) peak = grid[i];
        }
        const layer = document.createElement("canvas");
        layer.width = Math.max(1, Math.round(this.width * this.dpr));
        layer.height = Math.max(1, Math.round(this.height * this.dpr));
        const ink = layer.getContext("2d");
        ink.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        ink.font = cellHeight * 0.95 + "px ui-monospace, Menlo, monospace";
        ink.textBaseline = "top";
        for (let row = 0; row < rows; row++) {
          for (let col = 0; col < cols; col++) {
            const v = grid[row * cols + col];
            if (!v) continue;
            const heat = Math.pow(v / peak, 0.42);
            const glyph =
              ramp[Math.min(ramp.length - 1, Math.floor(heat * (ramp.length - 1)))];
            ink.fillStyle =
              heat > 0.72
                ? "rgba(225, 159, 124, " + (0.5 + heat * 0.5) + ")"
                : "rgba(235, 226, 216, " + (0.12 + heat * 0.7) + ")";
            ink.fillText(glyph, col * cellWidth, row * cellHeight);
          }
        }
        return layer;
      });
    }

    drawBrain(time) {
      const context = this.context;
      const backdrop = context.createLinearGradient(0, 0, 0, this.height);
      backdrop.addColorStop(0, "#0d0f13");
      backdrop.addColorStop(1, "#07080b");
      context.fillStyle = backdrop;
      context.fillRect(0, 0, this.width, this.height);
      if (!this.brainFrames || !this.brainFrames.length) return;

      // hold each specimen, then crossfade to the next
      const count = this.brainFrames.length;
      const cycle = (time * 0.14) % count;
      const index = Math.floor(cycle);
      const next = (index + 1) % count;
      const blend = smoothstep(clamp((cycle - index - 0.8) / 0.2, 0, 1));
      const flicker =
        0.93 + Math.sin(time * 9.3) * 0.02 + Math.sin(time * 23.7) * 0.012;

      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.globalAlpha = (1 - blend) * flicker;
      context.drawImage(this.brainFrames[index], 0, 0);
      if (blend > 0) {
        context.globalAlpha = blend * flicker;
        context.drawImage(this.brainFrames[next], 0, 0);
      }
      context.restore();

      // a slow phosphor scanline drifting down the tube
      const scanY = ((time * 11) % (this.height + 60)) - 30;
      const scan = context.createLinearGradient(0, scanY - 16, 0, scanY + 16);
      scan.addColorStop(0, "rgba(225, 159, 124, 0)");
      scan.addColorStop(0.5, "rgba(225, 159, 124, 0.045)");
      scan.addColorStop(1, "rgba(225, 159, 124, 0)");
      context.fillStyle = scan;
      context.fillRect(0, scanY - 16, this.width, 32);
    }

    makeStorybook() {
      // Word widths per line, deterministic so every visit writes the same page.
      this.storyLines = [];
      for (let line = 0; line < 7; line++) {
        const words = [];
        let used = line === 0 ? 0.16 : 0; // first line leaves room for the drop cap
        while (used < 0.92) {
          const w = 0.05 + randomAt(line * 37 + words.length, 11) * 0.13;
          if (used + w > 0.96) break;
          words.push({ x: used, w });
          used += w + 0.025;
        }
        this.storyLines.push(words);
      }
      this.storyTotal = this.storyLines.reduce((n, l) => n + l.length, 0);
    }
    drawStorybook(time) {
      const context = this.context;
      const w = this.width;
      const h = this.height;

      const sky = context.createRadialGradient(w * 0.5, -h * 0.2, h * 0.1, w * 0.5, h * 0.5, h * 1.2);
      sky.addColorStop(0, "#191430");
      sky.addColorStop(0.55, "#0e0b1d");
      sky.addColorStop(1, "#080711");
      context.fillStyle = sky;
      context.fillRect(0, 0, w, h);

      for (let i = 0; i < 14; i++) {
        const sx = randomAt(i, 21) * w;
        const sy = randomAt(i, 22) * h * 0.4;
        const tw = 0.4 + 0.6 * Math.sin(time * 0.7 + i * 1.7) ** 2;
        context.fillStyle = `rgba(240, 238, 255, ${0.25 * tw})`;
        context.fillRect(sx, sy, 1.2, 1.2);
      }

      const pw = w * 0.56;
      const ph = h * 0.74;
      const px = (w - pw) / 2;
      const py = h * 0.14;

      context.save();
      context.shadowColor = "rgba(0, 0, 0, 0.55)";
      context.shadowBlur = 24;
      context.shadowOffsetY = 10;
      const paper = context.createLinearGradient(px, py, px, py + ph);
      paper.addColorStop(0, "#f7f0df");
      paper.addColorStop(1, "#e7dcc4");
      context.fillStyle = paper;
      context.beginPath();
      context.roundRect(px, py, pw, ph, 4);
      context.fill();
      context.restore();

      // The page writes itself over ~9s, rests, then turns.
      const cycle = 12;
      const t = (time % cycle) / cycle;
      const writing = Math.min(1, t / 0.75);
      const written = Math.floor(writing * this.storyTotal);
      const fade = t > 0.92 ? (t - 0.92) / 0.08 : 0;

      context.save();
      context.globalAlpha = 1 - fade;

      // drop cap
      context.fillStyle = "#8a4a18";
      const capSize = ph * 0.13;
      context.fillRect(px + pw * 0.07, py + ph * 0.08, capSize * 0.8, capSize);

      let index = 0;
      const lineGap = ph * 0.105;
      for (let line = 0; line < this.storyLines.length; line++) {
        const ly = py + ph * 0.12 + line * lineGap;
        for (const word of this.storyLines[line]) {
          if (index >= written) break;
          const isHead = index === written - 1 && writing < 1;
          context.fillStyle = isHead ? "rgba(232, 160, 76, 0.95)" : "rgba(51, 40, 28, 0.72)";
          if (isHead) {
            context.shadowColor = "rgba(232, 160, 76, 0.8)";
            context.shadowBlur = 8;
          }
          context.fillRect(px + pw * (0.07 + word.x * 0.86), ly, pw * word.w * 0.86, Math.max(1.5, ph * 0.022));
          context.shadowBlur = 0;
          index++;
        }
      }
      context.restore();
    }
    makeLean() {
      this.leanBirds = [];
      const count = 90;
      for (let i = 0; i < count; i++) {
        this.leanBirds.push({
          x: Math.random(),
          y: Math.random(),
          phase: Math.random() * Math.PI * 2,
        });
      }
      this.leanBell = { x: 0.72, y: 0.36 };
    }

    drawLean(time) {
      const context = this.context;
      context.fillStyle = "#070a10";
      context.fillRect(0, 0, this.width, this.height);

      // the mood breathes: alpha swings from habit to lean and back
      const alpha = 0.5 + 0.5 * Math.sin(time * 0.45);
      const sweep = time * 0.22;
      const bx = this.leanBell.x * this.width;
      const by = this.leanBell.y * this.height;

      const glow = context.createRadialGradient(bx, by, 1, bx, by, 26);
      glow.addColorStop(0, "rgba(232, 193, 90, 0.85)");
      glow.addColorStop(1, "rgba(232, 193, 90, 0)");
      context.fillStyle = glow;
      context.beginPath();
      context.arc(bx, by, 26, 0, Math.PI * 2);
      context.fill();

      for (const bird of this.leanBirds) {
        const px = bird.x * this.width;
        const py = bird.y * this.height;
        const gx = bx - px;
        const gy = by - py;
        const gd = Math.hypot(gx, gy) || 1;
        const seekX = gx / gd;
        const seekY = gy / gd;
        const dashX = Math.cos(sweep + bird.phase * 0.12);
        const dashY = Math.sin(sweep + bird.phase * 0.12);
        const vx = seekX * (1 - alpha) + dashX * alpha;
        const vy = seekY * (1 - alpha) + dashY * alpha;
        bird.x += vx * 0.0022;
        bird.y += vy * 0.0022;
        if (bird.x < -0.02) bird.x += 1.04;
        if (bird.x > 1.02) bird.x -= 1.04;
        if (bird.y < -0.02) bird.y += 1.04;
        if (bird.y > 1.02) bird.y -= 1.04;
        const leaning = alpha > 0.5;
        context.fillStyle = leaning
          ? "rgba(232, 90, 155, 0.85)"
          : "rgba(232, 193, 90, 0.85)";
        context.fillRect(px - 1, py - 1, 2, 2);
      }
    }

    makeAfteryou() {
      this.afterTrail = [];
      this.afterForecasts = [];
      this.afterPops = [];
    }

    drawAfteryou(time) {
      const context = this.context;
      context.fillStyle = "#12100c";
      context.fillRect(0, 0, this.width, this.height);

      context.fillStyle = "#221d15";
      const grid = 24;
      for (let x = grid / 2; x < this.width; x += grid) {
        for (let y = grid / 2; y < this.height; y += grid) {
          context.fillRect(x - 0.5, y - 0.5, 1, 1);
        }
      }

      // The hand's path is a wandering circle. It is analytic, so the ghost
      // is simply the path 0.8s ahead - the piece's net earns that for free.
      const path = (t) => {
        const cx = 0.5 + 0.07 * Math.sin(t * 0.21);
        const cy = 0.5 + 0.06 * Math.cos(t * 0.17);
        const r = 0.28 + 0.05 * Math.sin(t * 0.31);
        return {
          x: (cx + r * Math.cos(t * 1.1)) * this.width,
          y: (cy + r * 0.8 * Math.sin(t * 1.1)) * this.height,
        };
      };

      const hand = path(time);
      const ghost = path(time + 0.8);

      this.afterTrail.push({ x: hand.x, y: hand.y });
      if (this.afterTrail.length > 60) this.afterTrail.shift();

      if (this.afterTrail.length > 1) {
        context.lineCap = "round";
        for (let i = 1; i < this.afterTrail.length; i++) {
          const f = i / this.afterTrail.length;
          context.strokeStyle = `rgba(240, 233, 220, ${0.14 * f * f})`;
          context.lineWidth = 1 + 1.6 * f;
          context.beginPath();
          context.moveTo(this.afterTrail[i - 1].x, this.afterTrail[i - 1].y);
          context.lineTo(this.afterTrail[i].x, this.afterTrail[i].y);
          context.stroke();
        }
      }

      // A forecast is confirmed when the hand arrives where the ghost was
      // pointing 0.8s earlier. The path is exact, so the ghost is always
      // right - the preview shows the piece's happy state.
      this.afterForecasts.push({ x: ghost.x, y: ghost.y, due: time + 0.8 });
      if (this.afterForecasts.length > 40) this.afterForecasts.shift();
      const live = [];
      for (const forecast of this.afterForecasts) {
        if (forecast.due > time) {
          live.push(forecast);
        } else if (Math.hypot(hand.x - forecast.x, hand.y - forecast.y) < 14) {
          this.afterPops.push({ x: forecast.x, y: forecast.y, born: time });
        }
      }
      this.afterForecasts = live;
      if (this.afterPops.length > 6) this.afterPops.shift();
      this.afterPops = this.afterPops.filter((p) => time - p.born < 0.5);

      for (const p of this.afterPops) {
        const f = (time - p.born) / 0.5;
        context.strokeStyle = `rgba(232, 161, 61, ${0.5 * (1 - f)})`;
        context.lineWidth = 1.5;
        context.beginPath();
        context.arc(p.x, p.y, 7 + 20 * f, 0, Math.PI * 2);
        context.stroke();
      }

      context.strokeStyle = "rgba(232, 161, 61, 0.22)";
      context.lineWidth = 1;
      context.setLineDash([3, 5]);
      context.beginPath();
      context.moveTo(hand.x, hand.y);
      context.lineTo(ghost.x, ghost.y);
      context.stroke();
      context.setLineDash([]);

      context.strokeStyle = "#e8a13d";
      context.lineWidth = 1.5;
      context.beginPath();
      context.arc(ghost.x, ghost.y, 6, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = "rgba(232, 161, 61, 0.14)";
      context.fill();

      context.fillStyle = "#f0e9dc";
      context.beginPath();
      context.arc(hand.x, hand.y, 3, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "rgba(240, 233, 220, 0.25)";
      context.lineWidth = 1;
      context.beginPath();
      context.arc(hand.x, hand.y, 7, 0, Math.PI * 2);
      context.stroke();
    }

    makeRounds() {
      this.roundSteps = 16;
      this.roundRings = 7;
      // The same wandering phrase the instrument seeds itself with.
      this.roundNotes = [
        [0, 3],
        [3, 5],
        [4, 4],
        [6, 6],
        [8, 3],
        [11, 1],
        [12, 2],
        [14, 4],
      ];
      this.roundVoices = [
        { delay: 0, shift: 0, hue: 38, gain: 1 },
        { delay: 4, shift: 0, hue: 189, gain: 0.7 },
        { delay: 8, shift: 2, hue: 151, gain: 0.55 },
        { delay: 2, shift: -3, hue: 284, gain: 0.46 },
      ];
    }

    drawRounds(time) {
      const context = this.context;
      const cx = this.width / 2;
      const cy = this.height / 2;
      const outer = Math.min(this.width, this.height) * 0.4;
      const inner = outer * 0.3;
      const gap = (outer - inner) / this.roundRings;
      const steps = this.roundSteps;

      const sky = context.createRadialGradient(cx, cy, inner * 0.2, cx, cy, outer * 1.8);
      sky.addColorStop(0, "#141a2b");
      sky.addColorStop(0.6, "#0b0f1e");
      sky.addColorStop(1, "#070912");
      context.fillStyle = sky;
      context.fillRect(0, 0, this.width, this.height);

      // one turn every six seconds
      const head = ((time * steps) / 6) % steps;
      const at = (step, ring) => {
        const angle = (step / steps) * TAU - Math.PI / 2;
        const radius = inner + (ring + 0.5) * gap;
        return {
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius,
        };
      };

      context.save();
      context.globalCompositeOperation = "lighter";

      context.strokeStyle = "rgba(150, 178, 226, 0.06)";
      context.lineWidth = 1;
      for (let ring = 0; ring <= this.roundRings; ring++) {
        context.beginPath();
        context.arc(cx, cy, inner + ring * gap, 0, TAU);
        context.stroke();
      }
      for (let step = 0; step < steps; step += 4) {
        const angle = (step / steps) * TAU - Math.PI / 2;
        context.strokeStyle = "rgba(160, 188, 236, 0.1)";
        context.beginPath();
        context.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
        context.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
        context.stroke();
      }

      for (const note of this.roundNotes) {
        let glow = 0;
        let hue = 38;
        for (const voice of this.roundVoices) {
          // how long since this voice last passed this note
          let since = head - (note[0] + voice.delay);
          since = ((since % steps) + steps) % steps;
          const age = (since * 6) / steps;
          if (age > 1.4) continue;
          const strength = (1 - age / 1.4) * voice.gain;
          if (strength > glow) {
            glow = strength;
            hue = voice.hue;
          }
        }
        const point = at(note[0], note[1]);
        const size = gap * 0.3;
        context.fillStyle =
          "hsla(" + hue + ", " + (58 + glow * 34) + "%, " + (62 + glow * 26) + "%, " + (0.5 + glow * 0.5) + ")";
        context.beginPath();
        context.arc(point.x, point.y, size * (0.66 + glow * 0.5), 0, TAU);
        context.fill();

        if (glow > 0.02) {
          const halo = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, size * 3.6);
          halo.addColorStop(0, "hsla(" + hue + ", 88%, 72%, " + glow * 0.4 + ")");
          halo.addColorStop(1, "hsla(0, 0%, 0%, 0)");
          context.fillStyle = halo;
          context.beginPath();
          context.arc(point.x, point.y, size * 3.6, 0, TAU);
          context.fill();

          context.strokeStyle = "hsla(" + hue + ", 84%, 70%, " + glow * 0.3 + ")";
          context.lineWidth = 1.2;
          context.beginPath();
          context.arc(point.x, point.y, size + (1 - glow) * gap * 2.4, 0, TAU);
          context.stroke();
        }
      }

      // each voice reading its own part of the one phrase
      this.roundVoices.forEach((voice, index) => {
        const angle = (((head - voice.delay) / steps) % 1) * TAU - Math.PI / 2;
        context.strokeStyle = "hsla(" + voice.hue + ", 78%, 66%, " + (index === 0 ? 0.5 : 0.24) + ")";
        context.lineWidth = index === 0 ? 1.8 : 1.1;
        context.beginPath();
        context.moveTo(cx + Math.cos(angle) * (outer + 3), cy + Math.sin(angle) * (outer + 3));
        context.lineTo(
          cx + Math.cos(angle) * (outer + 11 + index * 3),
          cy + Math.sin(angle) * (outer + 11 + index * 3),
        );
        context.stroke();
      });

      const headAngle = (head / steps) * TAU - Math.PI / 2;
      const sweep = context.createLinearGradient(
        cx,
        cy,
        cx + Math.cos(headAngle) * outer,
        cy + Math.sin(headAngle) * outer,
      );
      sweep.addColorStop(0, "hsla(38, 90%, 70%, 0)");
      sweep.addColorStop(1, "hsla(38, 92%, 72%, 0.45)");
      context.strokeStyle = sweep;
      context.lineWidth = 1.8;
      context.beginPath();
      context.moveTo(cx + Math.cos(headAngle) * inner * 0.7, cy + Math.sin(headAngle) * inner * 0.7);
      context.lineTo(cx + Math.cos(headAngle) * (outer + 3), cy + Math.sin(headAngle) * (outer + 3));
      context.stroke();

      context.restore();

      context.fillStyle = "rgba(7, 9, 18, 0.9)";
      context.beginPath();
      context.arc(cx, cy, inner * 0.72, 0, TAU);
      context.fill();
      context.strokeStyle = "rgba(160, 188, 236, 0.14)";
      context.lineWidth = 1;
      context.stroke();
    }

    makeSeasons() {
      const count = clamp(
        Math.round((this.width * this.height) / 700),
        380,
        900,
      );
      this.points = Array.from({ length: count }, (_, index) => {
        const roll = randomAt(index, 50);
        let zone = "sky";
        let x = randomAt(index, 51);
        let y = randomAt(index, 52);
        if (roll < 0.52) {
          zone = "canopy";
          const angle = randomAt(index, 53) * TAU;
          const radius = Math.sqrt(randomAt(index, 54));
          x = 0.52 + Math.cos(angle) * radius * 0.17;
          y = 0.36 + Math.sin(angle) * radius * 0.12;
        } else if (roll < 0.8) {
          zone = "ground";
          y = 0.64 + y * 0.36;
        } else {
          y = y * 0.64;
        }
        return {
          zone,
          x,
          y,
          size: 2 + randomAt(index, 55) * 3.2,
          phase: randomAt(index, 56) * TAU,
          tone: randomAt(index, 57),
        };
      });
    }

    drawSeasons(time) {
      const context = this.context;
      // palettes: winter, spring, summer, autumn — rgb triplets per zone
      const SKY = [
        [178, 186, 196],
        [166, 204, 222],
        [150, 195, 226],
        [206, 178, 142],
      ];
      const GROUND = [
        [222, 226, 232],
        [98, 164, 82],
        [158, 158, 62],
        [196, 138, 62],
      ];
      const CANOPY = [
        [72, 76, 88],
        [112, 178, 92],
        [58, 122, 64],
        [198, 104, 46],
      ];
      const DENSITY = [0.3, 0.95, 1, 0.9];
      const cycle = (time * 0.16) % 4;
      const k = Math.floor(cycle) % 4;
      const next = (k + 1) % 4;
      const blend = smoothstep(cycle - Math.floor(cycle));
      const mixChannel = (a, b, channel) =>
        Math.round(lerp(a[channel], b[channel], blend));
      const zoneColor = (palette) => [
        mixChannel(palette[k], palette[next], 0),
        mixChannel(palette[k], palette[next], 1),
        mixChannel(palette[k], palette[next], 2),
      ];
      const sky = zoneColor(SKY);
      const ground = zoneColor(GROUND);
      const canopy = zoneColor(CANOPY);
      const density = lerp(DENSITY[k], DENSITY[next], blend);

      const wash = context.createLinearGradient(0, 0, 0, this.height);
      wash.addColorStop(
        0,
        "rgb(" +
          sky[0] * 0.62 +
          "," +
          sky[1] * 0.64 +
          "," +
          sky[2] * 0.68 +
          ")",
      );
      wash.addColorStop(
        0.62,
        "rgb(" + sky[0] * 0.44 + "," + sky[1] * 0.46 + "," + sky[2] * 0.5 + ")",
      );
      wash.addColorStop(
        0.64,
        "rgb(" +
          ground[0] * 0.42 +
          "," +
          ground[1] * 0.46 +
          "," +
          ground[2] * 0.36 +
          ")",
      );
      wash.addColorStop(
        1,
        "rgb(" +
          ground[0] * 0.22 +
          "," +
          ground[1] * 0.24 +
          "," +
          ground[2] * 0.18 +
          ")",
      );
      context.fillStyle = wash;
      context.fillRect(0, 0, this.width, this.height);

      // trunk — a few dark strokes, steady through every climate
      context.strokeStyle = "rgba(38, 30, 24, 0.9)";
      context.lineCap = "round";
      const baseX = 0.52 * this.width;
      const baseY = 0.68 * this.height;
      const crownY = 0.42 * this.height;
      context.lineWidth = Math.max(2.5, this.width * 0.011);
      context.beginPath();
      context.moveTo(baseX, baseY);
      context.quadraticCurveTo(
        baseX - this.width * 0.012,
        (baseY + crownY) / 2,
        baseX,
        crownY,
      );
      context.moveTo(baseX, crownY + this.height * 0.05);
      context.lineTo(baseX - this.width * 0.07, crownY - this.height * 0.03);
      context.moveTo(baseX, crownY + this.height * 0.04);
      context.lineTo(baseX + this.width * 0.08, crownY - this.height * 0.04);
      context.stroke();
      context.lineWidth = Math.max(1.5, this.width * 0.006);
      context.beginPath();
      context.moveTo(baseX, crownY + this.height * 0.09);
      context.lineTo(baseX - this.width * 0.045, crownY - this.height * 0.075);
      context.moveTo(baseX, crownY + this.height * 0.02);
      context.lineTo(baseX + this.width * 0.035, crownY - this.height * 0.085);
      context.moveTo(baseX - this.width * 0.04, crownY + this.height * 0.006);
      context.lineTo(baseX - this.width * 0.085, crownY - this.height * 0.055);
      context.stroke();

      for (const point of this.points) {
        const boil = Math.sin(time * 0.9 + point.phase) * 0.0035;
        const x = (point.x + boil) * this.width;
        const y =
          (point.y + Math.cos(time * 0.7 + point.phase * 1.6) * 0.0028) *
          this.height;
        let color = sky;
        let alpha = 0.22 + point.tone * 0.26;
        if (point.zone === "ground") {
          color = ground;
          alpha = 0.32 + point.tone * 0.4;
        } else if (point.zone === "canopy") {
          if (point.tone > density) continue;
          color = canopy;
          alpha = 0.5 + point.tone * 0.42;
        }
        const shade = 0.82 + point.tone * 0.36;
        context.fillStyle =
          "rgba(" +
          Math.round(color[0] * shade) +
          "," +
          Math.round(color[1] * shade) +
          "," +
          Math.round(color[2] * shade) +
          "," +
          alpha +
          ")";
        context.fillRect(x, y, point.size, point.size);
      }
    }

    makePhotophore() {
      const count = clamp(
        Math.round((this.width * this.height) / 620),
        420,
        980,
      );
      this.points = Array.from({ length: count }, (_, index) => ({
        x: randomAt(index, 40),
        y: randomAt(index, 41),
        size: 0.6 + randomAt(index, 42) * 1.3,
        phase: randomAt(index, 43) * TAU,
        jitter: 0.35 + randomAt(index, 44) * 0.85,
      }));
    }

    drawPhotophore(time) {
      const context = this.context;
      const deep = context.createLinearGradient(0, 0, 0, this.height);
      deep.addColorStop(0, "#04121b");
      deep.addColorStop(0.6, "#03212b");
      deep.addColorStop(1, "#020a10");
      context.fillStyle = deep;
      context.fillRect(0, 0, this.width, this.height);

      // invisible field the motes can feel: two drifting warm-cool orbs,
      // one dark wandering jelly, one slow comet
      const orbs = [
        {
          x: 0.32 + Math.sin(time * 0.09) * 0.14,
          y: 0.38 + Math.cos(time * 0.07) * 0.12,
          r: 0.34,
          hue: 172,
        },
        {
          x: 0.71 + Math.sin(time * 0.06 + 2.1) * 0.12,
          y: 0.6 + Math.cos(time * 0.08 + 1.2) * 0.13,
          r: 0.3,
          hue: 196,
        },
      ];
      const jelly = {
        x: 0.5 + Math.sin(time * 0.045 + 4.2) * 0.3,
        y: 0.42 + Math.cos(time * 0.035 + 0.8) * 0.2,
        r: 0.17,
      };
      const cometCycle = (time % 11) / 11;
      const comet = {
        x: -0.1 + cometCycle * 1.2,
        y: 0.3 + Math.sin(cometCycle * 5.2) * 0.14,
        on: cometCycle > 0.02 && cometCycle < 0.98,
      };

      context.globalCompositeOperation = "lighter";
      const aspect = this.width / Math.max(this.height, 1);
      for (const point of this.points) {
        const jx =
          point.x + Math.sin(time * 0.5 * point.jitter + point.phase) * 0.004;
        const jy =
          point.y +
          Math.cos(time * 0.42 * point.jitter + point.phase * 1.7) * 0.004;

        let light = 0.05;
        let hue = 188;
        for (const orb of orbs) {
          const dx = (jx - orb.x) * aspect;
          const dy = jy - orb.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          const glow = Math.max(0, 1 - d / orb.r);
          if (glow > 0) {
            light += glow * glow * 0.85;
            hue = lerp(hue, orb.hue, glow);
          }
        }
        {
          const dx = (jx - jelly.x) * aspect;
          const dy = jy - jelly.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          const shadow = Math.max(0, 1 - d / jelly.r);
          light *= 1 - shadow * 0.85;
        }
        if (comet.on) {
          const dx = (jx - comet.x) * aspect;
          const dy = jy - comet.y;
          const d = Math.sqrt(dx * dx + dy * dy);
          const spark = Math.max(0, 1 - d / 0.09);
          light += spark * spark * 1.3;
        }
        const twinkle =
          0.75 + Math.sin(time * 1.7 * point.jitter + point.phase) * 0.25;
        const alpha = clamp(light * twinkle, 0.015, 0.95);
        context.fillStyle =
          "hsla(" + hue + ", 62%, " + (52 + light * 22) + "%, " + alpha + ")";
        context.fillRect(
          jx * this.width,
          jy * this.height,
          point.size,
          point.size,
        );
      }
      context.globalCompositeOperation = "source-over";
    }

    drawEchoes(time) {
      const context = this.context;
      const width = this.width;
      const height = this.height;
      const roomX = width * 0.08;
      const roomY = height * 0.09;
      const roomWidth = width * 0.84;
      const roomHeight = height * 0.82;
      const shortest = Math.min(width, height);
      const cycle = (time % 8) / 8;
      const fade = cycle > 0.9 ? 1 - smoothstep((cycle - 0.9) / 0.1) : 1;

      const background = context.createRadialGradient(
        width * 0.5,
        height * 0.45,
        0,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.7,
      );
      background.addColorStop(0, "#242a38");
      background.addColorStop(1, "#0e1119");
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);

      context.fillStyle = "rgba(0, 0, 0, 0.3)";
      context.fillRect(
        roomX + shortest * 0.025,
        roomY + shortest * 0.03,
        roomWidth,
        roomHeight,
      );
      context.fillStyle = "#e7dfd2";
      context.fillRect(roomX, roomY, roomWidth, roomHeight);

      context.strokeStyle = "rgba(20, 23, 31, 0.1)";
      context.lineWidth = 0.7;
      for (let column = 1; column < 12; column++) {
        const x = roomX + (column / 12) * roomWidth;
        context.beginPath();
        context.moveTo(x, roomY);
        context.lineTo(x, roomY + roomHeight);
        context.stroke();
      }
      for (let row = 1; row < 9; row++) {
        const y = roomY + (row / 9) * roomHeight;
        context.beginPath();
        context.moveTo(roomX, y);
        context.lineTo(roomX + roomWidth, y);
        context.stroke();
      }

      const wall = Math.max(8, shortest * 0.047);
      context.fillStyle = "#252b39";
      context.fillRect(roomX, roomY, roomWidth, wall);
      context.fillRect(roomX, roomY + roomHeight - wall, roomWidth, wall);
      context.fillRect(roomX, roomY, wall, roomHeight);
      context.fillRect(roomX + roomWidth - wall, roomY, wall, roomHeight);
      const dividerX = roomX + roomWidth * 0.58;
      context.fillRect(dividerX - wall * 0.5, roomY, wall, roomHeight * 0.43);
      context.fillRect(
        dividerX - wall * 0.5,
        roomY + roomHeight * 0.57,
        wall,
        roomHeight * 0.43,
      );

      const routePoint = (route, progress) => {
        const lengths = [];
        let total = 0;
        for (let index = 1; index < route.length; index++) {
          const dx = route[index].x - route[index - 1].x;
          const dy = route[index].y - route[index - 1].y;
          const length = Math.hypot(dx, dy);
          lengths.push(length);
          total += length;
        }
        let remaining = clamp(progress, 0, 1) * total;
        for (let index = 0; index < lengths.length; index++) {
          if (remaining <= lengths[index]) {
            const amount = lengths[index] ? remaining / lengths[index] : 0;
            return {
              x: lerp(route[index].x, route[index + 1].x, amount),
              y: lerp(route[index].y, route[index + 1].y, amount),
            };
          }
          remaining -= lengths[index];
        }
        return route[route.length - 1];
      };

      const toScreen = (point) => ({
        x: roomX + point.x * roomWidth,
        y: roomY + point.y * roomHeight,
      });

      const colors = ["#f15b40", "#71c7b8", "#fffaf1"];
      this.echoRoutes.forEach((route, routeIndex) => {
        context.save();
        context.beginPath();
        route.forEach((point, pointIndex) => {
          const screen = toScreen(point);
          if (pointIndex === 0) context.moveTo(screen.x, screen.y);
          else context.lineTo(screen.x, screen.y);
        });
        context.setLineDash([
          Math.max(2, shortest * 0.012),
          Math.max(3, shortest * 0.02),
        ]);
        context.strokeStyle = colors[routeIndex];
        context.globalAlpha = routeIndex === 2 ? 0.2 : 0.27;
        context.lineWidth = Math.max(1, shortest * 0.004);
        context.stroke();
        context.restore();
      });

      const drawSwitch = (point, color, active) => {
        const screen = toScreen(point);
        const size = shortest * 0.028;
        context.save();
        context.translate(screen.x, screen.y);
        context.rotate(Math.PI / 4);
        context.fillStyle = active ? color : "rgba(20, 23, 31, 0.1)";
        context.strokeStyle = color;
        context.lineWidth = Math.max(1, shortest * 0.005);
        context.fillRect(-size, -size, size * 2, size * 2);
        context.strokeRect(-size, -size, size * 2, size * 2);
        context.restore();
      };
      const firstDone = cycle > 0.2;
      const secondDone = cycle > 0.36;
      drawSwitch(this.echoRoutes[0].at(-1), colors[0], firstDone);
      drawSwitch(this.echoRoutes[1].at(-1), colors[1], secondDone);

      const doorOpen = firstDone && secondDone;
      const gapTop = roomY + roomHeight * 0.43;
      const gapHeight = roomHeight * 0.14;
      context.fillStyle = "#496fdf";
      const slab = doorOpen ? gapHeight * 0.08 : gapHeight * 0.5;
      context.fillRect(dividerX - wall * 0.45, gapTop, wall * 0.9, slab);
      context.fillRect(
        dividerX - wall * 0.45,
        gapTop + gapHeight - slab,
        wall * 0.9,
        slab,
      );

      const exit = toScreen({ x: 0.82, y: 0.25 });
      context.save();
      context.shadowColor = "#71c7b8";
      context.shadowBlur = shortest * 0.05;
      context.strokeStyle = "#71c7b8";
      context.lineWidth = Math.max(2, shortest * 0.012);
      context.strokeRect(
        exit.x - shortest * 0.028,
        exit.y - shortest * 0.04,
        shortest * 0.056,
        shortest * 0.08,
      );
      context.restore();

      const progresses = [
        clamp(cycle / 0.2, 0, 1),
        clamp((cycle - 0.04) / 0.32, 0, 1),
        clamp((cycle - 0.26) / 0.56, 0, 1),
      ];
      const drawActor = (point, color, alpha, routeIndex) => {
        const screen = toScreen(point);
        const radius = clamp(shortest * 0.021, 5, 12);
        context.save();
        context.globalAlpha = alpha * fade;
        context.fillStyle = "rgba(20, 23, 31, 0.22)";
        context.beginPath();
        context.ellipse(
          screen.x,
          screen.y + radius * 0.75,
          radius * 1.1,
          radius * 0.45,
          0,
          0,
          TAU,
        );
        context.fill();
        context.fillStyle = color;
        context.strokeStyle = routeIndex === 2 ? "#13161f" : "#fffaf1";
        context.lineWidth = Math.max(1, radius * 0.16);
        context.beginPath();
        context.arc(screen.x, screen.y, radius, 0, TAU);
        context.fill();
        context.stroke();
        context.fillStyle = "#13161f";
        context.beginPath();
        context.arc(screen.x, screen.y, radius * 0.25, 0, TAU);
        context.fill();
        context.restore();
      };
      this.echoRoutes.forEach((route, index) => {
        drawActor(
          routePoint(route, progresses[index]),
          colors[index],
          index === 2 ? 1 : 0.78,
          index,
        );
      });

      for (const point of this.points) {
        context.fillStyle = `rgba(255, 250, 241, ${point.alpha})`;
        context.fillRect(point.x * width, point.y * height, 1, 1);
      }
    }

    drawLongitude(time) {
      const context = this.context;
      const width = this.width;
      const height = this.height;
      const left = width * 0.08;
      const right = width * 0.92;
      const top = height * 0.09;
      const bottom = height * 0.91;
      const cycle = (time * 0.075) % 1;
      const movingRow = this.longitudeRows;

      const background = context.createLinearGradient(0, 0, width, height);
      background.addColorStop(0, "#080b18");
      background.addColorStop(0.58, "#11162d");
      background.addColorStop(1, "#090a13");
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);

      const glow = context.createRadialGradient(
        width * 0.78,
        height * 0.12,
        0,
        width * 0.78,
        height * 0.12,
        width * 0.7,
      );
      glow.addColorStop(0, "rgba(215, 141, 103, 0.17)");
      glow.addColorStop(1, "rgba(0, 0, 0, 0)");
      context.fillStyle = glow;
      context.fillRect(0, 0, width, height);

      for (const point of this.points) {
        context.fillStyle = `rgba(238, 233, 223, ${point.alpha})`;
        context.fillRect(point.x * width, point.y * height, 1, 1);
      }

      for (let meridian = 0; meridian < 24; meridian++) {
        const x = lerp(left, right, meridian / 23);
        context.beginPath();
        context.moveTo(x, top);
        context.lineTo(x, bottom);
        context.strokeStyle =
          meridian % 6 === 0
            ? "rgba(126, 145, 216, 0.22)"
            : "rgba(126, 145, 216, 0.11)";
        context.lineWidth = meridian % 6 === 0 ? 0.9 : 0.55;
        context.stroke();
      }

      const displacement = (row, u) => {
        let offset =
          Math.sin(u * TAU * (1.8 + randomAt(row, 78) * 1.8) + row * 0.31) *
          height *
          0.009;
        for (const knot of this.longitudeKnots) {
          if (knot.row > row) continue;
          const age = row - knot.row;
          const distance = u - knot.meridian / 23;
          offset +=
            Math.sin(distance * 17 - age * 0.43 + knot.phase) *
            Math.exp(-Math.abs(distance) * 8) *
            Math.exp(-age / 18) *
            height *
            0.014;
        }
        return offset;
      };

      const drawRow = (row, y, fromU, toU, alpha, lineWidth) => {
        const steps = Math.max(2, Math.ceil(Math.abs(toU - fromU) * 64));
        context.beginPath();
        for (let step = 0; step <= steps; step++) {
          const u = lerp(fromU, toU, step / steps);
          const x = lerp(left, right, u);
          const pointY = y + displacement(row, u);
          if (step === 0) context.moveTo(x, pointY);
          else context.lineTo(x, pointY);
        }
        context.strokeStyle = `rgba(126, 145, 216, ${alpha})`;
        context.lineWidth = lineWidth;
        context.lineCap = "round";
        context.stroke();
      };

      const spacing = (bottom - top - 28) / (this.longitudeRows + 1);
      for (let row = 0; row < this.longitudeRows; row++) {
        drawRow(
          row,
          top + (row + 1) * spacing,
          0,
          1,
          0.18 + (row / this.longitudeRows) * 0.36,
          0.8,
        );
      }

      for (const knot of this.longitudeKnots) {
        const u = knot.meridian / 23;
        const x = lerp(left, right, u);
        const y = top + (knot.row + 1) * spacing + displacement(knot.row, u);
        context.save();
        context.translate(x, y);
        context.rotate(Math.PI / 4);
        context.fillStyle = "#d78d67";
        context.shadowColor = "#d78d67";
        context.shadowBlur = 9;
        context.fillRect(-2, -2, 4, 4);
        context.restore();
      }

      const reverse = movingRow % 2 === 1;
      const startU = reverse ? 1 : 0;
      const shuttleU = reverse ? 1 - cycle : cycle;
      const currentY = bottom - 5;
      drawRow(movingRow, currentY, startU, shuttleU, 0.9, 1.7);
      const shuttleX = lerp(left, right, shuttleU);
      const shuttleY = currentY + displacement(movingRow, shuttleU);
      context.save();
      context.translate(shuttleX, shuttleY);
      context.fillStyle = "#d78d67";
      context.shadowColor = "#d78d67";
      context.shadowBlur = 18;
      context.beginPath();
      context.moveTo(-8, 0);
      context.lineTo(0, -3.2);
      context.lineTo(8, 0);
      context.lineTo(0, 3.2);
      context.closePath();
      context.fill();
      context.restore();

      context.strokeStyle = "rgba(238, 233, 223, 0.12)";
      context.lineWidth = 1;
      context.strokeRect(left - 13, top - 17, right - left + 26, bottom - top + 31);
    }

    drawSignals(time) {
      const context = this.context;
      const background = context.createRadialGradient(
        this.width * 0.48,
        this.height * 0.5,
        0,
        this.width * 0.48,
        this.height * 0.5,
        Math.max(this.width, this.height) * 0.75,
      );
      background.addColorStop(0, "#0b211b");
      background.addColorStop(0.55, "#071410");
      background.addColorStop(1, "#040908");
      context.fillStyle = background;
      context.fillRect(0, 0, this.width, this.height);
      context.globalCompositeOperation = "lighter";

      context.beginPath();
      for (let i = 0; i < this.centers.length; i++) {
        for (let j = i + 1; j < this.centers.length; j++) {
          if ((i + j) % 2) continue;
          context.moveTo(
            this.centers[i].x * this.width,
            this.centers[i].y * this.height,
          );
          context.lineTo(
            this.centers[j].x * this.width,
            this.centers[j].y * this.height,
          );
        }
      }
      context.strokeStyle = "rgba(126, 224, 184, 0.055)";
      context.lineWidth = 0.7;
      context.stroke();

      for (const point of this.points) {
        const centerX = point.center.x * this.width;
        const centerY = point.center.y * this.height;
        const angle = point.angle + time * point.speed;
        const wobble = 0.72 + Math.sin(time * 0.19 + point.phase) * 0.28;
        const x = centerX + Math.cos(angle) * point.radius * wobble;
        const y = centerY + Math.sin(angle * 1.13) * point.radius * 0.64;
        const oldAngle = angle - 0.05;
        const oldX = centerX + Math.cos(oldAngle) * point.radius * wobble;
        const oldY = centerY + Math.sin(oldAngle * 1.13) * point.radius * 0.64;
        context.beginPath();
        context.moveTo(oldX, oldY);
        context.lineTo(x, y);
        context.strokeStyle = "hsla(" + point.center.hue + ", 68%, 67%, 0.32)";
        context.lineWidth = point.size * 0.5;
        context.stroke();
        context.fillStyle = "hsla(" + point.center.hue + ", 78%, 70%, 0.58)";
        context.fillRect(x, y, point.size, point.size);
      }
      context.globalCompositeOperation = "source-over";
    }

    drawLetters(time) {
      const context = this.context;
      const sky = context.createLinearGradient(0, 0, 0, this.height);
      sky.addColorStop(0, "#090a15");
      sky.addColorStop(0.65, "#2b1d2d");
      sky.addColorStop(1, "#090a0f");
      context.fillStyle = sky;
      context.fillRect(0, 0, this.width, this.height);

      const cycle = (time % 14) / 14;
      let home = 0;
      if (cycle < 0.23) home = 1;
      else if (cycle < 0.4) home = 1 - smoothstep((cycle - 0.23) / 0.17);
      else if (cycle > 0.72) home = smoothstep((cycle - 0.72) / 0.28);

      context.globalCompositeOperation = "lighter";
      for (let i = 0; i < this.points.length; i++) {
        const point = this.points[i];
        const flightX =
          this.width * 0.5 +
          Math.cos(point.angle + time * point.speed) *
            this.width *
            point.radius +
          Math.sin(time * 0.31 + point.phase) * 17;
        const flightY =
          this.height * 0.5 +
          Math.sin(point.angle * 1.7 + time * point.speed * 0.82) *
            this.height *
            point.radius *
            0.55;
        const x = lerp(flightX, point.target.x, home);
        const y = lerp(flightY, point.target.y, home);
        const heading = point.angle + time * point.speed + Math.PI * 0.5;
        const hx = Math.cos(heading);
        const hy = Math.sin(heading);
        const px = -hy;
        const py = hx;
        const wing =
          point.size *
          (0.62 + Math.abs(Math.sin(time * 4 + point.phase)) * 0.5);
        context.beginPath();
        context.moveTo(
          x - hx * point.size * 0.2 + px * wing,
          y - hy * point.size * 0.2 + py * wing,
        );
        context.lineTo(x + hx * point.size * 0.7, y + hy * point.size * 0.7);
        context.lineTo(
          x - hx * point.size * 0.2 - px * wing,
          y - hy * point.size * 0.2 - py * wing,
        );
        context.strokeStyle =
          i % 17 === 0
            ? "rgba(231, 158, 121, 0.75)"
            : "rgba(226, 220, 217, " + (0.48 + home * 0.32) + ")";
        context.lineWidth = 0.75;
        context.stroke();
      }
      context.globalCompositeOperation = "source-over";
    }

    drawMurmuration(time) {
      const context = this.context;
      const sky = context.createLinearGradient(0, 0, 0, this.height);
      sky.addColorStop(0, "#111426");
      sky.addColorStop(0.51, "#60505e");
      sky.addColorStop(0.64, "#c18270");
      sky.addColorStop(0.66, "#30252c");
      sky.addColorStop(1, "#08090d");
      context.fillStyle = sky;
      context.fillRect(0, 0, this.width, this.height);

      const horizon = this.height * 0.65;
      context.fillStyle = "rgba(7, 9, 14, 0.72)";
      context.fillRect(0, horizon, this.width, this.height - horizon);
      for (let i = 0; i < 20; i++) {
        const y = horizon + 8 + i * ((this.height - horizon) / 22);
        context.beginPath();
        context.moveTo(this.width * (0.27 + Math.sin(i * 2.1) * 0.03), y);
        context.lineTo(this.width * (0.74 + Math.cos(i * 1.7) * 0.04), y);
        context.strokeStyle =
          "rgba(223, 160, 124, " + 0.045 * (1 - i / 20) + ")";
        context.lineWidth = 1;
        context.stroke();
      }

      const centerX = this.width * (0.52 + Math.sin(time * 0.07) * 0.08);
      const centerY = this.height * (0.37 + Math.sin(time * 0.11) * 0.04);
      context.fillStyle = "rgba(7, 8, 12, 0.77)";
      for (const point of this.points) {
        const angle = point.angle + time * point.speed;
        const radiusX = this.width * (0.08 + point.radius * 0.31);
        const radiusY = this.height * (0.025 + point.radius * 0.17);
        const fold = Math.sin(angle * 2.6 + time * 0.19 + point.phase);
        const x =
          centerX + Math.cos(angle) * radiusX + fold * this.width * 0.035;
        const y = centerY + Math.sin(angle * 1.34) * radiusY + point.band * 8;
        context.fillRect(x, y, point.size * 1.4, point.size * 0.72);
      }

      const falconX = centerX + Math.sin(time * 0.31) * this.width * 0.28;
      const falconY = centerY - this.height * 0.18 + Math.cos(time * 0.23) * 18;
      context.beginPath();
      context.moveTo(falconX - 13, falconY - 2);
      context.quadraticCurveTo(falconX - 3, falconY + 3, falconX, falconY + 1);
      context.quadraticCurveTo(
        falconX + 4,
        falconY + 3,
        falconX + 14,
        falconY - 3,
      );
      context.strokeStyle = "rgba(5, 6, 9, 0.86)";
      context.lineWidth = 2.2;
      context.stroke();
    }
  }

  document.querySelectorAll("canvas[data-study]").forEach((canvas) => {
    previews.push(new Study(canvas, canvas.dataset.study));
  });

  const resizeObserver = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const study = previews.find(
        (candidate) => candidate.canvas === entry.target,
      );
      if (study) study.resize();
    }
  });
  previews.forEach((study) => resizeObserver.observe(study.canvas));

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const study = previews.find(
          (candidate) => candidate.canvas === entry.target,
        );
        if (study) study.active = entry.isIntersecting;
      }
    },
    { rootMargin: "120px" },
  );
  previews.forEach((study) => intersectionObserver.observe(study.canvas));

  function wireCopyButton(buttonId, project) {
    const button = document.getElementById(buttonId);
    if (!button) return;
    const command = [
      "git clone https://github.com/kortexa-ai/ai-playground.git",
      "cd ai-playground/" + project,
      "bun install",
      "bun start",
    ].join("\n");

    async function copyCommand() {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(command);
        } else {
          const area = document.createElement("textarea");
          area.value = command;
          area.style.position = "fixed";
          area.style.opacity = "0";
          document.body.appendChild(area);
          area.select();
          document.execCommand("copy");
          area.remove();
        }
        button.textContent = "copied";
        button.setAttribute("aria-label", "Commands copied");
        setTimeout(() => {
          button.textContent = "copy";
          button.setAttribute("aria-label", "Copy run commands");
        }, 1500);
      } catch {
        button.textContent = "select + copy";
      }
    }

    button.setAttribute("aria-label", "Copy run commands");
    button.addEventListener("click", copyCommand);
  }

  wireCopyButton("copy-command", "murmuration");
  wireCopyButton("copy-command-photophore", "photophore");

  document.addEventListener("visibilitychange", () => {
    pageVisible = !document.hidden;
  });

  let resizeTimer = 0;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resizeAmbient, 100);
  });

  function frame(now) {
    if (pageVisible) {
      const time = now / 1000;
      if (scrollY < ambientHeight + 120) drawAmbient(time);
      for (const study of previews) {
        if (study.active) study.draw(time);
      }
    }
    requestAnimationFrame(frame);
  }

  resizeAmbient();
  if (reducedMotion) {
    drawAmbient(4.8);
    for (const study of previews) study.draw(4.8);
  } else {
    requestAnimationFrame(frame);
  }
})();
