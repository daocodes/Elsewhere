# Elsewhere ✈️

A daily geography trip. Six pins, about two minutes, the same trip for everyone. No account needed.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/
```

## The game

Each day's trip has six rounds, always in this order:

| # | Round | What you do | Scored by |
|---|-------|-------------|-----------|
| 1 | 💎 **Rare Pin** | Pin a city that fits a rule ("starts with M") | Rarity: fewer players picked it → more miles |
| 2 | 🎯 **Bullseye** | Find a place ("Find Nairobi") | `1000 × exp(−km / 1500)`, full marks within 25 km |
| 3 | 🧩 **Constraint Pin** | Pin a city or country that fits a rule ("a landlocked country") | Rarity |
| 4 | 🧭 **Gut Check** | Spatial reasoning (midpoints, antipodes, headings) | `1000 × exp(−km / 800)`, full marks within 25 km |
| 5 | 👥 **Crowd Pin** | An opinion question ("perfect honeymoon?") | Share of the crowd within 500 km of you |
| 6 | 🃏 **Wildcard** | A harder Rare Pin with no borders and 15 s on the clock | Rarity × 2 |

Rounds are 20 s (15 s for the Wildcard). Tap to place a pin, move it as often as you like, then confirm. If time runs out
with a pin on the map, that pin is submitted. With no pin, the round scores 0.

**Rarity tiers** (share of players who chose the same answer): Tourist Trap >20% → 100 · Well-Trodden 10–20% → 300 ·
Scenic Route 5–10% → 500 · Off the Beaten Path 2–5% → 700 · Hidden Gem 0.5–2% → 900 · Uncharted <0.5% → 1000.
Invalid answers score 0. City rounds snap your pin to the nearest 100k+ city within 50 km, preferring a city that passes the
rule, so aiming at a small valid city next to a big invalid one still works.

**Crowd Pin** score is `1000 × (1 − exp(−share / 0.08))`, where `share` is the fraction of crowd pins within 500 km.

**Ranks** (total of max 7,000): Tourist <1,500 · Backpacker · Explorer · Cartographer · Off the Map 6,000+.
**Emoji** per round (normalized to /1000): 🟣 ≥900 · 🟢 ≥650 · 🔵 ≥400 · 🟡 ≥150 · ⚫ miss.

All tunables (launch date, timers, scales, radii, crowd size) live in [`src/config.ts`](src/config.ts).

## Project structure

```
scripts/
  build-data.mjs         downloads Natural Earth + GeoNames, writes src/data/*.json
  check-prompts.mjs      validates every prompt against the data, previews the next week
src/
  config.ts              launch date, timers, scoring constants
  types.ts               prompt / validator / result types
  data/
    prompts.json         ~30 prompts per round type (the content of the game)
    cities.json          5,871 cities ≥100k pop: name, country, lat/lng, pop, elevation, tags, rivers
    countries.json       242 Natural Earth 1:50m countries (simplified) with iso codes, continent, tags
    land.json            borderless land polygons for the Wildcard basemap (lazy-loaded)
  lib/
    puzzle.ts            date → puzzle: picks one prompt per round type, deterministically
    date.ts              local-date keys, puzzle numbers (days since LAUNCH_DATE)
    rng.ts               seeded RNG (xmur3 + mulberry32) + weighted sampler
    validators.ts        the JSON rule engine
    geo.ts               Turf wrappers: distance, midpoint, arcs, snapping, point-in-polygon
    evaluate.ts          pin → score + reveal data, per round type
    scoring.ts           tiers, ranks, emoji, round metadata
    storage.ts           localStorage: today's progress, lifetime stats
    data.ts              loads the JSON and derives fields (fame weights, ascii names)
  crowd/
    CrowdStore.ts        the interface the game talks to
    SimulatedCrowdStore.ts   seeded fake crowd (default)
    SupabaseCrowdStore.ts    stub for a real backend (TODO)
    localSubmissions.ts  the player's own answers, merged into any crowd
    index.ts             picks the store (VITE_CROWD_BACKEND)
  components/            GameMap (Leaflet), Timer, RoundCard (plane), RevealSheet,
                         Passport, StatsModal, HowToPlay, Modal
  App.tsx                the game loop / phase state machine
  styles.css             the paper-and-stamps theme
```

### Daily determinism

`puzzle # = days between LAUNCH_DATE and the player's local date` (a new trip starts at local midnight, like Wordle).
For each round type, the prompt pool is shuffled with an RNG seeded by `elsewhere:<type>:cycle:<n>` and walked in
order, so a prompt never repeats until its whole pool has been used. The simulated crowd is seeded by the date and
round. The same date always produces the same puzzle and the same crowd.

### Persistence (localStorage only)

* `elsewhere:v1:progress:<puzzle>`: results so far, when the current round's timer started, and any unconfirmed pin.
  A refresh mid-round resumes with the *remaining* time (refreshing doesn't reset the clock). A finished day shows the
  passport, with no replays.
* `elsewhere:v1:stats`: trips, total miles (for the average), current and best streak, best score, and rank histogram.
* `elsewhere:v1:submissions`: your own answers, mixed into the crowd.

## Prompts & validators

All game content is in [`src/data/prompts.json`](src/data/prompts.json), one array per round type. No prompt needs
code. Run `npm run check-prompts` after editing: it fails on unknown props, duplicate ids, or rules with fewer than 5
valid answers, and shows the simulated crowd's top picks for each prompt.

### Rarity rounds (`rare`, `constraint`, `wildcard`)

```json
{ "id": "rare-eu-b", "text": "A European city that starts with B",
  "validator": { "target": "city", "rule": { "all": [
    { "prop": "continent", "op": "eq", "value": "Europe" },
    { "prop": "name", "op": "startsWith", "value": "B" } ] } } }
```

`target` says what the pin resolves to:

* `"city"`: the pin snaps to a city within 50 km. Answers are grouped by city.
* `"country"`: the country under the pin (point-in-polygon), with the snapped city's country as a fallback for
  pins just off a coast. Answers are grouped by country.

A **rule** is either a comparison `{ "prop", "op", "value" }` or a combinator: `{ "all": [...] }`, `{ "any": [...] }`,
`{ "not": rule }`. String comparisons are case- and accent-insensitive (`São Paulo` matches `"sao"`).

| op | meaning |
|----|---------|
| `eq` `neq` | equals / not equal |
| `in` `nin` | value is / isn't in a list |
| `startsWith` `endsWith` `contains` | string tests |
| `matches` | case-insensitive regex, e.g. `"^([a-z]).*\\1$"` (same first and last letter) |
| `gt` `gte` `lt` `lte` | numeric |
| `has` | array prop (`tags`, `rivers`) contains the value (or any of a list) |

**City props:** `name`, `nameLength` (letters only), `words`, `country` (ISO-2), `countryName`, `continent`, `lat`,
`lng`, `pop`, `elev` (m), `tags` (`capital`, `coastal`, `river`), `rivers` (e.g. `"Danube"`, `"Nile"`, `"Yangtze"`).

**Country props:** `name`, `nameLength`, `words`, `iso2`, `iso3`, `continent`, `subregion`, `pop`, `lat`/`lng`
(label point), `tags` (`landlocked`, `island`, `equator`, `southern`).

Continents: `Africa`, `Asia`, `Europe`, `North America`, `South America`, `Oceania`, `Antarctica`.

### Distance rounds (`bullseye`, `gutcheck`)

```json
{ "id": "gc-tokyo-london", "text": "Halfway between Tokyo and London",
  "answer": { "type": "midpoint",
    "a": { "label": "Tokyo",  "lat": 35.6762, "lng": 139.6503 },
    "b": { "label": "London", "lat": 51.5074, "lng": -0.1278 } } }
```

| `answer.type` | fields | computed as |
|---|---|---|
| `point` | `lat`, `lng`, `label` | fixed / precomputed (e.g. pole of inaccessibility) |
| `midpoint` | `a`, `b` | great-circle midpoint (`turf.midpoint`); reveal draws the A–B arc |
| `antipode` | `of` | `(-lat, lng+180)` |
| `destination` | `from`, `distanceKm`, `bearing` | rhumb line ("due east" stays due east) |
| `centroid` | `points[]` | centroid of the points; reveal draws the polygon |

Every type takes an optional `label`.

### Crowd round (`crowd`)

```json
{ "id": "cr-pizza", "text": "Where is the best pizza in the world?",
  "hotspots": [ { "label": "Naples", "lat": 40.85, "lng": 14.27, "weight": 12, "spreadKm": 80 }, ... ] }
```

`hotspots` drive the *simulated* crowd: 80% of fake players pick a hotspot by `weight` and scatter around it
(normal distribution with σ = `spreadKm`, default 150 km), and 20% pin a random famous city. With a real backend,
hotspots only label the reveal.

## Crowd data

The game only uses the `CrowdStore` interface ([`src/crowd/CrowdStore.ts`](src/crowd/CrowdStore.ts)):

```ts
interface CrowdStore {
  getAnswers(puzzleId: number, round: number): Promise<CrowdAnswer[]>;   // includes your own, flagged `own`
  submitAnswer(puzzleId: number, round: number, answer: CrowdAnswer): Promise<void>;
}
interface CrowdAnswer { lat: number; lng: number; key: string | null; label?: string; own?: boolean }
```

`key` is the discrete answer for rarity rounds (`"city:2643743"`, `"country:FRA"`), or `null`.

**`SimulatedCrowdStore`** (default) generates 2,000 answers per round, seeded by date and round:

* Rarity rounds sample the valid answers weighted by *fame*: `(pop/100k)^0.6 × 2 (capitals) × 12 (a hand-picked list
  of cities players reach for first)`, plus 18% uniform "deep cuts" for the long tail. Madrid, Moscow and Mexico City
  are common. Diourbel is Uncharted.
* Distance rounds scatter guesses log-normally around the answer (typical miss: 350 km for Bullseye, 900 km for Gut
  Check), plus 8% wild guesses.
* Crowd rounds use the prompt's hotspots (above).

Your own submission is stored in localStorage and merged in.

### Adding a real backend (e.g. Supabase)

> **TODO(backend)**: see [`src/crowd/SupabaseCrowdStore.ts`](src/crowd/SupabaseCrowdStore.ts) for the table schema, RLS
> policies and commented-out client code.

1. `npm install @supabase/supabase-js`, create the `answers` table from the stub's SQL.
2. Fill in `SupabaseCrowdStore` (the query and upsert are sketched in comments).
3. Copy `.env.example` to `.env.local` and set `VITE_CROWD_BACKEND=supabase`, `VITE_SUPABASE_URL`,
   `VITE_SUPABASE_ANON_KEY`.

Any other backend works the same way: implement the two methods and register the class in
[`src/crowd/index.ts`](src/crowd/index.ts). For scale, have the server return pre-aggregated counts per `key` plus a
~2,000-point sample for the heatmap. While real player counts are low, blend in simulated answers so rarity scores
aren't noisy.

## Map & data

* **Basemap.** By default the map is drawn from the bundled Natural Earth countries (paper-colored land, faint
  borders, a light graticule, **no labels**). It needs no API key and works offline. The Wildcard swaps in
  borderless land polygons and hides the graticule.
  *Note:* CARTO's Positron tiles (including `light_nolabels`) now return an "API key required" image without a key.
  If you have a CARTO key, or prefer any other raster tiles, set
  `VITE_TILE_URL=https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png?api_key=…`
  (and optionally `VITE_TILE_ATTRIBUTION`).
* **Rebuilding data.** `npm run build-data` downloads the raw sources into `data-raw/` (git-ignored; `--force` to
  re-download) and regenerates `src/data/{cities,countries,land}.json`:
  * GeoNames `cities15000` → cities with population ≥100k, excluding neighbourhoods/historical places
    (`PPLX`, `PPLH`, …). Tagged `capital` (`PPLC`), `coastal` (≤20 km from the 1:50m coastline) and with any major
    river within 12 km (1:50m river centerlines, Nile branches folded into "Nile").
  * Natural Earth 1:50m admin-0 countries, simplified to ~2 km. `landlocked` and `island` come from hand lists in
    the script. `equator` and `southern` are computed from the geometry.
  * Natural Earth 1:50m land (islands under 300 km² dropped).

Data credits: [GeoNames](https://www.geonames.org/) (CC BY 4.0), [Natural Earth](https://www.naturalearthdata.com/)
(public domain).

## Deploying

The build is a fully static site (`base: './'`, so it works from a sub-path):

* **Vercel / Netlify:** framework "Vite", build `npm run build`, output `dist`.
* **GitHub Pages:** `npm run build` and publish `dist/` (e.g. with `actions/deploy-pages`).

Set `VITE_SITE_URL` to the public URL so the share text links there (it defaults to the page's own URL).

## Development helpers

* `?date=YYYY-MM-DD` (dev server only) previews another day's trip. It's compiled out of production builds.
* `window.__elsewhereMap` (dev only) exposes the Leaflet map, for scripted play-testing.
* To replay today while developing, clear `elsewhere:v1:*` keys in localStorage.
# Elsewhere
