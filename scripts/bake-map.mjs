/**
 * Rebuild data/states.json and data/cities.json.
 * Not used at runtime or in the Docker image. The baked files are committed.
 *
 * City coordinates are filtered from GeoNames cities1000 (CC BY 4.0).
 * State shapes are us-atlas, derived from the U.S. Census Bureau.
 */
import { createWriteStream, existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { get } from "node:https";
import { pipeline } from "node:stream/promises";
import { feature } from "topojson-client";
import { FIPS_TO_STATE } from "../js/states.js";

const CITIES_URL = "https://download.geonames.org/export/dump/cities1000.zip";
const CITIES_ZIP = "/tmp/cities1000.zip";

/** Venue towns that fall under the GeoNames 1,000-person cutoff. */
const EXTRAS = [
  ["Bethel", "NY", 41.7009, -74.8698, 4000],
  ["Morrison", "CO", 39.6536, -105.1911, 800],
  ["George", "WA", 47.0812, -119.9715, 700],
  ["Uncasville", "CT", 41.434, -72.109, 2000],
  ["Burgettstown", "PA", 40.3815, -80.3912, 1400],
  ["Stateline", "NV", 38.962, -119.944, 800],
];

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const request = (target) => {
      get(target, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          request(res.headers.location);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`Download failed ${res.statusCode} for ${target}`));
          res.resume();
          return;
        }
        pipeline(res, createWriteStream(dest)).then(resolve, reject);
      }).on("error", reject);
    };
    request(url);
  });
}

async function loadCities() {
  if (!existsSync(CITIES_ZIP)) {
    console.log("Downloading GeoNames cities1000…");
    await download(CITIES_URL, CITIES_ZIP);
  }
  const { execFileSync } = await import("node:child_process");
  const text = execFileSync("unzip", ["-p", CITIES_ZIP, "cities1000.txt"], {
    maxBuffer: 64 * 1024 * 1024,
    encoding: "utf8",
  });
  const best = new Map();
  for (const line of text.split("\n")) {
    if (!line) continue;
    const p = line.split("\t");
    if (p[8] !== "US" || p[6] !== "P") continue;
    const abbr = p[10];
    if (!abbr || abbr.length !== 2) continue;
    const name = p[1].trim();
    if (!name) continue;
    const lat = Number(p[4]);
    const lon = Number(p[5]);
    const pop = Number(p[14]) || 0;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const key = `${name.toLowerCase()}|${abbr.toLowerCase()}`;
    const prev = best.get(key);
    if (!prev || pop > prev[4]) best.set(key, [name, abbr, round(lat), round(lon), pop]);
  }
  for (const extra of EXTRAS) {
    const key = `${extra[0].toLowerCase()}|${extra[1].toLowerCase()}`;
    if (!best.has(key)) best.set(key, [extra[0], extra[1], round(extra[2]), round(extra[3]), extra[4]]);
  }
  return [...best.values()].sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
}

function round(n) {
  return Math.round(n * 10000) / 10000;
}

const topo = JSON.parse(
  await import("node:fs").then((fs) => fs.readFileSync("node_modules/us-atlas/states-10m.json", "utf8")),
);
const collection = feature(topo, topo.objects.states);
const states = {
  type: "FeatureCollection",
  features: [],
};
for (const item of collection.features) {
  const id = String(item.id).padStart(2, "0");
  const meta = FIPS_TO_STATE[id];
  if (!meta) continue;
  states.features.push({
    type: "Feature",
    id,
    properties: { abbr: meta[0], name: meta[1] },
    geometry: item.geometry,
  });
}

await import("./bake-nc.mjs");

const cities = await loadCities();
await writeFile("data/states.json", JSON.stringify(states));
await writeFile("data/cities.json", JSON.stringify(cities));
console.log(`states ${states.features.length}, cities ${cities.length}`);
