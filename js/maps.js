import { geoCentroid, geoContains } from "./vendor/d3-geo.js";
import { projectsInUs } from "./render.js";
import { clusterStops } from "./places.js";
import { normalizeState, stateName } from "./states.js";

export const MAPS = {
  us: {
    id: "us",
    label: "United States",
    place: "U.S.",
    regionNoun: "state",
    regionNouns: "states",
    legend: "BY STATE",
    emptyStatus: "",
    valueHint: "A value column colors each state by its total. Without one, color follows how many rows landed in each state.",
  },
  nc: {
    id: "nc",
    label: "North Carolina",
    place: "N.C.",
    regionNoun: "county",
    regionNouns: "counties",
    legend: "BY COUNTY",
    sampleTitle: "County Line",
    sampleButton: "County sample",
    emptyStatus: "Paste North Carolina towns, or load the county sample.",
    valueHint: "A value column colors each county by its total. Without one, color follows how many rows landed in each county.",
  },
};

export function mapById(id) {
  return MAPS[id] || MAPS.us;
}

export function countyAt(features, lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  const point = [lon, lat];
  for (const feature of features) {
    if (geoContains(feature, point)) {
      return { fips: feature.properties.fips || feature.properties.key, name: feature.properties.name, feature };
    }
  }
  return null;
}

export function countyByName(features, name) {
  const key = String(name || "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\bcounty\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!key) return null;
  const feature = features.find((item) => item.properties.name.toLowerCase() === key);
  if (!feature) return null;
  return { fips: feature.properties.fips || feature.properties.key, name: feature.properties.name, feature };
}

function parseInclude(raw) {
  return String(raw || "")
    .split(/[,;\n]+/)
    .map((part) => part.replace(/^\s*and\s+/i, "").trim())
    .filter(Boolean);
}

function matchState(features, name) {
  const abbr = (normalizeState(name) || "").toUpperCase();
  if (!abbr) return null;
  return features.find((item) => item.properties.abbr === abbr || item.properties.key === abbr) || null;
}

/** Limit the basemap to the named states or counties. A blank list keeps the whole map. */
export function selectFeatures(map, features, raw) {
  const names = parseInclude(raw);
  if (!names.length) return { features, scoped: false, unknown: [] };
  const picked = [];
  const unknown = [];
  const seen = new Set();
  for (const name of names) {
    const feature = map.id === "nc" ? countyByName(features, name)?.feature : matchState(features, name);
    if (!feature) unknown.push(name);
    else if (!seen.has(feature)) {
      seen.add(feature);
      picked.push(feature);
    }
  }
  if (!picked.length) return { features, scoped: false, unknown };
  return { features: picked, scoped: true, unknown };
}

function centroidOf(feature) {
  if (!feature) return null;
  const point = geoCentroid(feature);
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return null;
  return { lon: point[0], lat: point[1] };
}

/**
 * Keep rows that fall on this map, tag each one with the region that should be colored,
 * and fold them back into stops.
 */
export function clipToMap(tour, map, features, grain = "both", { scoped = false } = {}) {
  const problems = [...tour.problems];
  const shows = [];
  for (const show of tour.shows) {
    if (map.id === "nc") {
      const hasPoint = show.lat != null && show.lon != null;
      const located = hasPoint ? countyAt(features, show.lon, show.lat) : null;
      const county = located || (!hasPoint || show.county ? countyByName(features, show.county || show.city) : null);
      if (!county) {
        const label = show.city || show.county || "That row";
        const message = scoped
          ? `${label} sits outside the counties on this map.`
          : `${label} sits outside North Carolina.`;
        problems.push({ line: show.line, message });
        continue;
      }
      let lat = show.lat;
      let lon = show.lon;
      if (lat == null || lon == null) {
        if (grain === "places") {
          problems.push({ line: show.line, message: `${county.name} has no town. Switch Data to Counties to map it.` });
          continue;
        }
        const center = centroidOf(county.feature || features.find((item) => (item.properties.fips || item.properties.key) === county.fips));
        if (!center) {
          problems.push({ line: show.line, message: `${county.name} could not be placed.` });
          continue;
        }
        lat = center.lat;
        lon = center.lon;
      }
      shows.push({
        ...show,
        city: show.city || county.name,
        state: "NC",
        region: county.fips,
        county: county.name,
        lat,
        lon,
      });
      continue;
    }
    if (show.lat == null || show.lon == null) {
      const abbr = (normalizeState(show.state) || show.state || "").toUpperCase();
      const feature = features.find((item) => item.properties.abbr === abbr || item.properties.key === abbr);
      const label = stateName(abbr) || show.county || "That row";
      if (grain === "places") {
        problems.push({ line: show.line, message: `${label} has no city. Switch Data to States to map it.` });
        continue;
      }
      if (!feature) {
        const message = scoped
          ? `${label} isn’t one of the states on this map.`
          : `${show.state || label} isn’t a state on this map.`;
        problems.push({ line: show.line, message });
        continue;
      }
      const center = centroidOf(feature);
      if (!center) {
        problems.push({ line: show.line, message: `${label} could not be placed.` });
        continue;
      }
      shows.push({
        ...show,
        city: show.city || stateName(feature.properties.abbr),
        state: feature.properties.abbr,
        region: feature.properties.abbr,
        county: "",
        lat: center.lat,
        lon: center.lon,
      });
      continue;
    }
    if (!projectsInUs(show.lon, show.lat)) {
      problems.push({ line: show.line, message: `${show.city}, ${show.state} sits outside the U.S. map.` });
      continue;
    }
    if (scoped) {
      const abbr = (normalizeState(show.state) || show.state || "").toUpperCase();
      const feature = features.find((item) => item.properties.abbr === abbr || item.properties.key === abbr);
      if (!feature) {
        problems.push({ line: show.line, message: `${show.city}, ${show.state} sits outside the states on this map.` });
        continue;
      }
    }
    shows.push({ ...show, region: show.state, county: "" });
  }
  const { stops, valued } = clusterStops(shows);
  return {
    shows,
    stops,
    problems,
    showCount: shows.length,
    cityCount: stops.length,
    regionCount: new Set(stops.map((stop) => stop.region)).size,
    valued,
  };
}

/** One stop per state or county, in the order each area is first reached. */
export function rollupRegions(stops, features, map) {
  const rows = [];
  const byKey = new Map();
  for (const stop of stops) {
    if (!stop.region) continue;
    let row = byKey.get(stop.region);
    if (!row) {
      const feature = features.find((item) => item.properties.key === stop.region || item.properties.abbr === stop.region || item.properties.fips === stop.region);
      const shortName = map.id === "nc"
        ? (stop.county || feature?.properties.name || "County")
        : (stateName(stop.region) || stop.region);
      const center = centroidOf(feature);
      row = {
        key: `region|${stop.region}`,
        region: stop.region,
        regionName: map.id === "nc" ? `${shortName} County` : shortName,
        label: shortName,
        city: shortName,
        state: map.id === "nc" ? "NC" : stop.region,
        county: map.id === "nc" ? shortName : "",
        lat: center?.lat ?? stop.lat,
        lon: center?.lon ?? stop.lon,
        start: stop.start,
        end: stop.end,
        time: stop.time || "",
        count: 0,
        value: 0,
        venues: [],
      };
      byKey.set(stop.region, row);
      rows.push(row);
    }
    row.end = stop.end;
    row.count += stop.count || 1;
    row.value += Number(stop.value) || 0;
    if (stop.venue && !row.venues.includes(stop.venue)) row.venues.push(stop.venue);
  }
  for (const row of rows) {
    row.venue = row.venues.length > 2
      ? `${row.venues[0]} + ${row.venues.length - 1} more`
      : row.venues.join(" · ");
  }
  return rows;
}
