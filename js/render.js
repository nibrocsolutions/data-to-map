import { geoAlbers, geoAlbersUsa, geoCentroid, geoContains, geoPath } from "./vendor/d3-geo.js";
import { formatValue } from "./parse.js";

const SERIF = '"Instrument Serif", Palatino, "Palatino Linotype", serif';
const SANS = 'Outfit, "Avenir Next", "Segoe UI", sans-serif';

const probe = geoAlbersUsa();

export function projectsInUs(lon, lat) {
  return probe([lon, lat]) != null;
}

export function accentFromHex(hex) {
  const core = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toLowerCase() : "#ff7a3d";
  return {
    id: "custom",
    label: "Custom",
    core,
    hot: mix(core, "#fff6ee", 0.72),
    deep: mix(core, "#1a0c06", 0.58),
  };
}

export const ACCENTS = {
  ember: { id: "ember", label: "Ember", core: "#ff7a3d", hot: "#ffe6d4", deep: "#8d3414" },
  gold: { id: "gold", label: "Gold", core: "#e7b84a", hot: "#fff1cc", deep: "#8a6414" },
  blue: { id: "blue", label: "Signal", core: "#5ec8ff", hot: "#e7f6ff", deep: "#0c5f8a" },
  violet: { id: "violet", label: "Violet", core: "#c4a1ff", hot: "#f4edff", deep: "#5b2d91" },
  mint: { id: "mint", label: "Mint", core: "#3ddec0", hot: "#e7fff8", deep: "#0d6b5c" },
  crimson: { id: "crimson", label: "Crimson", core: "#e23b3b", hot: "#ffd6d2", deep: "#8d1d1d" },
};

let grainCanvas = null;

function grainPattern(ctx) {
  if (!grainCanvas) {
    const size = 140;
    grainCanvas = document.createElement("canvas");
    grainCanvas.width = size;
    grainCanvas.height = size;
    const g = grainCanvas.getContext("2d");
    const image = g.createImageData(size, size);
    for (let i = 0; i < image.data.length; i += 4) {
      const v = 210 + Math.random() * 45;
      image.data[i] = v;
      image.data[i + 1] = v;
      image.data[i + 2] = v;
      image.data[i + 3] = Math.random() * 55;
    }
    g.putImageData(image, 0, 0);
  }
  return ctx.createPattern(grainCanvas, "repeat");
}

function rgba(hex, alpha) {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function mix(a, b, t) {
  const pa = Number.parseInt(a.slice(1), 16);
  const pb = Number.parseInt(b.slice(1), 16);
  const ch = (shift) => Math.round(((pa >> shift) & 255) + (((pb >> shift) & 255) - ((pa >> shift) & 255)) * t);
  return `#${[16, 8, 0].map((shift) => ch(shift).toString(16).padStart(2, "0")).join("")}`;
}

function smooth(t) {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
}

function layoutFor(width, height) {
  const s = Math.min(width, height);
  const portrait = width / height < 0.82;
  const square = !portrait && width / height < 1.18;
  const margin = Math.round(s * (portrait ? 0.07 : 0.064));
  let map;
  let titleWidth;
  let card;
  if (portrait) {
    map = { x: width * 0.04, y: height * 0.168, w: width * 0.92, h: height * 0.5 };
    titleWidth = width - margin * 2;
    card = { x: margin, y: height * 0.71, w: width - margin * 2 };
  } else if (square) {
    map = { x: width * 0.02, y: height * 0.175, w: width * 0.96, h: height * 0.56 };
    titleWidth = width - margin * 2.4;
    card = { x: margin, y: height * 0.775, w: width * 0.7 };
  } else {
    map = { x: width * 0.012, y: height * 0.168, w: width * 0.976, h: height * 0.6 };
    titleWidth = width * 0.66;
    card = { x: margin, y: height * 0.8, w: width * 0.5 };
  }
  return { width, height, s, portrait, square, margin, map, titleWidth, card };
}

function arcPoints(a, b, map) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bulge = Math.min(map.w * 0.022, len * 0.1);
  const cx = (a.x + b.x) / 2 + (-dy / len) * bulge;
  const cy = (a.y + b.y) / 2 + (dx / len) * bulge;
  const steps = Math.max(12, Math.min(48, Math.ceil(len / 14)));
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    pts.push([
      u * u * a.x + 2 * u * t * cx + t * t * b.x,
      u * u * a.y + 2 * u * t * cy + t * t * b.y,
    ]);
  }
  return pts;
}

const layoutCache = new WeakMap();

function layoutKey(scene, width, height) {
  let sum = width * 13 + height;
  for (const stop of scene.stops) sum += stop.lat * 1000 + stop.lon + stop.count + (Number(stop.value) || 0);
  const regions = scene.stops.map((stop) => stop.region || "").join(",");
  const scope = (scene.features || []).map((feature) => feature.properties.key || feature.properties.fips || feature.properties.abbr).join("|");
  return `${scene.mapId || "us"}:${scene.scoped ? "scoped" : "full"}:${scope}:${scene.grain || "both"}:${scene.palette?.id || "tour"}:${sum}:${regions}:${scene.stops.length}`;
}

function projectionFor(scene) {
  const features = scene.features || [];
  const lower48 = features.length > 0 && features.every((feature) => {
    const point = geoCentroid(feature);
    return point && point[0] > -130 && point[0] < -66 && point[1] > 23 && point[1] < 50;
  });
  if (scene.mapId === "nc" || (scene.scoped && lower48)) return geoAlbers();
  return geoAlbersUsa();
}

function ensureLayout(ctx, scene) {
  const { width, height } = ctx.canvas;
  const key = layoutKey(scene, width, height);
  const cached = layoutCache.get(ctx.canvas);
  if (cached && cached.key === key) return cached;

  const box = layoutFor(width, height);
  const projection = projectionFor(scene).fitExtent(
    [[box.map.x, box.map.y], [box.map.x + box.map.w, box.map.y + box.map.h]],
    { type: "FeatureCollection", features: scene.features },
  );
  const placed = [];
  for (const stop of scene.stops) {
    const xy = projection([stop.lon, stop.lat]);
    if (!xy) continue;
    placed.push({ ...stop, x: xy[0], y: xy[1] });
  }
  const segments = [];
  for (let i = 1; i < placed.length; i++) {
    const len = Math.hypot(placed[i].x - placed[i - 1].x, placed[i].y - placed[i - 1].y);
    if (len < 2) continue;
    segments.push({ to: i, pts: arcPoints(placed[i - 1], placed[i], box.map) });
  }

  const base = document.createElement("canvas");
  base.width = width;
  base.height = height;
  drawBase(base.getContext("2d", { alpha: false }), {
    ...box,
    projection,
    features: scene.features,
    palette: scene.palette,
  });

  const names = countyNameLabels(ctx, projection, scene.features, placed, box.s);
  const entry = { key, ...box, projection, placed, segments, base, features: scene.features, names };
  layoutCache.set(ctx.canvas, entry);
  return entry;
}

function drawBase(ctx, layout) {
  const { width, height, map, s, projection, features, palette } = layout;
  ctx.fillStyle = palette.paper;
  ctx.fillRect(0, 0, width, height);

  if (palette.glow) {
    const light = ctx.createRadialGradient(width * 0.5, map.y + map.h * 0.42, s * 0.02, width * 0.5, map.y + map.h * 0.48, map.w * 0.48);
    light.addColorStop(0, palette.glow);
    light.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
  }

  const path = geoPath(projection, ctx);
  ctx.lineWidth = Math.max(0.8, s * 0.00125);
  ctx.strokeStyle = palette.line;
  ctx.fillStyle = palette.land;
  ctx.lineJoin = "round";
  for (const feature of features) {
    ctx.beginPath();
    path(feature);
    ctx.fill();
    ctx.stroke();
  }

  ctx.save();
  ctx.beginPath();
  ctx.rect(map.x, map.y, map.w, map.h);
  ctx.clip();
  const vignette = ctx.createRadialGradient(width * 0.5, map.y + map.h * 0.5, map.h * 0.2, width * 0.5, map.y + map.h * 0.5, map.w * 0.55);
  vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
  vignette.addColorStop(1, `rgba(0, 0, 0, ${palette.vignette})`);
  ctx.fillStyle = vignette;
  ctx.fillRect(map.x, map.y, map.w, map.h);
  ctx.restore();

  if (palette.grain) {
    ctx.save();
    ctx.globalAlpha = palette.grain;
    ctx.fillStyle = grainPattern(ctx);
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

function sampleFrame(n, t) {
  const intro = 0.09;
  const outro = 0.18;
  if (!n) return { mode: "empty", slot: 0, local: 0, segT: 0, p: 1 };
  if (t <= intro) return { mode: "intro", slot: 0, local: 0, segT: 0, p: t / intro };
  if (t >= 1 - outro) {
    return { mode: "outro", slot: n - 1, local: 1, segT: 1, p: (t - (1 - outro)) / outro };
  }
  const scaled = ((t - intro) / (1 - intro - outro)) * n;
  const slot = Math.min(n - 1, Math.floor(scaled));
  const local = scaled - slot;
  const segT = slot === 0 ? 1 : Math.min(1, local / 0.62);
  return { mode: "run", slot, local, segT, p: 1 };
}

function partialPoints(pts, t) {
  if (t <= 0 || pts.length < 2) return [];
  if (t >= 1) return pts;
  const f = t * (pts.length - 1);
  const i = Math.floor(f);
  const u = f - i;
  const out = pts.slice(0, i + 1);
  const a = pts[i];
  const b = pts[Math.min(pts.length - 1, i + 1)];
  out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  return out;
}

function strokePoly(ctx, pts) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

function setFont(ctx, weight, size, family, italic = false) {
  ctx.font = `${italic ? "italic " : ""}${weight} ${Math.max(8, Math.round(size))}px ${family}`;
}

function fitFont(ctx, text, maxWidth, size, weight, family, italic = false) {
  let px = size;
  const min = size * 0.42;
  while (px > min) {
    setFont(ctx, weight, px, family, italic);
    if (ctx.measureText(text).width <= maxWidth) return px;
    px *= 0.94;
  }
  setFont(ctx, weight, px, family, italic);
  return px;
}

function fillTracked(ctx, text, x, y, tracking, align) {
  const chars = [...text];
  if (!chars.length) return 0;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((sum, w) => sum + w, 0) + tracking * (chars.length - 1);
  let cursor = x;
  if (align === "right") cursor = x - total;
  else if (align === "center") cursor = x - total / 2;
  const previous = ctx.textAlign;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], cursor, y);
    cursor += widths[i] + tracking;
  }
  ctx.textAlign = previous;
  return total;
}

function drawRoute(ctx, layout, frame, accent) {
  const n = layout.placed.length;
  const { s } = layout;
  const width = Math.max(1.4, s * 0.0031);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const segment of layout.segments) {
    if (segment.to > frame.slot) continue;
    const reveal = segment.to < frame.slot || frame.mode === "outro" ? 1 : frame.segT;
    const pts = partialPoints(segment.pts, smooth(reveal));
    if (pts.length < 2) continue;
    const color = mix(accent.deep, accent.core, n <= 1 ? 1 : segment.to / (n - 1));
    ctx.strokeStyle = rgba(color, 0.28);
    ctx.lineWidth = width * 4.2;
    strokePoly(ctx, pts);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    strokePoly(ctx, pts);
    if (segment.to === frame.slot && frame.mode === "run" && reveal < 1) {
      const head = pts[pts.length - 1];
      ctx.fillStyle = accent.hot;
      ctx.beginPath();
      ctx.arc(head[0], head[1], width * 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function rampColor(t, accent, palette) {
  const paper = palette?.look === "paper";
  const from = mix(palette.land, paper ? accent.core : accent.hot, paper ? 0.3 : 0.24);
  const to = paper ? mix(accent.deep, "#1a0c06", 0.18) : accent.core;
  return mix(from, to, 0.15 + 0.85 * Math.min(1, Math.max(0, t)));
}

function regionTotals(placed) {
  const totals = new Map();
  for (const stop of placed) {
    if (!stop.region) continue;
    totals.set(stop.region, (totals.get(stop.region) || 0) + (Number(stop.value) || 0));
  }
  return totals;
}

function drawHighlights(ctx, layout, frame, accent, palette) {
  const totals = regionTotals(layout.placed);
  if (!totals.size || frame.mode === "intro" || frame.mode === "empty") return;
  let min = Infinity;
  let max = -Infinity;
  for (const value of totals.values()) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const arrived = new Set();
  if (frame.mode === "outro") {
    for (const key of totals.keys()) arrived.add(key);
  } else {
    const limit = frame.slot;
    for (let i = 0; i <= limit && i < layout.placed.length; i++) {
      if (i === frame.slot && frame.mode === "run" && frame.slot > 0 && frame.segT < 1) continue;
      arrived.add(layout.placed[i].region);
    }
  }
  if (!arrived.size) return;
  const path = geoPath(layout.projection, ctx);
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(0.8, layout.s * 0.00125);
  for (const feature of layout.features) {
    const key = feature.properties.key;
    const value = totals.get(key);
    if (value == null || !arrived.has(key)) continue;
    const t = max > min ? (value - min) / (max - min) : 1;
    ctx.beginPath();
    path(feature);
    ctx.fillStyle = rampColor(t, accent, palette);
    ctx.fill();
    ctx.strokeStyle = palette.line;
    ctx.stroke();
  }
}

function drawLegend(ctx, layout, scene) {
  const totals = regionTotals(layout.placed);
  if (!totals.size) return;
  const values = [...totals.values()];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const { s, map } = layout;
  const gap = s * 0.03;
  const room = layout.width - layout.margin - (layout.card.x + layout.card.w) - gap;
  const besideCard = !layout.portrait && room > s * 0.14;
  const barW = besideCard
    ? Math.min(map.w * 0.3, s * 0.24, room)
    : Math.min(map.w * 0.42, s * 0.28);
  const barH = Math.max(7, s * 0.011);
  const x = besideCard ? layout.width - layout.margin - barW : map.x + map.w - barW - s * 0.012;
  const y = besideCard ? layout.card.y : map.y + s * 0.012;
  const title = `${scene.legend || "BY STATE"}${scene.valueLabel ? ` · ${scene.valueLabel.toUpperCase()}` : ""}`;
  setFont(ctx, 600, s * 0.013, SANS);
  ctx.textBaseline = "top";
  ctx.fillStyle = scene.accent.core;
  fitFont(ctx, title, barW, s * 0.013, 600, SANS);
  fillTracked(ctx, title, x, y, s * 0.0022, "left");
  const barY = y + s * 0.026;
  const grad = ctx.createLinearGradient(x, barY, x + barW, barY);
  grad.addColorStop(0, rampColor(0, scene.accent, scene.palette));
  grad.addColorStop(1, rampColor(1, scene.accent, scene.palette));
  ctx.fillStyle = grad;
  ctx.fillRect(x, barY, barW, barH);
  setFont(ctx, 500, s * 0.014, SANS);
  const numY = barY + barH + s * 0.006;
  const low = formatValue(min);
  const high = min === max ? "" : formatValue(max);
  ctx.fillStyle = scene.palette.ink;
  ctx.textAlign = "left";
  ctx.fillText(low, x, numY);
  if (high) {
    ctx.textAlign = "right";
    ctx.fillText(high, x + barW, numY);
  }
}

function drawPins(ctx, layout, frame, accent, palette) {
  const { s } = layout;
  const r = Math.max(2.2, s * 0.0046);
  for (let i = 0; i < layout.placed.length; i++) {
    const visible = frame.mode === "outro" || (frame.mode !== "intro" && frame.mode !== "empty" && i < frame.slot) ||
      (frame.mode === "run" && i === frame.slot && (i === 0 || frame.segT >= 0.999));
    if (!visible) continue;
    const stop = layout.placed[i];
    const current = frame.mode === "run" && i === frame.slot;
    let scale = 1;
    if (current) scale = 0.4 + 0.6 * smooth(Math.min(1, frame.local / 0.35));
    ctx.beginPath();
    ctx.fillStyle = rgba(accent.core, current ? 0.22 : 0.1);
    ctx.arc(stop.x, stop.y, r * (current ? 5.5 : 3.4), 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.fillStyle = current ? (palette.pin === "core" ? accent.core : accent.hot) : palette.ink;
    ctx.arc(stop.x, stop.y, r * scale, 0, Math.PI * 2);
    ctx.fill();
    if (current) {
      const ring = smooth(Math.min(1, frame.local / 0.7));
      ctx.beginPath();
      ctx.strokeStyle = rgba(palette.pin === "core" ? accent.core : accent.hot, 0.65 * (1 - ring));
      ctx.lineWidth = Math.max(1, s * 0.0016);
      ctx.arc(stop.x, stop.y, r * (2.2 + ring * 7), 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function geoBox(feature) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const walk = (coords) => {
    if (typeof coords[0] === "number") {
      minX = Math.min(minX, coords[0]);
      maxX = Math.max(maxX, coords[0]);
      minY = Math.min(minY, coords[1]);
      maxY = Math.max(maxY, coords[1]);
      return;
    }
    for (const part of coords) walk(part);
  };
  walk(feature.geometry.coordinates);
  return [minX, minY, maxX, maxY];
}

/** A point in the widest east-west stretch of the county, plus that width in degrees. */
function widestPoint(feature) {
  const [minX, minY, maxX, maxY] = geoBox(feature);
  const rows = 11;
  const cols = 28;
  let best = null;
  for (let row = 1; row < rows; row++) {
    const lat = minY + (maxY - minY) * (row / rows);
    let run = 0;
    let runStart = 0;
    let bestRun = 0;
    let bestLon = null;
    for (let col = 0; col <= cols; col++) {
      const lon = minX + (maxX - minX) * (col / cols);
      const inside = col < cols && geoContains(feature, [lon, lat]);
      if (inside) {
        if (run === 0) runStart = col;
        run += 1;
      }
      if (!inside && run) {
        if (run > bestRun) {
          bestRun = run;
          bestLon = minX + (maxX - minX) * ((runStart + col - 1) / 2) / cols;
        }
        run = 0;
      }
    }
    if (bestLon != null && (!best || bestRun > best.run)) {
      best = { run: bestRun, lon: bestLon, lat, span: (maxX - minX) * (bestRun / cols) };
    }
  }
  if (best) return best;
  const centroid = geoCentroid(feature);
  return centroid ? { lon: centroid[0], lat: centroid[1], span: (maxX - minX) * 0.4 } : null;
}

function countyNameLabels(ctx, projection, features, placed, s) {
  if (!features?.some((feature) => feature.properties?.fips)) return [];
  const path = geoPath(projection);
  const cap = features.length <= 12 ? s * 0.034 : s * 0.018;
  const labels = [];
  for (const feature of features) {
    const text = feature.properties.name;
    if (!text) continue;
    const spot = widestPoint(feature);
    if (!spot) continue;
    const xy = projection([spot.lon, spot.lat]);
    const edge = projection([spot.lon + spot.span / 2, spot.lat]);
    if (!xy || !edge) continue;
    const [[x0, y0], [x1, y1]] = path.bounds(feature);
    const bw = Math.max(8, Math.abs(edge[0] - xy[0]) * 2 * 0.92);
    const bh = Math.max(8, y1 - y0);
    let size = Math.min(bh * 0.42, cap, bw / Math.max(1, text.length * 0.62));
    ctx.font = `600 ${Math.max(4, size)}px ${SANS}`;
    const measured = ctx.measureText(text).width;
    if (measured > bw && measured > 0) size *= bw / measured;
    size = Math.min(size, cap, bh * 0.5);
    let x = xy[0];
    let y = xy[1];
    y = Math.min(y1 - size * 0.55, Math.max(y0 + size * 0.55, y));
    x = Math.min(x1 - 4, Math.max(x0 + 4, x));
    const nearPin = placed.some((stop) => Math.hypot(stop.x - x, stop.y - y) < Math.max(7, size));
    if (nearPin) y = Math.min(y1 - size * 0.45, y + size * 0.7);
    labels.push({ text, x, y, size, w: text.length * size * 0.64, h: size * 1.15 });
  }
  separateCountyNames(labels);
  return labels;
}

function separateCountyNames(labels) {
  for (let pass = 0; pass < 6; pass++) {
    for (let i = 0; i < labels.length; i++) {
      for (let j = i + 1; j < labels.length; j++) {
        const a = labels[i];
        const b = labels[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const overlapX = (a.w + b.w) / 2 + 2 - Math.abs(dx);
        const overlapY = (a.h + b.h) / 2 + 1 - Math.abs(dy);
        if (overlapX <= 0 || overlapY <= 0) continue;
        if (overlapY < overlapX) {
          const dir = dy >= 0 ? 1 : -1;
          const push = overlapY * 0.55;
          a.y -= dir * push;
          b.y += dir * push;
        } else {
          const dir = dx >= 0 ? 1 : -1;
          const push = overlapX * 0.55;
          a.x -= dir * push;
          b.x += dir * push;
        }
        if (pass >= 3) {
          a.size *= 0.94;
          a.w *= 0.94;
          a.h *= 0.94;
          b.size *= 0.94;
          b.w *= 0.94;
          b.h *= 0.94;
        }
      }
    }
  }
}

function drawCountyNames(ctx, layout, palette) {
  if (!layout.names?.length) return;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  for (const label of layout.names) {
    ctx.font = `600 ${label.size}px ${SANS}`;
    ctx.lineWidth = Math.max(2, label.size * 0.32);
    ctx.strokeStyle = palette.halo;
    ctx.strokeText(label.text, label.x, label.y);
    ctx.fillStyle = palette.ink;
    ctx.fillText(label.text, label.x, label.y);
  }
}

function drawLabels(ctx, layout, accent, palette) {
  const { s, map, margin } = layout;
  const size = Math.max(10, s * 0.018);
  setFont(ctx, 600, size, SANS);
  ctx.textBaseline = "middle";
  const candidates = labelIndexes(layout.placed);
  const placed = [];
  for (const index of candidates) {
    const stop = layout.placed[index];
    const text = stop.label || stop.city;
    const width = ctx.measureText(text).width;
    const above = stop.y > map.y + map.h * 0.18;
    let x = stop.x;
    let align = "center";
    if (x - width / 2 < margin) {
      align = "left";
      x = stop.x + size * 0.55;
    } else if (x + width / 2 > layout.width - margin) {
      align = "right";
      x = stop.x - size * 0.55;
    }
    const y = above ? stop.y - size * 1.65 : stop.y + size * 1.65;
    const box = { x: align === "center" ? x - width / 2 : align === "left" ? x : x - width, y: y - size * 0.7, w: width, h: size * 1.4 };
    if (placed.some((other) => overlap(box, other, size * 0.85))) continue;
    placed.push(box);
    ctx.textAlign = align;
    ctx.lineWidth = Math.max(3, s * 0.004);
    ctx.strokeStyle = palette.halo;
    ctx.strokeText(text, x, y);
    ctx.fillStyle = index === 0 || index === layout.placed.length - 1 ? accent.core : palette.ink;
    ctx.fillText(text, x, y);
  }
}

function overlap(a, b, pad) {
  return a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y;
}

function labelIndexes(stops) {
  if (stops.length <= 8) return stops.map((_, index) => index);
  const chosen = [0, stops.length - 1];
  const want = 7;
  while (chosen.length < want) {
    let best = -1;
    let bestScore = -1;
    for (let i = 0; i < stops.length; i++) {
      if (chosen.includes(i)) continue;
      let nearest = Infinity;
      for (const j of chosen) {
        nearest = Math.min(nearest, Math.hypot(stops[i].x - stops[j].x, stops[i].y - stops[j].y));
      }
      const score = nearest + stops[i].count * 6;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    }
    if (best < 0) break;
    chosen.push(best);
  }
  return chosen;
}

function drawType(ctx, layout, scene, frame) {
  const { s, margin, width, portrait } = layout;
  const alpha = frame.mode === "intro" ? smooth(frame.p) : 1;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";

  const palette = scene.palette;
  const kicker = (scene.subtitle || "U.S. Tour").toUpperCase();
  const kickerSize = s * (portrait ? 0.028 : 0.021);
  setFont(ctx, 600, kickerSize, SANS);
  ctx.fillStyle = scene.accent.core;
  fillTracked(ctx, kicker, margin, margin, kickerSize * 0.22, "left");

  const artist = scene.artist || "Untitled";
  const artistSize = fitFont(ctx, artist, layout.titleWidth, s * (portrait ? 0.092 : 0.078), 400, SERIF, true);
  ctx.fillStyle = palette.ink;
  ctx.fillText(artist, margin, margin + kickerSize * 1.7);

  if (!portrait) {
    const span = scene.span || "";
    if (span) {
      const spanSize = s * 0.02;
      setFont(ctx, 500, spanSize, SANS);
      ctx.fillStyle = palette.muted;
      ctx.textAlign = "right";
      fitFont(ctx, span, width * 0.3, spanSize, 500, SANS);
      ctx.fillText(span, width - margin, margin);
    }
  } else if (scene.span) {
    setFont(ctx, 500, s * 0.028, SANS);
    ctx.fillStyle = palette.muted;
    ctx.fillText(scene.span, margin, margin + kickerSize * 1.7 + artistSize * 1.05);
  }
  ctx.restore();

  if (frame.mode === "intro" || frame.mode === "empty" || !layout.placed.length) return;

  const stop = layout.placed[frame.slot];
  const outro = frame.mode === "outro";
  const cardAlpha = outro ? 0.35 + 0.65 * smooth(frame.p) : 1;
  ctx.save();
  ctx.globalAlpha = cardAlpha;
  const { card } = layout;
  const rule = s * 0.028;
  ctx.fillStyle = scene.accent.core;
  ctx.fillRect(card.x, card.y, rule, Math.max(2, s * 0.003));

  const indexLabel = outro
    ? (scene.palette.endKicker || "FULL ROUTE")
    : `${String(frame.slot + 1).padStart(2, "0")}  /  ${String(layout.placed.length).padStart(2, "0")}`;
  setFont(ctx, 600, s * (portrait ? 0.026 : 0.018), SANS);
  ctx.fillStyle = scene.accent.core;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  fillTracked(ctx, indexLabel, card.x, card.y + s * 0.016, s * 0.004, "left");

  const unitCount = scene.unitCount ?? scene.cityCount;
  const unitWord = scene.unitWord || (unitCount === 1 ? "city" : "cities");
  const where = stop.county || stop.state;
  const headline = outro
    ? `${unitCount} ${unitWord}`
    : (scene.grain === "regions" && stop.regionName ? stop.regionName : `${stop.city}, ${where}`);
  const headlineSize = fitFont(ctx, headline, card.w, s * (portrait ? 0.078 : 0.048), 400, SERIF, true);
  ctx.fillStyle = scene.palette.ink;
  ctx.fillText(headline, card.x, card.y + s * (portrait ? 0.055 : 0.042));

  const eventWord = scene.showCount === 1 ? scene.noun : scene.nouns;
  const detail = outro ? `${scene.showCount} ${eventWord}` : stop.venue;
  let cursor = card.y + s * (portrait ? 0.055 : 0.042) + headlineSize * 1.12;
  if (detail) {
    const detailSize = fitFont(ctx, detail, card.w, s * (portrait ? 0.03 : 0.02), 500, SANS);
    ctx.fillStyle = scene.palette.muted;
    ctx.fillText(detail, card.x, cursor);
    cursor += detailSize * 1.35;
  }
  let when = outro ? scene.range : scene.rangeFor(stop);
  if (!outro && scene.valueLabel && stop.value != null) {
    when = [when, `${formatValue(stop.value)} ${scene.valueLabel}`].filter(Boolean).join(" · ");
  }
  if (when) {
    const whenSize = s * (portrait ? 0.034 : 0.022);
    fitFont(ctx, when, card.w, whenSize, 500, SANS);
    ctx.fillStyle = scene.palette.ink;
    ctx.fillText(when, card.x, cursor);
  }
  ctx.restore();
}

function drawChrome(ctx, layout, scene, progress) {
  const inset = layout.margin * 0.42;
  const palette = scene.palette;
  ctx.strokeStyle = palette.frame;
  ctx.lineWidth = Math.max(1, layout.s * 0.0013);
  ctx.strokeRect(inset + 0.5, inset + 0.5, layout.width - inset * 2 - 1, layout.height - inset * 2 - 1);
  ctx.strokeStyle = palette.frameInner;
  ctx.strokeRect(inset + 6.5, inset + 6.5, layout.width - inset * 2 - 13, layout.height - inset * 2 - 13);

  const y = layout.height - layout.margin * 0.48;
  const x0 = layout.margin;
  const x1 = layout.width - layout.margin;
  ctx.lineCap = "round";
  ctx.strokeStyle = palette.track;
  ctx.lineWidth = Math.max(1.5, layout.s * 0.0022);
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x1, y);
  ctx.stroke();
  ctx.strokeStyle = scene.accent.core;
  ctx.beginPath();
  ctx.moveTo(x0, y);
  ctx.lineTo(x0 + (x1 - x0) * progress, y);
  ctx.stroke();

  if (scene.credit) {
    setFont(ctx, 600, layout.s * 0.014, SANS);
    ctx.fillStyle = palette.muted;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    fillTracked(ctx, "DATA TO MAP", x1, y - layout.s * 0.012, layout.s * 0.0032, "right");
  }
}

function routeProgress(frame, n) {
  if (!n || frame.mode === "empty" || frame.mode === "intro") return 0;
  if (frame.mode === "outro") return 1;
  const part = frame.slot === 0 ? frame.local : frame.segT;
  return Math.min(1, (frame.slot + part) / n);
}

export function drawFrame(ctx, scene, t) {
  const layout = ensureLayout(ctx, scene);
  const frame = sampleFrame(layout.placed.length, Math.min(1, Math.max(0, t)));
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layout.base, 0, 0);
  if (scene.grain !== "places") {
    drawHighlights(ctx, layout, frame, scene.accent, scene.palette);
  }
  drawCountyNames(ctx, layout, scene.palette);
  if (scene.grain !== "places") drawLegend(ctx, layout, scene);
  if (!(scene.grain === "regions" && scene.mapId === "nc")) {
    drawRoute(ctx, layout, frame, scene.accent);
  }
  drawPins(ctx, layout, frame, scene.accent, scene.palette);
  if (frame.mode === "outro" && !(scene.mapId === "nc" && scene.grain === "regions")) {
    drawLabels(ctx, layout, scene.accent, scene.palette);
  }
  drawType(ctx, layout, scene, frame);
  drawChrome(ctx, layout, scene, routeProgress(frame, layout.placed.length));
  return frame;
}

export function clearFrameCache(canvas) {
  layoutCache.delete(canvas);
}
