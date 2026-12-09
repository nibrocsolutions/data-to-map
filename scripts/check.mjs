import { readFileSync } from "node:fs";
import { geoAlbersUsa, geoContains } from "d3-geo";
import { parseShows, parseDate, formatRange, formatWhen, formatValue, autoSubtitle } from "../js/parse.js";
import { createIndex, buildTour, displayCity } from "../js/places.js";
import { clipToMap, MAPS, rollupRegions, selectFeatures } from "../js/maps.js";

let failed = 0;
function assert(cond, message) {
  if (!cond) {
    failed += 1;
    console.error("FAIL", message);
  }
}

assert(formatWhen("2026-05-02", "2026-05-02", "19:30") === "May 2, 2026 · 7:30 PM", "time");
assert(formatValue(1860) === "1,860", "value format");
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

const valued = parseShows(readFileSync("data/sample-road-trip.csv", "utf8"));
assert(valued.valueLabel === "miles", `road trip label ${valued.valueLabel}`);
assert(valued.shows[1].value === 174, `portland miles ${valued.shows[1].value}`);
const timed = parseShows("2026-05-02 19:30, Asheville, NC, Market, 1860");
assert(timed.shows[0]?.time === "19:30", `parsed time ${timed.shows[0]?.time}`);
assert(timed.shows[0]?.value === 1860, `parsed value ${timed.shows[0]?.value}`);

const counties = JSON.parse(readFileSync("data/nc-counties.json", "utf8"));
assert(counties.features.length === 100, `nc counties ${counties.features.length}`);
const ncParsed = parseShows(readFileSync("data/sample-north-carolina.csv", "utf8"));
assert(ncParsed.errors.length === 0, `nc parse ${JSON.stringify(ncParsed.errors)}`);
const ncBuilt = clipToMap(buildTour(ncParsed.shows, index), MAPS.nc, counties.features);
assert(ncBuilt.problems.length === 0, `nc unplaced ${JSON.stringify(ncBuilt.problems)}`);
assert(ncBuilt.showCount === ncParsed.shows.length, `nc count ${ncBuilt.showCount}`);
assert(ncBuilt.regionCount >= 12, `nc counties used ${ncBuilt.regionCount}`);
const charlotte = ncBuilt.stops.find((stop) => stop.city === "Charlotte");
assert(charlotte?.county === "Mecklenburg", `Charlotte county ${charlotte?.county}`);
const huntersville = ncBuilt.stops.find((stop) => stop.city === "Huntersville");
assert(huntersville?.county === "Mecklenburg", `Huntersville county ${huntersville?.county}`);
assert(charlotte?.region === huntersville?.region, "Charlotte and Huntersville share a county");
const ncRegions = rollupRegions(ncBuilt.stops, counties.features, MAPS.nc);
const meck = ncRegions.find((stop) => stop.county === "Mecklenburg");
assert(meck && meck.value === (charlotte.value + huntersville.value), `Mecklenburg total ${meck?.value}`);
assert(meck?.regionName === "Mecklenburg County", `Mecklenburg card ${meck?.regionName}`);
assert(Number.isFinite(meck?.lat) && Number.isFinite(meck?.lon), "Mecklenburg centroid");

const stateOnly = parseShows("date,state,attendance\n2026-04-02,Florida,8200");
assert(stateOnly.errors.length === 0, `state row ${JSON.stringify(stateOnly.errors)}`);
assert(stateOnly.shows[0]?.city === "" && stateOnly.shows[0]?.value === 8200, "state row fields");
const stateBuilt = clipToMap(buildTour(stateOnly.shows, index), MAPS.us, states.features, "regions");
assert(stateBuilt.problems.length === 0, `state placed ${JSON.stringify(stateBuilt.problems)}`);
const florida = rollupRegions(stateBuilt.stops, states.features, MAPS.us)[0];
assert(florida?.regionName.includes("Florida"), `Florida name ${florida?.regionName}`);
assert(Number.isFinite(florida?.lat) && Number.isFinite(florida?.lon), "Florida centroid");
const stateAsCities = clipToMap(buildTour(stateOnly.shows, index), MAPS.us, states.features, "places");
assert(stateAsCities.stops.length === 0 && /Switch Data to States/.test(stateAsCities.problems[0]?.message || ""), "cities mode rejects a state row");

const countyOnly = parseShows("date,county,attendance\n2026-05-05,Mecklenburg,4200");
const countyBuilt = clipToMap(buildTour(countyOnly.shows, index), MAPS.nc, counties.features, "regions");
assert(countyBuilt.problems.length === 0 && countyBuilt.stops[0]?.county === "Mecklenburg", `county row ${JSON.stringify(countyBuilt.problems)} ${countyBuilt.stops[0]?.county}`);

const rolled = rollupRegions(
  clipToMap(buildTour(parsed.shows, index), MAPS.us, states.features).stops,
  states.features,
  MAPS.us,
);
const usClipped = clipToMap(buildTour(parsed.shows, index), MAPS.us, states.features);
assert(rolled.length === usClipped.regionCount, `state rollup ${rolled.length} vs ${usClipped.regionCount}`);
assert(rolled.every((stop) => Number.isFinite(stop.lat) && Number.isFinite(stop.lon)), "every state centroid");
assert(rolled.some((stop) => stop.regionName.includes("Florida")), "Billy Strings reaches Florida");

const coastal = selectFeatures(MAPS.nc, counties.features, "New Hanover, Brunswick, and Pender");
assert(coastal.scoped && coastal.features.length === 3, `coastal counties ${coastal.features.length}`);
assert(
  coastal.features.map((feature) => feature.properties.name).sort().join("|") === "Brunswick|New Hanover|Pender",
  `coastal names ${coastal.features.map((feature) => feature.properties.name).join("|")}`,
);
const coastalNamed = selectFeatures(MAPS.nc, counties.features, "New Hanover County");
assert(coastalNamed.features.length === 1 && coastalNamed.features[0].properties.name === "New Hanover", "county suffix");
const mixedCounties = selectFeatures(MAPS.nc, counties.features, "New Hanover, Atlantis");
assert(mixedCounties.scoped && mixedCounties.features.length === 1 && mixedCounties.unknown[0] === "Atlantis", "unknown county");
const allCounties = selectFeatures(MAPS.nc, counties.features, "");
assert(!allCounties.scoped && allCounties.features.length === 100, "blank include keeps every county");
const coastClip = clipToMap(buildTour(ncParsed.shows, index), MAPS.nc, coastal.features, "both", { scoped: true });
assert(coastClip.stops.some((stop) => stop.city === "Wilmington"), "Wilmington stays in New Hanover");
assert(!coastClip.stops.some((stop) => stop.city === "Charlotte"), "Charlotte is outside the three counties");
assert(coastClip.problems.some((problem) => /outside the counties/.test(problem.message)), "outside counties are reported");
const twoStates = selectFeatures(MAPS.us, states.features, "FL, Georgia");
assert(twoStates.scoped && twoStates.features.map((feature) => feature.properties.abbr).sort().join("|") === "FL|GA", "two states");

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
