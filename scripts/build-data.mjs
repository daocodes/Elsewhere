#!/usr/bin/env node
/**
 * Builds the static data files the game bundles:
 *
 *   src/data/cities.json     GeoNames cities with population >= 100k, tagged
 *                            (capital / coastal / river names) + country names
 *   src/data/countries.json  Natural Earth 1:50m admin-0 countries, simplified,
 *                            with iso codes, continent, population and tags
 *   src/data/land.json       Natural Earth 1:50m land, simplified (no borders),
 *                            used as the Wildcard round's basemap
 *
 * Raw downloads are cached in ./data-raw (git-ignored). Pass --force to
 * re-download them.
 *
 *   npm run build-data
 */
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import * as turf from '@turf/turf';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'data-raw');
const OUT = path.join(ROOT, 'src', 'data');
const FORCE = process.argv.includes('--force');

const MIN_POPULATION = 100_000;
const COASTAL_KM = 20;
const RIVER_KM = 12;

const NE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
const SOURCES = {
  cities: { url: 'https://download.geonames.org/export/dump/cities15000.zip', file: 'cities15000.zip' },
  countryInfo: { url: 'https://download.geonames.org/export/dump/countryInfo.txt', file: 'countryInfo.txt' },
  countries: { url: NE + 'ne_50m_admin_0_countries.geojson', file: 'ne_50m_admin_0_countries.geojson' },
  land: { url: NE + 'ne_50m_land.geojson', file: 'ne_50m_land.geojson' },
  coastline: { url: NE + 'ne_50m_coastline.geojson', file: 'ne_50m_coastline.geojson' },
  rivers: { url: NE + 'ne_50m_rivers_lake_centerlines.geojson', file: 'ne_50m_rivers_lake_centerlines.geojson' },
};

// Hand-maintained lists (geometry alone can't tell us these reliably).
const LANDLOCKED = new Set([
  'AFG', 'AND', 'ARM', 'AUT', 'AZE', 'BLR', 'BTN', 'BOL', 'BWA', 'BFA', 'BDI', 'CAF', 'TCD', 'CZE', 'ETH',
  'HUN', 'KAZ', 'XKX', 'KGZ', 'LAO', 'LSO', 'LIE', 'LUX', 'MWI', 'MLI', 'MDA', 'MNG', 'NPL', 'NER', 'MKD',
  'PRY', 'RWA', 'SMR', 'SRB', 'SVK', 'SSD', 'SWZ', 'CHE', 'TJK', 'TKM', 'UGA', 'UZB', 'VAT', 'ZMB', 'ZWE',
]);
const ISLAND_NATIONS = new Set([
  'ATG', 'BHS', 'BHR', 'BRB', 'CPV', 'COM', 'CUB', 'CYP', 'DMA', 'FJI', 'GRD', 'ISL', 'IDN', 'IRL', 'JAM',
  'JPN', 'KIR', 'MDG', 'MDV', 'MLT', 'MHL', 'MUS', 'FSM', 'NRU', 'NZL', 'PLW', 'PHL', 'KNA', 'LCA', 'VCT',
  'WSM', 'STP', 'SYC', 'SGP', 'SLB', 'LKA', 'TON', 'TTO', 'TUV', 'VUT', 'GBR', 'TWN', 'BRN', 'TLS', 'PNG',
  'HTI', 'DOM',
]);
// GeoNames feature codes that are neighbourhoods / historical / abandoned places.
const SKIP_FEATURE_CODES = new Set(['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH']);
// Natural Earth splits some rivers into branches; also index them under the common name.
const RIVER_ALIASES = {
  'Damietta Branch': 'Nile', 'Rosetta Branch': 'Nile', 'Blue Nile': 'Nile', 'White Nile': 'Nile',
  Amazonas: 'Amazon', 'Irrawaddy Delta': 'Ayeyarwady',
};
const CONTINENTS = {
  AF: 'Africa', AS: 'Asia', EU: 'Europe', NA: 'North America', SA: 'South America', OC: 'Oceania', AN: 'Antarctica',
};

async function download({ url, file }) {
  const dest = path.join(RAW, file);
  if (!FORCE && fs.existsSync(dest)) return dest;
  process.stdout.write(`  downloading ${url} … `);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log('ok');
  return dest;
}

const round = (n, d) => Math.round(n * 10 ** d) / 10 ** d;
function roundCoords(geom, d) {
  const walk = (c) => (typeof c[0] === 'number' ? [round(c[0], d), round(c[1], d)] : c.map(walk));
  return { ...geom, coordinates: walk(geom.coordinates) };
}

/** Spatial index of line segments on a 1° grid for fast "distance to nearest line" queries. */
function buildSegmentIndex(features, getName = () => null) {
  const grid = new Map();
  const add = (key, seg) => {
    let bucket = grid.get(key);
    if (!bucket) grid.set(key, (bucket = []));
    bucket.push(seg);
  };
  for (const f of features) {
    const name = getName(f);
    const lines = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
    for (const line of lines) {
      for (let i = 0; i < line.length - 1; i++) {
        const [x1, y1] = line[i];
        const [x2, y2] = line[i + 1];
        const seg = { x1, y1, x2, y2, name };
        const minX = Math.floor(Math.min(x1, x2)), maxX = Math.floor(Math.max(x1, x2));
        const minY = Math.floor(Math.min(y1, y2)), maxY = Math.floor(Math.max(y1, y2));
        for (let gx = minX; gx <= maxX; gx++) for (let gy = minY; gy <= maxY; gy++) add(`${gx},${gy}`, seg);
      }
    }
  }
  return grid;
}

/** All segments within `km` of a point → [{ name, km }]. Local equirectangular projection. */
function segmentsNear(grid, lng, lat, km) {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180);
  const ky = 110.57;
  const reachX = Math.ceil(km / Math.max(kx, 1)) + 1;
  const reachY = Math.ceil(km / ky) + 1;
  const gx0 = Math.floor(lng), gy0 = Math.floor(lat);
  const hits = [];
  const seen = new Set();
  for (let gx = gx0 - reachX; gx <= gx0 + reachX; gx++) {
    for (let gy = gy0 - reachY; gy <= gy0 + reachY; gy++) {
      for (const s of grid.get(`${gx},${gy}`) ?? []) {
        if (seen.has(s)) continue;
        seen.add(s);
        const ax = (s.x1 - lng) * kx, ay = (s.y1 - lat) * ky;
        const bx = (s.x2 - lng) * kx, by = (s.y2 - lat) * ky;
        const dx = bx - ax, dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
        const d = Math.hypot(ax + t * dx, ay + t * dy);
        if (d <= km) hits.push({ name: s.name, km: d });
      }
    }
  }
  return hits;
}

async function main() {
  fs.mkdirSync(RAW, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  console.log('Fetching raw sources (cached in data-raw/)');
  const files = {};
  for (const [k, src] of Object.entries(SOURCES)) files[k] = await download(src);

  // ---- Country metadata from GeoNames ------------------------------------
  const countryMeta = {};
  for (const line of fs.readFileSync(files.countryInfo, 'utf8').split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const c = line.split('\t');
    countryMeta[c[0]] = { iso3: c[1], name: c[4], continent: CONTINENTS[c[8]] ?? c[8] };
  }

  // ---- Natural Earth countries -------------------------------------------
  const neCountries = JSON.parse(fs.readFileSync(files.countries, 'utf8'));
  const countryFeatures = [];
  for (const f of neCountries.features) {
    const p = f.properties;
    let iso2 = p.ISO_A2_EH && p.ISO_A2_EH !== '-99' ? p.ISO_A2_EH : p.ISO_A2;
    let iso3 = p.ISO_A3_EH && p.ISO_A3_EH !== '-99' ? p.ISO_A3_EH : p.ISO_A3;
    if (iso3 === '-99') iso3 = p.ADM0_A3;
    if (iso2 === '-99') iso2 = Object.keys(countryMeta).find((k) => countryMeta[k].iso3 === iso3) ?? iso3.slice(0, 2);
    if (p.ADM0_A3 === 'KOS') { iso2 = 'XK'; iso3 = 'XKX'; }
    const meta = countryMeta[iso2];
    const tags = [];
    if (LANDLOCKED.has(iso3)) tags.push('landlocked');
    if (ISLAND_NATIONS.has(iso3)) tags.push('island');
    const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    if (polys.some((poly) => {
      const lats = poly[0].map((c) => c[1]);
      return Math.min(...lats) < 0 && Math.max(...lats) > 0;
    })) tags.push('equator');
    if (polys.every((poly) => poly[0].every((c) => c[1] < 0))) tags.push('southern');

    const simplified = turf.simplify(f, { tolerance: 0.02, highQuality: false });
    countryFeatures.push({
      type: 'Feature',
      properties: {
        name: p.NAME,
        iso2,
        iso3,
        continent: meta?.continent ?? p.CONTINENT,
        subregion: p.SUBREGION,
        pop: p.POP_EST,
        tags,
        label: [round(p.LABEL_X, 3), round(p.LABEL_Y, 3)],
      },
      geometry: roundCoords(simplified.geometry, 2),
    });
  }
  fs.writeFileSync(path.join(OUT, 'countries.json'), JSON.stringify({ type: 'FeatureCollection', features: countryFeatures }));

  // ---- Land (borderless basemap for the Wildcard) ------------------------
  const land = JSON.parse(fs.readFileSync(files.land, 'utf8'));
  const landOut = {
    type: 'FeatureCollection',
    features: land.features.filter((f) => turf.area(f) > 300e6).map((f) => ({
      type: 'Feature',
      properties: {},
      geometry: roundCoords(turf.simplify(f, { tolerance: 0.03 }).geometry, 2),
    })),
  };
  fs.writeFileSync(path.join(OUT, 'land.json'), JSON.stringify(landOut));

  // ---- Cities -------------------------------------------------------------
  const coastIndex = buildSegmentIndex(JSON.parse(fs.readFileSync(files.coastline, 'utf8')).features);
  const riverFeatures = JSON.parse(fs.readFileSync(files.rivers, 'utf8')).features.filter(
    (f) => String(f.properties.featurecla).includes('River') && f.properties.name && !/canal/i.test(f.properties.name),
  );
  const riverIndex = buildSegmentIndex(riverFeatures, (f) => f.properties.name_en || f.properties.name);

  const zip = unzipSync(new Uint8Array(fs.readFileSync(files.cities)));
  const txt = strFromU8(zip['cities15000.txt']);
  const cities = [];
  const usedCountries = new Set();
  for (const line of txt.split('\n')) {
    if (!line) continue;
    const c = line.split('\t');
    const pop = Number(c[14]);
    if (pop < MIN_POPULATION || SKIP_FEATURE_CODES.has(c[7])) continue;
    const lat = Number(c[4]), lng = Number(c[5]);
    const elev = c[15] !== '' ? Number(c[15]) : Number(c[16]);
    const tags = [];
    if (c[7] === 'PPLC') tags.push('capital');
    if (segmentsNear(coastIndex, lng, lat, COASTAL_KM).length) tags.push('coastal');
    const rivers = [...new Set(segmentsNear(riverIndex, lng, lat, RIVER_KM).flatMap((h) => [h.name, RIVER_ALIASES[h.name]]).filter(Boolean))];
    if (rivers.length) tags.push('river');
    const city = { i: Number(c[0]), n: c[1], c: c[8], y: round(lat, 4), x: round(lng, 4), p: pop, e: elev > -500 && elev < 9000 ? elev : 0 };
    if (c[2] && c[2] !== c[1]) city.a = c[2];
    if (tags.length) city.t = tags;
    if (rivers.length) city.r = rivers;
    cities.push(city);
    usedCountries.add(c[8]);
  }
  cities.sort((a, b) => b.p - a.p);
  const countries = {};
  for (const cc of [...usedCountries].sort()) {
    countries[cc] = { name: countryMeta[cc]?.name ?? cc, continent: countryMeta[cc]?.continent ?? 'Unknown' };
  }
  fs.writeFileSync(path.join(OUT, 'cities.json'), JSON.stringify({ countries, cities }));

  // ---- Report -------------------------------------------------------------
  const size = (f) => `${(fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0)} KB`;
  const count = (t) => cities.filter((c) => c.t?.includes(t)).length;
  console.log(`cities.json     ${cities.length} cities (${count('capital')} capitals, ${count('coastal')} coastal, ${count('river')} on rivers) — ${size('cities.json')}`);
  console.log(`countries.json  ${countryFeatures.length} countries — ${size('countries.json')}`);
  console.log(`land.json       ${landOut.features.length} polygons — ${size('land.json')}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
