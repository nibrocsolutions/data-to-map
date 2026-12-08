import { parseShows, formatRange, formatSpan, autoSubtitle } from "./parse.js";
import { createIndex, buildTour } from "./places.js";
import { ACCENTS, accentFromHex, drawFrame, projectsInUs } from "./render.js";
import { canEncodeVideo, encodeVideo, exportPixels } from "./export.js";
import { THEMES, themeById } from "./themes.js";

const RATIOS = { "16:9": "16 / 9", "1:1": "1 / 1", "9:16": "9 / 16" };
const STORAGE_KEY = "tourframe.v2";
const LEGACY_KEY = "tourframe.v1";

const canvas = document.querySelector("#stage");
const ctx = canvas.getContext("2d", { alpha: false });
const loading = document.querySelector("#loading");
const artistEl = document.querySelector("#artist");
const deckEl = document.querySelector("#deck");
const dataEl = document.querySelector("#data");
const statusEl = document.querySelector("#status");
const problemsEl = document.querySelector("#problems");
const playBtn = document.querySelector("#play");
const scrub = document.querySelector("#scrub");
const clock = document.querySelector("#clock");
const secondsEl = document.querySelector("#seconds");
const secondsValue = document.querySelector("#seconds-value");
const loopEl = document.querySelector("#loop");
const creditEl = document.querySelector("#credit");
const videoBtn = document.querySelector("#save-video");
const shareBtn = document.querySelector("#share-video");
const posterBtn = document.querySelector("#save-poster");
const live = document.querySelector("#live");
const fileEl = document.querySelector("#file");
const customColor = document.querySelector("#custom-accent");

let features = [];
let index = null;
const samples = {};
let theme = THEMES.tour;
let aspect = "16:9";
let accent = ACCENTS.ember;
let seconds = 12;
let t = 1;
let playing = false;
let raf = 0;
let lastTick = 0;
let tour = { shows: [], stops: [], problems: [], showCount: 0, cityCount: 0 };
let exporting = false;
let cancelExport = false;
let spoken = "";

function scene() {
  const shows = tour.shows;
  const has = tour.stops.length > 0;
  const typedArtist = artistEl.value.trim();
  const typedDeck = deckEl.value.trim();
  const artist = typedArtist || (has ? "Untitled" : "Tourframe");
  return {
    features,
    stops: tour.stops,
    showCount: tour.showCount,
    cityCount: tour.cityCount,
    artist,
    subtitle: typedDeck || (has ? autoSubtitle(shows, theme.subtitleSuffix) : theme.subtitleSuffix),
    span: has ? formatSpan(shows[0].date, shows[shows.length - 1].date) : "",
    range: has ? formatRange(shows[0].date, shows[shows.length - 1].date) : "",
    rangeFor: (stop) => formatRange(stop.start, stop.end),
    accent,
    palette: theme,
    noun: theme.noun,
    nouns: theme.nouns,
    credit: creditEl.checked,
  };
}

function resize() {
  const parent = canvas.parentElement?.clientWidth || canvas.clientWidth || 320;
  const [rw, rh] = aspect === "1:1" ? [1, 1] : aspect === "9:16" ? [9, 16] : [16, 9];
  let cssW = parent;
  let cssH = cssW * (rh / rw);
  const maxH = window.innerWidth <= 900 ? Math.min(window.innerHeight * 0.58, 680) : cssH;
  if (cssH > maxH) {
    cssH = maxH;
    cssW = cssH * (rw / rh);
  }
  canvas.style.width = `${Math.round(cssW)}px`;
  canvas.style.height = `${Math.round(cssH)}px`;
  canvas.style.aspectRatio = "auto";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(2, Math.round(canvas.clientWidth * dpr));
  const height = Math.max(2, Math.round(canvas.clientHeight * dpr));
  const long = Math.max(width, height);
  const scale = long > 1600 ? 1600 / long : 1;
  const nextW = Math.max(2, Math.round(width * scale));
  const nextH = Math.max(2, Math.round(height * scale));
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
  paint();
}

function paint() {
  if (!features.length || !canvas.width) return;
  const frame = drawFrame(ctx, scene(), t);
  const total = clockText(seconds);
  const now = clockText(t * seconds);
  clock.textContent = `${now} / ${total}`;
  scrub.value = String(Math.round(t * 1000));
  canvas.setAttribute("aria-label", ariaLabel(frame));
  const line = spokenLine(frame);
  if (line !== spoken) {
    spoken = line;
    live.textContent = line;
  }
}

function ariaLabel(frame) {
  const current = scene();
  if (!tour.stops.length) return "Empty map of the United States. Add shows to draw a route.";
  if (frame.mode === "outro" || frame.mode === "empty") {
    return `${current.artist}, ${current.subtitle}. ${tour.cityCount} cities and ${tour.showCount} shows.`;
  }
  const stop = tour.stops[frame.slot];
  if (!stop) return current.artist;
  return `${current.artist}. Stop ${frame.slot + 1} of ${tour.stops.length}: ${stop.city}, ${stop.state}.`;
}

function spokenLine(frame) {
  if (!playing || !tour.stops.length) return "";
  const stop = tour.stops[frame.slot];
  if (!stop) return "";
  return `${stop.city}, ${stop.state}. ${formatRange(stop.start, stop.end)}.`;
}

function clockText(value) {
  const whole = Math.max(0, Math.round(value));
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function recompute({ keepTime = false } = {}) {
  const parsed = parseShows(dataEl.value);
  const next = buildTour(parsed.shows, index);
  const outside = [];
  next.stops = next.stops.filter((stop) => {
    if (projectsInUs(stop.lon, stop.lat)) return true;
    outside.push(`${stop.city}, ${stop.state} sits outside the U.S. map.`);
    return false;
  });
  next.shows = next.shows.filter((show) => projectsInUs(show.lon, show.lat));
  next.showCount = next.shows.length;
  next.cityCount = next.stops.length;
  const problems = [
    ...parsed.errors.map((error) => `Line ${error.line}: ${error.message}`),
    ...next.problems.map((error) => error.line ? `Line ${error.line}: ${error.message}` : error.message),
    ...outside,
  ];
  tour = next;
  if (!artistEl.value.trim() && parsed.artists.length === 1) artistEl.value = parsed.artists[0];
  deckEl.placeholder = hasShows(next) ? autoSubtitle(next.shows, theme.subtitleSuffix) : theme.subtitleSuffix;
  renderStatus(problems);
  if (!keepTime) {
    pause();
    t = next.stops.length ? 1 : 0;
  }
  paint();
  saveDraft();
}

function hasShows(next) {
  return next.shows.length > 0;
}

function renderStatus(problems) {
  if (!dataEl.value.trim()) {
    statusEl.textContent = theme.emptyStatus;
  } else if (!tour.stops.length) {
    statusEl.textContent = "Nothing landed on the map yet.";
  } else {
    const place = tour.cityCount === 1 ? "city" : "cities";
    const events = tour.showCount === 1 ? theme.noun : theme.nouns;
    statusEl.textContent = `${tour.showCount} ${events} · ${tour.cityCount} ${place}`;
  }
  problemsEl.replaceChildren();
  const visible = problems.slice(0, 6);
  for (const message of visible) {
    const item = document.createElement("li");
    item.textContent = message;
    problemsEl.appendChild(item);
  }
  if (problems.length > visible.length) {
    const item = document.createElement("li");
    item.textContent = `${problems.length - visible.length} more.`;
    problemsEl.appendChild(item);
  }
}

function play() {
  if (!tour.stops.length || exporting) return;
  if (t >= 0.999) t = 0;
  playing = true;
  playBtn.textContent = "Pause";
  playBtn.setAttribute("aria-pressed", "true");
  lastTick = performance.now();
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(tick);
}

function pause() {
  playing = false;
  playBtn.textContent = "Play";
  playBtn.setAttribute("aria-pressed", "false");
  cancelAnimationFrame(raf);
}

function tick(now) {
  if (!playing) return;
  const dt = Math.min(0.05, (now - lastTick) / 1000);
  lastTick = now;
  t += dt / seconds;
  if (t >= 1) {
    t = 1;
    if (loopEl.checked) t = 0;
    else pause();
  }
  paint();
  if (playing) raf = requestAnimationFrame(tick);
}

function slug() {
  const base = (artistEl.value.trim() || "map").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${base || "map"}-${theme.fileSuffix}`;
}

async function deliver(blob, filename, type, share) {
  const file = new File([blob], filename, { type });
  if (share && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: artistEl.value.trim() || "Tourframe" });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function saveVideo(share) {
  if (exporting) {
    cancelExport = true;
    return;
  }
  if (!tour.stops.length) {
    statusEl.textContent = `Add at least one ${theme.noun} before saving a video.`;
    return;
  }
  pause();
  exporting = true;
  cancelExport = false;
  videoBtn.textContent = "Cancel";
  shareBtn.disabled = true;
  posterBtn.disabled = true;
  const snapshot = scene();
  try {
    const [width, height] = exportPixels(aspect);
    const result = await encodeVideo({
      width,
      height,
      seconds,
      draw: (exportCtx, time) => {
        drawFrame(exportCtx, snapshot, time);
        t = time;
      },
      onProgress: (progress, label) => {
        statusEl.textContent = `${label || "Encoding"} ${Math.round(progress * 100)}%`;
        paint();
      },
      shouldCancel: () => cancelExport,
    });
    await deliver(result.blob, `${slug()}.${result.ext}`, result.mime, share);
    recompute({ keepTime: true });
    if (result.ext === "webm") statusEl.textContent = "Saved a WebM recording. The poster is the sharper still.";
  } catch (error) {
    if (error.name !== "AbortError") {
      statusEl.textContent = error.message || "The video didn’t encode.";
    } else {
      recompute({ keepTime: true });
    }
  } finally {
    exporting = false;
    videoBtn.textContent = "Save video";
    shareBtn.disabled = false;
    posterBtn.disabled = false;
  }
}

async function savePoster() {
  if (!features.length) return;
  pause();
  const [width, height] = exportPixels(aspect);
  const poster = document.createElement("canvas");
  poster.width = width;
  poster.height = height;
  drawFrame(poster.getContext("2d", { alpha: false }), scene(), t);
  const blob = await new Promise((resolve) => poster.toBlob(resolve, "image/png"));
  if (!blob) {
    statusEl.textContent = "Couldn’t build the poster image.";
    return;
  }
  await deliver(blob, `${slug()}.png`, "image/png", Boolean(navigator.share));
}

function loadSample() {
  artistEl.value = theme.sampleTitle;
  deckEl.value = "";
  dataEl.value = samples[theme.id] || "";
  t = 1;
  recompute();
}

function saveDraft() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      artist: artistEl.value,
      deck: deckEl.value,
      data: dataEl.value,
      aspect,
      accent: accent.id === "custom" ? accent.core : accent.id,
      seconds,
      credit: creditEl.checked,
      loop: loopEl.checked,
      theme: theme.id,
    }));
  } catch {
    /* private mode */
  }
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_KEY);
    if (!raw) return false;
    const draft = JSON.parse(raw);
    if (!draft || typeof draft.data !== "string" || !draft.data.trim()) return false;
    artistEl.value = draft.artist || "";
    deckEl.value = draft.deck || "";
    dataEl.value = draft.data;
    if (RATIOS[draft.aspect]) aspect = draft.aspect;
    seconds = clampSeconds(draft.seconds);
    creditEl.checked = Boolean(draft.credit);
    loopEl.checked = draft.loop !== false;
    applyTheme(draft.theme || "tour", { accentId: draft.accent || themeById(draft.theme || "tour").accent });
    return true;
  } catch {
    return false;
  }
}

function clampSeconds(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 12;
  return Math.min(36, Math.max(6, Math.round(n)));
}

function applyAccent(idOrHex) {
  if (typeof idOrHex === "string" && ACCENTS[idOrHex]) {
    accent = ACCENTS[idOrHex];
    customColor.value = accent.core;
  } else if (typeof idOrHex === "string") {
    accent = accentFromHex(idOrHex);
    customColor.value = accent.core;
  }
  document.documentElement.style.setProperty("--accent", accent.core);
  document.documentElement.style.setProperty("--accent-ink", accent.deep);
  for (const button of document.querySelectorAll(".swatch")) {
    button.setAttribute("aria-pressed", String(button.dataset.accent === accent.id));
  }
}

function applyAspectButtons() {
  for (const button of document.querySelectorAll("[data-aspect]")) {
    const on = button.dataset.aspect === aspect;
    button.setAttribute("aria-checked", String(on));
  }
  canvas.style.aspectRatio = RATIOS[aspect];
}

let draftTimer = 0;
function scheduleRecompute() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => recompute({ keepTime: false }), 280);
}

playBtn.addEventListener("click", () => (playing ? pause() : play()));
scrub.addEventListener("input", () => {
  pause();
  t = Number(scrub.value) / 1000;
  paint();
});
secondsEl.addEventListener("input", () => {
  seconds = clampSeconds(secondsEl.value);
  secondsValue.textContent = `${seconds}s`;
  paint();
  saveDraft();
});
loopEl.addEventListener("change", saveDraft);
creditEl.addEventListener("change", () => {
  paint();
  saveDraft();
});
artistEl.addEventListener("input", () => {
  paint();
  saveDraft();
});
deckEl.addEventListener("input", () => {
  deckEl.placeholder = autoSubtitle(tour.shows, theme.subtitleSuffix);
  paint();
  saveDraft();
});
dataEl.addEventListener("input", scheduleRecompute);
document.querySelector("#sample").addEventListener("click", loadSample);
document.querySelector("#clear").addEventListener("click", () => {
  dataEl.value = "";
  recompute();
});
fileEl.addEventListener("change", async () => {
  const file = fileEl.files?.[0];
  fileEl.value = "";
  if (!file) return;
  dataEl.value = await file.text();
  if (!artistEl.value.trim()) {
    const guessed = file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ");
    if (guessed && !/^untitled/i.test(guessed)) artistEl.value = guessed;
  }
  recompute();
});

for (const button of document.querySelectorAll("[data-theme]")) {
  button.addEventListener("click", () => {
    if (button.dataset.theme === theme.id) return;
    const currentSample = (samples[theme.id] || "").trim();
    const replace = !dataEl.value.trim() || dataEl.value.trim() === currentSample;
    applyTheme(button.dataset.theme, { replaceSample: replace });
    recompute({ keepTime: !replace });
  });
}
for (const button of document.querySelectorAll("[data-aspect]")) {
  button.addEventListener("click", () => {
    aspect = button.dataset.aspect;
    applyAspectButtons();
    resize();
    saveDraft();
  });
}
for (const button of document.querySelectorAll(".swatch")) {
  button.addEventListener("click", () => {
    applyAccent(button.dataset.accent);
    paint();
    saveDraft();
  });
}
customColor.addEventListener("input", () => {
  accent = accentFromHex(customColor.value);
  document.documentElement.style.setProperty("--accent", accent.core);
  for (const button of document.querySelectorAll(".swatch")) button.setAttribute("aria-pressed", "false");
  paint();
  saveDraft();
});

videoBtn.addEventListener("click", () => saveVideo(false));
shareBtn.addEventListener("click", () => saveVideo(true));
posterBtn.addEventListener("click", () => savePoster());

window.addEventListener("keydown", (event) => {
  if (event.code !== "Space") return;
  const tag = document.activeElement?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || document.activeElement?.isContentEditable) return;
  event.preventDefault();
  if (playing) pause();
  else play();
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) cancelAnimationFrame(raf);
  else if (playing) {
    lastTick = performance.now();
    raf = requestAnimationFrame(tick);
  }
});

dataEl.addEventListener("dragover", (event) => {
  event.preventDefault();
});
dataEl.addEventListener("drop", async (event) => {
  const file = event.dataTransfer?.files?.[0];
  if (!file) return;
  event.preventDefault();
  dataEl.value = await file.text();
  recompute();
});

function applyTheme(id, { replaceSample = false, accentId } = {}) {
  const next = themeById(id);
  theme = next;
  document.documentElement.dataset.look = next.look;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = next.page;
  const blurb = document.querySelector("#theme-blurb");
  if (blurb) blurb.textContent = next.blurb;
  const titleLabel = document.querySelector("#artist-label");
  if (titleLabel) titleLabel.textContent = next.titleLabel;
  artistEl.placeholder = next.titlePlaceholder;
  const listLabel = document.querySelector("#data-label");
  if (listLabel) listLabel.textContent = next.listLabel;
  const sampleBtn = document.querySelector("#sample");
  if (sampleBtn) sampleBtn.textContent = next.sampleButton;
  const hint = document.querySelector("#hint");
  if (hint) hint.textContent = `${next.hint} Drop a .csv, .txt, or .json file here.`;
  dataEl.placeholder = next.placeholder;
  const formatLead = document.querySelector("#format-lead");
  if (formatLead) formatLead.textContent = next.formatLead;
  const formatPre = document.querySelector("#format-pre");
  if (formatPre) formatPre.textContent = next.formatExample;
  for (const button of document.querySelectorAll("[data-theme]")) {
    button.setAttribute("aria-checked", String(button.dataset.theme === next.id));
  }
  if (replaceSample) {
    artistEl.value = next.sampleTitle;
    deckEl.value = "";
    dataEl.value = samples[next.id] || "";
  }
  applyAccent(accentId || next.accent);
}

async function boot() {
  try {
    const files = [
      ["tour", "data/sample-billy-strings.csv"],
      ["drive", "data/sample-road-trip.csv"],
      ["season", "data/sample-season.csv"],
      ["trail", "data/sample-trail.csv"],
    ];
    const [states, cities, ...texts] = await Promise.all([
      fetch("data/states.json").then((response) => response.json()),
      fetch("data/cities.json").then((response) => response.json()),
      ...files.map(([, url]) => fetch(url).then((response) => response.text())),
    ]);
    features = states.features;
    index = createIndex(cities);
    files.forEach(([id], i) => {
      samples[id] = texts[i].trim();
    });
    await Promise.all([
      document.fonts.load('italic 72px "Instrument Serif"'),
      document.fonts.load('600 24px Outfit'),
      document.fonts.ready,
    ]);
    const restored = restoreDraft();
    secondsEl.value = String(seconds);
    secondsValue.textContent = `${seconds}s`;
    applyAspectButtons();
    if (!restored) applyTheme("tour", { replaceSample: true });
    recompute({ keepTime: false });
    loading.hidden = true;
    resize();
    new ResizeObserver(() => resize()).observe(canvas.parentElement);
    window.addEventListener("resize", () => resize());
  } catch (error) {
    loading.textContent = error.message || "The map data didn’t load.";
  }
}

if (!navigator.share) shareBtn.hidden = true;
if (!canEncodeVideo()) {
  videoBtn.title = "Video export needs a browser that can record a canvas.";
}

boot();
