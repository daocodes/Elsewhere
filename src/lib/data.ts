import type { Feature, MultiPolygon, Polygon } from 'geojson';
import type { LatLng } from '../types';

export interface City extends LatLng {
  id: number;
  name: string;
  /** Lower-case ASCII name used by validators. */
  ascii: string;
  cc: string;
  country: string;
  continent: string;
  pop: number;
  elev: number;
  tags: string[];
  rivers: string[];
  /** How likely a typical player is to think of this city (used by the simulated crowd). */
  fame: number;
}

export interface Country {
  name: string;
  ascii: string;
  iso2: string;
  iso3: string;
  continent: string;
  subregion: string;
  pop: number;
  tags: string[];
  label: LatLng;
  bbox: [number, number, number, number];
  feature: Feature<Polygon | MultiPolygon>;
  fame: number;
}

export interface GeoData {
  cities: City[];
  countries: Country[];
  countryByIso2: Map<string, Country>;
}

interface RawCities {
  countries: Record<string, { name: string; continent: string }>;
  cities: { i: number; n: string; a?: string; c: string; y: number; x: number; p: number; e: number; t?: string[]; r?: string[] }[];
}
interface RawCountryProps {
  name: string;
  iso2: string;
  iso3: string;
  continent: string;
  subregion: string;
  pop: number;
  tags: string[];
  label: [number, number];
}

/** Cities players reach for first. Boosts their weight in the simulated crowd. */
const FAMOUS_CITIES = new Set([
  'London,GB', 'Paris,FR', 'New York City,US', 'Tokyo,JP', 'Rome,IT', 'Madrid,ES', 'Barcelona,ES', 'Berlin,DE',
  'Sydney,AU', 'Melbourne,AU', 'Los Angeles,US', 'Chicago,US', 'San Francisco,US', 'Miami,US', 'Boston,US',
  'Seattle,US', 'Las Vegas,US', 'Toronto,CA', 'Vancouver,CA', 'Montreal,CA', 'Mexico City,MX', 'Rio de Janeiro,BR',
  'São Paulo,BR', 'Buenos Aires,AR', 'Lima,PE', 'Bogotá,CO', 'Santiago,CL', 'Cairo,EG', 'Cape Town,ZA',
  'Johannesburg,ZA', 'Nairobi,KE', 'Lagos,NG', 'Casablanca,MA', 'Marrakesh,MA', 'Istanbul,TR', 'Dubai,AE',
  'Moscow,RU', 'Saint Petersburg,RU', 'Beijing,CN', 'Shanghai,CN', 'Hong Kong,HK', 'Seoul,KR', 'Bangkok,TH',
  'Singapore,SG', 'Mumbai,IN', 'Delhi,IN', 'New Delhi,IN', 'Jakarta,ID', 'Manila,PH', 'Kyoto,JP', 'Osaka,JP',
  'Amsterdam,NL', 'Brussels,BE', 'Vienna,AT', 'Prague,CZ', 'Budapest,HU', 'Warsaw,PL', 'Athens,GR', 'Lisbon,PT',
  'Dublin,IE', 'Edinburgh,GB', 'Manchester,GB', 'Milan,IT', 'Venice,IT', 'Florence,IT', 'Naples,IT', 'Munich,DE',
  'Hamburg,DE', 'Zurich,CH', 'Geneva,CH', 'Stockholm,SE', 'Oslo,NO', 'Copenhagen,DK', 'Helsinki,FI',
  'Auckland,NZ', 'Honolulu,US', 'Havana,CU', 'Jerusalem,IL', 'Tehran,IR', 'Baghdad,IQ', 'Karachi,PK', 'Dhaka,BD',
  'Kathmandu,NP', 'Hanoi,VN', 'Ho Chi Minh City,VN', 'Kuala Lumpur,MY', 'Taipei,TW', 'Perth,AU', 'Brisbane,AU',
  'Houston,US', 'Dallas,US', 'Denver,US', 'Atlanta,US', 'Washington,US', 'Philadelphia,US', 'New Orleans,US',
  'Detroit,US', 'Phoenix,US', 'San Diego,US', 'Marseille,FR', 'Lyon,FR', 'Seville,ES', 'Valencia,ES', 'Kyiv,UA',
  'Reykjavík,IS', 'Anchorage,US', 'Nashville,US', 'Austin,US', 'Minneapolis,US', 'Quebec,CA', 'Calgary,CA',
]);

const FAMOUS_COUNTRIES = new Set([
  'USA', 'CAN', 'MEX', 'BRA', 'ARG', 'GBR', 'FRA', 'DEU', 'ITA', 'ESP', 'RUS', 'CHN', 'JPN', 'IND', 'AUS',
  'EGY', 'ZAF', 'SWE', 'NOR', 'GRC', 'TUR', 'KOR', 'CHE', 'AUT', 'NLD', 'PER', 'CHL', 'NZL', 'KEN', 'THA',
]);

export function asciiFold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

let data: GeoData | null = null;

export async function loadData(): Promise<GeoData> {
  if (data) return data;
  const [citiesMod, countriesMod] = await Promise.all([import('../data/cities.json'), import('../data/countries.json')]);
  const rawCities = citiesMod.default as unknown as RawCities;
  const rawCountries = countriesMod.default as unknown as { features: Feature<Polygon | MultiPolygon, RawCountryProps>[] };

  const cities: City[] = rawCities.cities.map((c) => {
    const meta = rawCities.countries[c.c] ?? { name: c.c, continent: 'Unknown' };
    const tags = c.t ?? [];
    const famous = FAMOUS_CITIES.has(`${c.n},${c.c}`) || FAMOUS_CITIES.has(`${c.a ?? ''},${c.c}`);
    return {
      id: c.i,
      name: c.n,
      ascii: asciiFold(c.a ?? c.n),
      cc: c.c,
      country: meta.name,
      continent: meta.continent,
      lat: c.y,
      lng: c.x,
      pop: c.p,
      elev: c.e,
      tags,
      rivers: c.r ?? [],
      fame: Math.pow(c.p / 1e5, 0.6) * (tags.includes('capital') ? 2 : 1) * (famous ? 12 : 1),
    };
  });

  const countries: Country[] = rawCountries.features.map((f) => {
    const p = f.properties;
    return {
      name: p.name,
      ascii: asciiFold(p.name),
      iso2: p.iso2,
      iso3: p.iso3,
      continent: p.continent,
      subregion: p.subregion,
      pop: p.pop,
      tags: p.tags,
      label: { lng: p.label[0], lat: p.label[1] },
      bbox: bboxOf(f),
      feature: f,
      fame: Math.pow(Math.max(p.pop, 1e4) / 1e6, 0.5) * (FAMOUS_COUNTRIES.has(p.iso3) ? 4 : 1),
    };
  });

  data = { cities, countries, countryByIso2: new Map(countries.map((c) => [c.iso2, c])) };
  return data;
}

export function getData(): GeoData {
  if (!data) throw new Error('Geo data not loaded yet: call loadData() first');
  return data;
}

function bboxOf(f: Feature<Polygon | MultiPolygon>): [number, number, number, number] {
  let minX = 180, minY = 90, maxX = -180, maxY = -90;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) {
    for (const [x, y] of poly[0]) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return [minX, minY, maxX, maxY];
}
