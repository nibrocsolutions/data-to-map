import { parseShows, formatRange, formatSpan, autoSubtitle } from "./parse.js";
import { createIndex, buildTour } from "./places.js";
import { ACCENTS, accentFromHex, drawFrame, projectsInUs } from "./render.js";
import { canEncodeVideo, encodeMp4, exportPixels } from "./export.js";

const RATIOS = { "16:9": "16 / 9", "1:1": "1 / 1", "9:16": "9 / 16" };
const STORAGE_KEY = "tourframe.v1";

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
let sampleText = "";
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
    subtitle: typedDeck || (has ? autoSubtitle(shows) : "U.S. Tour"),
    span: has ? formatSpan(shows[0].date, shows[shows.length - 1].date) : "",
    range: has ? formatRange(shows[0].date, shows[shows.length - 1].date) : "",
    rangeFor: (stop) => formatRange(stop.start, stop.end),
    accent,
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
  deckEl.placeholder = hasShows(next) ? autoSubtitle(next.shows) : "2026 U.S. Tour";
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
    statusEl.textContent = "Paste a tour, or load the Billy Strings sample.";
  } else if (!tour.stops.length) {
    statusEl.textContent = "Nothing landed on the map yet.";
  } else {
    const place = tour.cityCount === 1 ? "city" : "cities";
    const shows = tour.showCount === 1 ? "show" : "shows";
    statusEl.textContent = `${tour.showCount} ${shows} · ${tour.cityCount} ${place}`;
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
  const base = (artistEl.value.trim() || "tour").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `${base || "tour"}-us-tour`;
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
    statusEl.textContent = "Add at least one show before saving a video.";
    return;
  }
  if (!canEncodeVideo()) {
    statusEl.textContent = "This browser can’t encode H.264 video. Save a poster, or open the page in Chrome or a current Safari.";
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
    const blob = await encodeMp4({
      width,
      height,
      seconds,
      draw: (exportCtx, time) => {
        drawFrame(exportCtx, snapshot, time);
        t = time;
      },
      onProgress: (progress) => {
        statusEl.textContent = `Encoding ${Math.round(progress * 100)}%`;
        paint();
      },
      shouldCancel: () => cancelExport,
    });
    await deliver(blob, `${slug()}.mp4`, "video/mp4", share);
    renderStatus([]);
    recompute({ keepTime: true });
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
  artistEl.value = "Billy Strings";
  deckEl.value = "";
  dataEl.value = sampleText;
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
    }));
  } catch {
    /* private mode */
  }
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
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
    applyAccent(draft.accent || "ember");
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
  deckEl.placeholder = autoSubtitle(tour.shows);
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

async function boot() {
  try {
    const [states, cities, sample] = await Promise.all([
      fetch("data/states.json").then((response) => response.json()),
      fetch("data/cities.json").then((response) => response.json()),
      fetch("data/sample-billy-strings.csv").then((response) => response.text()),
    ]);
    features = states.features;
    index = createIndex(cities);
    sampleText = sample.trim();
    await Promise.all([
      document.fonts.load('italic 72px "Instrument Serif"'),
      document.fonts.load('600 24px Outfit'),
      document.fonts.ready,
    ]);
    const restored = restoreDraft();
    secondsEl.value = String(seconds);
    secondsValue.textContent = `${seconds}s`;
    applyAspectButtons();
    applyAccent(accent.id === "custom" ? accent.core : accent.id);
    if (!restored) loadSample();
    else recompute({ keepTime: false });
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
  videoBtn.title = "Video export needs Chrome or a current version of Safari.";
}

boot();
