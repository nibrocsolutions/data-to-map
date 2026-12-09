import { normalizeState } from "./states.js";

/**
 * Build a lookup from baked city rows: [name, abbr, lat, lon, pop].
 * Names are indexed under Saint/St, Fort/Ft, and Mount/Mt spellings.
 */
export function createIndex(rows) {
  const byKey = new Map();
  const byName = new Map();

  const add = (nameKey, abbr, row) => {
    const key = `${nameKey}|${abbr}`;
    const prev = byKey.get(key);
    if (!prev || row[4] > prev[4]) byKey.set(key, row);
  };

  const keyed = [];
  for (const row of rows) {
    const abbr = String(row[1]).toLowerCase();
    const keys = nameKeys(row[0]);
    if (!keys.length) continue;
    keyed.push({ row, abbr, keys });
    add(keys[0], abbr, row);
    for (const key of keys) {
      const list = byName.get(key) || [];
      list.push(row);
      byName.set(key, list);
    }
  }
  for (const item of keyed) {
    for (const key of item.keys.slice(1)) {
      const id = `${key}|${item.abbr}`;
      if (!byKey.has(id)) byKey.set(id, item.row);
    }
  }

  return { byKey, byName };
}

function normalizeBase(raw) {
  return String(raw || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/['’]/g, "")
    .replace(/&/g, " and ")
    .replace(/[-/]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function withSwaps(value) {
  const keys = new Set([value]);
  const pairs = [
    ["saint", "st"],
    ["fort", "ft"],
    ["mount", "mt"],
  ];
  for (const [long, short] of pairs) {
    keys.add(value.replace(new RegExp(`\\b${short}\\b`, "g"), long).replace(/\s+/g, " ").trim());
    keys.add(value.replace(new RegExp(`\\b${long}\\b`, "g"), short).replace(/\s+/g, " ").trim());
  }
  keys.delete("");
  return [...keys];
}

function nameKeys(raw) {
  const base = normalizeBase(raw);
  const stripped = base.replace(/\b(city|town|village|borough)\b/g, "").replace(/\s+/g, " ").trim();
  const keys = [];
  const seen = new Set();
  for (const key of [...withSwaps(base), ...withSwaps(stripped)]) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

const ALIASES = {
  "new york|ny": ["new york city", "ny"],
  "nyc|ny": ["new york city", "ny"],
  "nyc|": ["new york city", "ny"],
  "la|ca": ["los angeles", "ca"],
  "l a|ca": ["los angeles", "ca"],
  "sf|ca": ["san francisco", "ca"],
  "san fran|ca": ["san francisco", "ca"],
  "nola|la": ["new orleans", "la"],
  "nola|": ["new orleans", "la"],
  "philly|pa": ["philadelphia", "pa"],
  "philly|": ["philadelphia", "pa"],
  "vegas|nv": ["las vegas", "nv"],
  "vegas|": ["las vegas", "nv"],
  "atl|ga": ["atlanta", "ga"],
  "chi|il": ["chicago", "il"],
  "stl|mo": ["st louis", "mo"],
  "stl|": ["st louis", "mo"],
  "dc|dc": ["washington", "dc"],
  "dc|": ["washington", "dc"],
  "washington dc|": ["washington", "dc"],
  "washington|dc": ["washington", "dc"],
};

function splitEmbeddedState(city, state) {
  const known = normalizeState(state);
  if (known) return { city: city.trim(), state: known };
  const value = city.trim();
  const comma = value.lastIndexOf(",");
  if (comma > 0) {
    const maybe = normalizeState(value.slice(comma + 1));
    if (maybe) return { city: value.slice(0, comma).trim(), state: maybe };
  }
  const tail = value.match(/^(.*?)[,\s]+([A-Za-z]{2})$/);
  if (tail) {
    const maybe = normalizeState(tail[2]);
    if (maybe && tail[1].trim()) return { city: tail[1].trim(), state: maybe };
  }
  return { city: value, state: "" };
}

function rowToHit(row, inferred) {
  return {
    lat: row[2],
    lon: row[3],
    state: String(row[1]).toUpperCase(),
    matchedName: row[0],
    inferred,
  };
}

/**
 * Resolve a city and state to coordinates.
 * Returns { lat, lon, state, matchedName, inferred } or { error, suggestions }.
 */
export function locate(index, cityRaw, stateRaw) {
  const split = splitEmbeddedState(String(cityRaw || ""), String(stateRaw || ""));
  const keys = nameKeys(split.city);
  if (!keys.length) return { error: "Missing a city." };
  const primary = keys[0];
  const state = split.state;

  const alias = ALIASES[`${primary}|${state}`] || (!state ? ALIASES[`${primary}|`] : null);
  const lookupKeys = alias ? [alias[0]] : keys;
  const lookupState = alias ? alias[1] : state;

  if (lookupState) {
    for (const key of lookupKeys) {
      const row = index.byKey.get(`${key}|${lookupState}`);
      if (row) return rowToHit(row, !split.state);
    }
    const suggestions = suggestionsFor(index, lookupKeys[0]);
    const label = displayPlace(split.city, lookupState.toUpperCase());
    return {
      error: suggestions.length
        ? `Couldn’t find ${label}. Nearby names: ${suggestions.join(", ")}.`
        : `Couldn’t find ${label}.`,
      suggestions,
    };
  }

  const found = new Map();
  for (const key of lookupKeys) {
    const list = index.byName.get(key) || [];
    for (const row of list) found.set(`${row[0]}|${row[1]}`, row);
  }
  const rows = [...found.values()].sort((a, b) => b[4] - a[4]);
  if (!rows.length) return { error: `Couldn’t find ${split.city}. Add a state, or a latitude and longitude.` };
  if (rows.length === 1) return rowToHit(rows[0], true);
  const [top, next] = rows;
  if (top[4] >= 200000 && top[4] >= next[4] * 15) return rowToHit(top, true);
  const options = rows.slice(0, 3).map((row) => `${row[0]}, ${row[1]}`);
  return {
    error: `${split.city} needs a state. It could be ${joinList(options)}.`,
    suggestions: options,
  };
}

function suggestionsFor(index, nameKey) {
  const rows = index.byName.get(nameKey) || [];
  return rows
    .slice()
    .sort((a, b) => b[4] - a[4])
    .slice(0, 3)
    .map((row) => `${row[0]}, ${row[1]}`);
}

function joinList(items) {
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, or ${items[items.length - 1]}`;
}

function displayPlace(city, state) {
  return state ? `${city}, ${state}` : city;
}

export function displayCity(name) {
  const value = String(name || "").trim();
  if (!value) return "";
  if (value !== value.toLowerCase() && value !== value.toUpperCase()) return value;
  const titled = value
    .toLowerCase()
    .replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
  return titled
    .replace(/\bSt\b\.?/g, "St.")
    .replace(/\bFt\b\.?/g, "Ft.")
    .replace(/\bMt\b\.?/g, "Mt.");
}

/**
 * Geocode parsed shows, then fold consecutive nights in the same city into stops.
 */
export function buildTour(shows, index) {
  const located = [];
  const problems = [];
  const seen = new Set();

  for (const show of shows) {
    if (show.lat != null && show.lon != null) {
      if (Math.abs(show.lat) > 90 || Math.abs(show.lon) > 180) {
        problems.push({ line: show.line, message: `Coordinates for ${show.city} are out of range.` });
        continue;
      }
      const state = normalizeState(show.state);
      located.push({
        ...show,
        city: displayCity(show.city),
        state: (state || show.state || "").toUpperCase(),
      });
      continue;
    }
    if (!String(show.city || "").trim()) {
      const state = normalizeState(show.state);
      const county = String(show.county || "").trim();
      if (!state && !county) {
        problems.push({ line: show.line, message: "Missing a city." });
        continue;
      }
      located.push({
        ...show,
        city: "",
        county,
        state: state ? state.toUpperCase() : "",
      });
      continue;
    }
    const hit = locate(index, show.city, show.state);
    if (hit.error) {
      problems.push({ line: show.line, message: hit.error });
      continue;
    }
    const dedupe = `${show.date}|${hit.matchedName}|${hit.state}|${show.venue}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    located.push({
      ...show,
      city: displayCity(show.city),
      state: hit.state,
      lat: hit.lat,
      lon: hit.lon,
    });
  }

  located.sort((a, b) => a.date.localeCompare(b.date) || a.line - b.line);
  const { stops } = clusterStops(located);

  return {
    shows: located,
    stops,
    problems,
    showCount: located.length,
    cityCount: stops.length,
  };
}

/** Fold consecutive rows in the same place into stops and total their values. */
export function clusterStops(shows) {
  const valued = shows.some((show) => show.value != null && Number.isFinite(Number(show.value)));
  const stops = [];
  for (const show of shows) {
    const region = show.region || show.state;
    const key = `${show.city.toLowerCase()}|${show.state}|${region}`;
    const part = valued ? (Number(show.value) || 0) : 1;
    const last = stops[stops.length - 1];
    if (last && last.key === key) {
      last.end = show.date;
      last.count += 1;
      last.value += part;
      if (show.venue && !last.venues.includes(show.venue)) last.venues.push(show.venue);
      continue;
    }
    stops.push({
      key,
      city: show.city,
      state: show.state,
      region,
      county: show.county || "",
      lat: show.lat,
      lon: show.lon,
      start: show.date,
      end: show.date,
      time: show.time || "",
      count: 1,
      value: part,
      venues: show.venue ? [show.venue] : [],
    });
  }
  for (const stop of stops) {
    stop.venue = stop.venues.length > 2
      ? `${stop.venues[0]} + ${stop.venues.length - 1} more`
      : stop.venues.join(" · ");
  }
  return { stops, valued };
}
