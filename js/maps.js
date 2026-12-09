import { geoContains } from "./vendor/d3-geo.js";
import { projectsInUs } from "./render.js";
import { clusterStops } from "./places.js";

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
      return { fips: feature.properties.fips || feature.properties.key, name: feature.properties.name };
    }
  }
  return null;
}

/**
 * Keep rows that fall on this map, tag each one with the region that should be colored,
 * and fold them back into stops.
 */
export function clipToMap(tour, map, features) {
  const problems = [...tour.problems];
  const shows = [];
  for (const show of tour.shows) {
    if (map.id === "nc") {
      const county = countyAt(features, show.lon, show.lat);
      if (!county) {
        problems.push({ line: show.line, message: `${show.city} sits outside North Carolina.` });
        continue;
      }
      shows.push({ ...show, region: county.fips, county: county.name });
      continue;
    }
    if (!projectsInUs(show.lon, show.lat)) {
      problems.push({ line: show.line, message: `${show.city}, ${show.state} sits outside the U.S. map.` });
      continue;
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
