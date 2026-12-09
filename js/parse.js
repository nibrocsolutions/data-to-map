/** Turn pasted text into show records. No geocoding here. */

import { normalizeState } from "./states.js";

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
  apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
  nov: 11, november: 11, dec: 12, december: 12,
};

const HEADER_FIELDS = {
  date: "date", showdate: "date", day: "date",
  city: "city", town: "city",
  state: "state", st: "state", region: "state",
  venue: "venue", location: "venue", place: "venue",
  note: "venue", notes: "venue", opponent: "venue", event: "venue", detail: "venue",
  lat: "lat", latitude: "lat",
  lon: "lon", lng: "lon", longitude: "lon",
  artist: "artist", team: "artist", name: "artist", trip: "artist",
};

function iso(y, m, d) {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 100) y += 2000;
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseDate(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().replace(/,/g, "");
  if (!s) return null;

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[t\s].*)?$/i);
  if (m) return iso(+m[1], +m[2], +m[3]);

  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) return iso(+m[3], +m[1], +m[2]);

  m = s.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\s+(\d{4})$/i);
  if (m && MONTHS[m[1].toLowerCase()]) return iso(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);

  m = s.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?\s+(\d{4})$/i);
  if (m && MONTHS[m[2].toLowerCase()]) return iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);

  return null;
}

function splitDelimited(line, delim) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

function headerKey(cell) {
  const k = cell.toLowerCase().replace(/[^a-z]/g, "");
  return HEADER_FIELDS[k] || "";
}

function looksLikeHeader(cells) {
  const keys = cells.map(headerKey).filter(Boolean);
  if (!keys.includes("date") && !keys.includes("city")) return false;
  return parseDate(cells[0]) == null;
}

function detectDelimiter(lines) {
  const sample = lines.slice(0, 25);
  const count = (delim) => sample.reduce((n, line) => n + (line.split(delim).length > 1 ? 1 : 0), 0);
  const pipes = count("|");
  const tabs = count("\t");
  const commas = count(",");
  if (pipes >= tabs && pipes >= commas && pipes > 0) return "|";
  if (tabs > commas) return "\t";
  return ",";
}

function numberOrNull(raw) {
  if (raw == null || raw === "") return null;
  const n = Number(String(raw).trim());
  return Number.isFinite(n) ? n : null;
}

function rowToShow(cells, columns, line) {
  const get = (name, index) => {
    if (columns) {
      const at = columns.indexOf(name);
      return at >= 0 ? cells[at] ?? "" : "";
    }
    return cells[index] ?? "";
  };
  const date = parseDate(get("date", 0));
  if (!date) return { error: `Couldn’t read a date in “${get("date", 0) || cells[0] || "this row"}”.` };

  let city = get("city", 1);
  let state = get("state", 2);
  let venue = get("venue", 3);
  let lat = numberOrNull(get("lat", 4));
  let lon = numberOrNull(get("lon", 5));

  if (!columns && cells.length === 2) {
    city = cells[1];
    state = "";
    venue = "";
    lat = null;
    lon = null;
  }

  if (lat != null && lon != null && Math.abs(lat) > 90 && Math.abs(lon) <= 90) {
    const swap = lat;
    lat = lon;
    lon = swap;
  }

  city = city.trim();
  state = state.trim();
  venue = venue.trim();
  if (!normalizeState(state) && /,\s*[A-Za-z .]+$/.test(city)) {
    if (!venue && state) venue = state;
    state = "";
  }
  if (!city) return { error: "Missing a city." };

  const artist = (get("artist", -1) || "").trim();
  return { show: { date, city, state, venue, lat, lon, line, artist } };
}

export function parseShows(text) {
  const raw = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!raw) return { shows: [], errors: [], artists: [] };

  if (raw.startsWith("[") || raw.startsWith("{")) {
    try {
      return parseJson(JSON.parse(raw));
    } catch {
      return { shows: [], errors: [{ line: 1, message: "That JSON didn’t parse." }], artists: [] };
    }
  }

  const lines = raw.split(/\r?\n/);
  const content = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    content.push({ text: trimmed, line: i + 1 });
  }
  if (!content.length) return { shows: [], errors: [], artists: [] };

  const delim = detectDelimiter(content.map((row) => row.text));
  const table = content.map((row) => ({ cells: splitDelimited(row.text, delim), line: row.line }));
  let columns = null;
  let start = 0;
  if (looksLikeHeader(table[0].cells)) {
    columns = table[0].cells.map(headerKey);
    start = 1;
  }

  const shows = [];
  const errors = [];
  const artists = new Set();
  for (let i = start; i < table.length; i++) {
    const result = rowToShow(table[i].cells, columns, table[i].line);
    if (result.error) errors.push({ line: table[i].line, message: result.error });
    else {
      shows.push(result.show);
      if (result.show.artist) artists.add(result.show.artist);
    }
  }
  shows.sort((a, b) => a.date.localeCompare(b.date) || a.line - b.line);
  return { shows, errors, artists: [...artists] };
}

function parseJson(data) {
  const list = Array.isArray(data) ? data : data.shows || data.dates || data.events;
  if (!Array.isArray(list)) {
    return { shows: [], errors: [{ line: 1, message: "JSON should be a list of shows, or an object with a shows array." }], artists: [] };
  }
  const artists = new Set();
  if (data && typeof data === "object" && !Array.isArray(data) && data.artist) artists.add(String(data.artist));
  const shows = [];
  const errors = [];
  list.forEach((item, index) => {
    if (!item || typeof item !== "object") {
      errors.push({ line: index + 1, message: "Each JSON show should be an object." });
      return;
    }
    const cells = [
      item.date ?? item.day ?? "",
      item.city ?? item.town ?? "",
      item.state ?? item.st ?? "",
      item.venue ?? item.location ?? "",
      item.lat ?? item.latitude ?? "",
      item.lon ?? item.lng ?? item.longitude ?? "",
    ];
    const result = rowToShow(cells, null, index + 1);
    if (result.error) errors.push({ line: index + 1, message: result.error });
    else {
      if (item.artist) result.show.artist = String(item.artist);
      shows.push(result.show);
      if (result.show.artist) artists.add(result.show.artist);
    }
  });
  shows.sort((a, b) => a.date.localeCompare(b.date) || a.line - b.line);
  return { shows, errors, artists: [...artists] };
}

const MONTH_LABEL = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function parts(isoDate) {
  const [y, m, d] = isoDate.split("-").map(Number);
  return { y, m, d };
}

export function formatDay(isoDate) {
  const { y, m, d } = parts(isoDate);
  return `${MONTH_LABEL[m - 1]} ${d}, ${y}`;
}

export function formatRange(start, end) {
  if (!start) return "";
  if (!end || start === end) return formatDay(start);
  const a = parts(start);
  const b = parts(end);
  if (a.y === b.y && a.m === b.m) return `${MONTH_LABEL[a.m - 1]} ${a.d}–${b.d}, ${a.y}`;
  if (a.y === b.y) return `${MONTH_LABEL[a.m - 1]} ${a.d} – ${MONTH_LABEL[b.m - 1]} ${b.d}, ${a.y}`;
  return `${formatDay(start)} – ${formatDay(end)}`;
}

export function formatSpan(start, end) {
  if (!start) return "";
  if (!end || start === end) return formatDay(start);
  const a = parts(start);
  const b = parts(end);
  if (a.y === b.y && a.m === b.m) return `${MONTH_LABEL[a.m - 1]} ${a.y}`;
  if (a.y === b.y) return `${MONTH_LABEL[a.m - 1]} – ${MONTH_LABEL[b.m - 1]} ${a.y}`;
  return `${MONTH_LABEL[a.m - 1]} ${a.y} – ${MONTH_LABEL[b.m - 1]} ${b.y}`;
}

export function autoSubtitle(shows, suffix = "U.S. Tour") {
  if (!shows.length) return suffix;
  const years = [...new Set(shows.map((show) => show.date.slice(0, 4)))].sort();
  if (years.length === 1) return `${years[0]} ${suffix}`;
  return `${years[0]}–${years[years.length - 1]} ${suffix}`;
}
