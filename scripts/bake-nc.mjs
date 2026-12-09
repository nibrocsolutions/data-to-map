/**
 * Write data/nc-counties.json from us-atlas counties-10m.
 * North Carolina is FIPS 37. Names come from the atlas properties.
 */
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { feature } from "topojson-client";

const topo = JSON.parse(readFileSync("node_modules/us-atlas/counties-10m.json", "utf8"));
const collection = feature(topo, topo.objects.counties);

function roundCoord(pair) {
  return [Math.round(pair[0] * 10000) / 10000, Math.round(pair[1] * 10000) / 10000];
}

function roundCoords(coords) {
  if (typeof coords[0] === "number") return roundCoord(coords);
  return coords.map(roundCoords);
}

const features = [];
for (const item of collection.features) {
  const fips = String(item.id).padStart(5, "0");
  if (!fips.startsWith("37")) continue;
  features.push({
    type: "Feature",
    id: fips,
    properties: { fips, key: fips, name: item.properties.name },
    geometry: { type: item.geometry.type, coordinates: roundCoords(item.geometry.coordinates) },
  });
}
features.sort((a, b) => a.properties.name.localeCompare(b.properties.name));

await writeFile("data/nc-counties.json", JSON.stringify({ type: "FeatureCollection", features }));
console.log(`nc counties ${features.length}`);
