import { readFileSync } from "node:fs";
import { geoAlbersUsa, geoContains } from "d3-geo";
import { parseShows, parseDate, formatRange, autoSubtitle } from "../js/parse.js";
import { createIndex, buildTour, displayCity } from "../js/places.js";

let failed = 0;
function assert(cond, message) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", message);
  }
}

assert(parseDate("2026-04-02") === "2026-04-02", "iso date");
assert(parseDate("4/2/2026") === "2026-04-02", "us date");
assert(parseDate("Apr 2, 2026") === "2026-04-02", "month name");
assert(parseDate("2 April 2026") === "2026-04-02", "day month");
assert(parseDate("nope") == null, "bad date");
assert(formatRange("2026-04-02", "2026-04-04") === "Apr 2–4, 2026", "range");
assert(displayCity("st augustine") === "St. Augustine", "title case");
assert(displayCity("ST. AUGUSTINE") === "St. Augustine", "upper title");

const sample = readFileSync("data/sample-billy-strings.csv", "utf8");
const parsed = parseShows(sample);
assert(parsed.errors.length === 0, `sample errors ${JSON.stringify(parsed.errors)}`);
assert(parsed.shows.length === 46, `expected 46 shows, got ${parsed.shows.length}`);

const cities = JSON.parse(readFileSync("data/cities.json", "utf8"));
const states = JSON.parse(readFileSync("data/states.json", "utf8"));
const index = createIndex(cities);
const tour = buildTour(parsed.shows, index);
assert(tour.problems.length === 0, `unplaced ${JSON.stringify(tour.problems)}`);
assert(tour.showCount === 46, `located ${tour.showCount}`);

const portland = tour.stops.find((stop) => stop.city === "Portland");
assert(portland?.state === "ME", `Portland resolved to ${portland?.state}`);
const charleston = tour.stops.find((stop) => stop.city === "Charleston");
assert(charleston?.state === "WV", `Charleston resolved to ${charleston?.state}`);
const augustine = tour.stops.find((stop) => stop.city.includes("Augustine"));
assert(augustine?.count === 3, `St. Augustine nights ${augustine?.count}`);
const austin = tour.stops.filter((stop) => stop.city === "Austin");
assert(austin.length === 2, `Austin stops ${austin.length}`);
assert(tour.cityCount < tour.showCount, "nights should cluster");

const ny = buildTour(parseShows("2026-01-01, New York, NY, MSG").shows, index);
assert(ny.stops[0]?.state === "NY" && ny.stops[0].lat > 40, "New York alias");

const ambiguous = buildTour(parseShows("2026-01-01, Portland, Arena").shows, index);
assert(ambiguous.problems.length === 1, "Portland without a state should ask");

const missing = buildTour(parseShows("2026-01-01, Notaplace, ZZ").shows, index);
assert(missing.stops.length === 0 && missing.problems.length === 1, "unknown city");

const piped = parseShows("2026-07-31 | Bethel, NY | Bethel Woods Center for the Arts");
const pipedTour = buildTour(piped.shows, index);
assert(piped.errors.length === 0, "pipe parse");
assert(pipedTour.stops[0]?.venue.includes("Bethel Woods"), `pipe venue ${pipedTour.stops[0]?.venue}`);
assert(pipedTour.stops[0]?.state === "NY", "pipe state");

const json = parseShows(JSON.stringify({
  artist: "Sample",
  shows: [{ date: "Sep 18, 2026", city: "Denver", state: "Colorado", venue: "Ball Arena" }],
}));
assert(json.artists[0] === "Sample", "json artist");
const denver = buildTour(json.shows, index);
assert(denver.stops[0]?.state === "CO", `Denver state ${denver.stops[0]?.state}`);

const projection = geoAlbersUsa().fitExtent([[0, 0], [1000, 620]], states);
const la = projection([-118.24, 34.05]);
const nyc = projection([-74.0, 40.71]);
const seattle = projection([-122.33, 47.61]);
assert(nyc[0] > la[0], "New York is east of Los Angeles");
assert(seattle[1] < la[1], "Seattle is north of Los Angeles");

const byAbbr = new Map(states.features.map((feature) => [feature.properties.abbr, feature]));
let outside = 0;
for (const stop of tour.stops) {
  const feature = byAbbr.get(stop.state);
  if (!feature || !geoContains(feature, [stop.lon, stop.lat])) {
    outside += 1;
    console.warn("outside polygon", stop.city, stop.state, stop.lon, stop.lat);
  }
}
assert(outside === 0, `${outside} sample stops fell outside their state polygon`);
assert(autoSubtitle(parsed.shows, "Season") === "2026 Season", "subtitle suffix");

for (const file of ["data/sample-road-trip.csv", "data/sample-season.csv", "data/sample-trail.csv"]) {
  const next = parseShows(readFileSync(file, "utf8"));
  assert(next.errors.length === 0, `${file} parse ${JSON.stringify(next.errors)}`);
  const built = buildTour(next.shows, index);
  assert(built.problems.length === 0, `${file} unplaced ${JSON.stringify(built.problems)}`);
  assert(built.showCount === next.shows.length, `${file} count ${built.showCount}`);
  for (const stop of built.stops) {
    const feature = byAbbr.get(stop.state);
    assert(feature && geoContains(feature, [stop.lon, stop.lat]), `${file} ${stop.city}, ${stop.state} outside polygon`);
  }
}

if (failed) {
  console.error(`${failed} failed`);
  process.exit(1);
}
console.log(`ok · ${tour.showCount} shows, ${tour.cityCount} cities, ${cities.length} places, ${states.features.length} states`);
