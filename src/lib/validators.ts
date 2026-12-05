/**
 * Tiny rule engine for prompt validators. Rules are plain JSON (see
 * src/data/prompts.json and the README), so new prompts never need code.
 *
 *   { "all": [rule, …] }   every sub-rule passes
 *   { "any": [rule, …] }   at least one passes
 *   { "not": rule }        negation
 *   { "prop": "name", "op": "startsWith", "value": "M" }
 */
import type { Rule, Validator } from '../types';
import { asciiFold, getData, type City, type Country } from './data';

type Facts = Record<string, string | number | string[]>;

export function cityFacts(c: City): Facts {
  const letters = c.ascii.replace(/[^a-z]/g, '');
  return {
    name: c.ascii,
    nameLength: letters.length,
    words: c.ascii.split(/[\s-]+/).filter(Boolean).length,
    country: c.cc,
    countryName: asciiFold(c.country),
    continent: c.continent,
    lat: c.lat,
    lng: c.lng,
    pop: c.pop,
    elev: c.elev,
    tags: c.tags,
    rivers: c.rivers,
  };
}

export function countryFacts(c: Country): Facts {
  const letters = c.ascii.replace(/[^a-z]/g, '');
  return {
    name: c.ascii,
    nameLength: letters.length,
    words: c.ascii.split(/[\s-]+/).filter(Boolean).length,
    iso2: c.iso2,
    iso3: c.iso3,
    continent: c.continent,
    subregion: c.subregion,
    pop: c.pop,
    lat: c.label.lat,
    lng: c.label.lng,
    tags: c.tags,
  };
}

const norm = (v: unknown) => (typeof v === 'string' ? asciiFold(v) : v);
const regexCache = new Map<string, RegExp>();

export function evalRule(rule: Rule, facts: Facts): boolean {
  if ('all' in rule) return rule.all.every((r) => evalRule(r, facts));
  if ('any' in rule) return rule.any.some((r) => evalRule(r, facts));
  if ('not' in rule) return !evalRule(rule.not, facts);

  const actual = facts[rule.prop];
  if (actual === undefined) throw new Error(`Unknown validator prop "${rule.prop}"`);
  const a = norm(actual);
  const v = Array.isArray(rule.value) ? rule.value.map(norm) : norm(rule.value);

  switch (rule.op) {
    case 'eq': return a === v;
    case 'neq': return a !== v;
    case 'in': return Array.isArray(v) && v.includes(a as string | number);
    case 'nin': return Array.isArray(v) && !v.includes(a as string | number);
    case 'startsWith': return String(a).startsWith(String(v));
    case 'endsWith': return String(a).endsWith(String(v));
    case 'contains': return String(a).includes(String(v));
    case 'matches': {
      const src = String(rule.value);
      let re = regexCache.get(src);
      if (!re) regexCache.set(src, (re = new RegExp(src, 'i')));
      return re.test(String(a));
    }
    case 'gt': return Number(a) > Number(v);
    case 'gte': return Number(a) >= Number(v);
    case 'lt': return Number(a) < Number(v);
    case 'lte': return Number(a) <= Number(v);
    case 'has': {
      const list = (Array.isArray(actual) ? actual : []).map((x) => asciiFold(String(x)));
      return Array.isArray(v) ? v.some((x) => list.includes(String(x))) : list.includes(String(v));
    }
  }
}

export function cityPasses(v: Validator, c: City): boolean {
  return evalRule(v.rule, cityFacts(c));
}
export function countryPasses(v: Validator, c: Country): boolean {
  return evalRule(v.rule, countryFacts(c));
}

/** Every valid answer for a validator (used by the simulated crowd and the "deep cuts" hint). */
const candidateCache = new WeakMap<Validator, (City | Country)[]>();
export function validCandidates(v: Validator): (City | Country)[] {
  let hit = candidateCache.get(v);
  if (!hit) {
    const d = getData();
    hit = v.target === 'city' ? d.cities.filter((c) => cityPasses(v, c)) : d.countries.filter((c) => countryPasses(v, c));
    candidateCache.set(v, hit);
  }
  return hit;
}

export function answerKey(target: 'city' | 'country', item: City | Country): string {
  return target === 'city' ? `city:${(item as City).id}` : `country:${(item as Country).iso3}`;
}

export function answerLabel(target: 'city' | 'country', item: City | Country): string {
  return target === 'city' ? `${item.name}, ${(item as City).country}` : item.name;
}
