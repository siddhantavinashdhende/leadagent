import { get, run } from '../../db';
import { config } from '../../env';
import type { Candidate, OsmTag, Socials } from '../../types';
import { jsonParse } from '../../util';
import { safeFetch, throttle } from '../fetcher';

// Free business listings from OpenStreetMap: Nominatim for geocoding, Overpass for queries.
// Both are community services; requests are cached and spaced out per their usage policies.

interface GeoResult {
  displayName: string;
  areaId: number | null;
  bbox: [number, number, number, number] | null; // south, west, north, east
  lat: number;
  lon: number;
  city: string | null;
  country: string | null;
}

export async function geocode(location: string): Promise<GeoResult | null> {
  const key = location.trim().toLowerCase();
  const cached = get<{ result: string }>('SELECT result FROM geocache WHERE query = ?', key);
  if (cached) return jsonParse<GeoResult | null>(cached.result, null);

  await throttle('nominatim', 1_100);
  const url = `${config.nominatimUrl()}/search?format=jsonv2&limit=1&addressdetails=1&q=${encodeURIComponent(location)}`;
  const res = await safeFetch(url, { headers: { accept: 'application/json' }, timeoutMs: 20_000 });
  const rows = JSON.parse(res.text) as Array<{
    osm_type: string;
    osm_id: number | string;
    display_name: string;
    lat: string;
    lon: string;
    boundingbox?: [string, string, string, string];
    address?: Record<string, string>;
  }>;
  let result: GeoResult | null = null;
  if (rows.length) {
    const r = rows[0];
    const id = Number(r.osm_id);
    const bb = r.boundingbox?.map(Number);
    result = {
      displayName: r.display_name,
      areaId: r.osm_type === 'relation' ? 3600000000 + id : r.osm_type === 'way' ? 2400000000 + id : null,
      bbox: bb && bb.every(Number.isFinite) ? [bb[0], bb[2], bb[1], bb[3]] : null,
      lat: Number(r.lat),
      lon: Number(r.lon),
      city: r.address?.city ?? r.address?.town ?? r.address?.village ?? r.address?.county ?? null,
      country: r.address?.country ?? null,
    };
  }
  run('INSERT OR REPLACE INTO geocache (query, result) VALUES (?, ?)', key, JSON.stringify(result));
  return result;
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

export function buildOverpassQuery(geo: GeoResult, tags: OsmTag[], limit: number): string {
  let header = '';
  let scope: string;
  if (geo.areaId) {
    header = `area(id:${geo.areaId})->.searchArea;`;
    scope = '(area.searchArea)';
  } else if (geo.bbox) {
    const [s, w, n, e] = geo.bbox;
    scope = `(${s},${w},${n},${e})`;
  } else {
    scope = `(around:15000,${geo.lat},${geo.lon})`;
  }
  const filters = tags
    .map((t) => `nwr["${esc(t.key)}"${t.value === '*' ? '' : `="${esc(t.value)}"`}]["name"]${scope};`)
    .join('');
  return `[out:json][timeout:90];${header}(${filters});out tags ${limit};`;
}

function first(value: string | undefined): string | null {
  if (!value) return null;
  return value.split(';')[0].trim() || null;
}

const CATEGORY_KEYS = ['amenity', 'shop', 'office', 'craft', 'healthcare', 'tourism', 'leisure', 'industrial', 'man_made', 'sport'];

function toCandidate(el: { type: string; id: number; tags?: Record<string, string> }, geo: GeoResult, location: string): Candidate | null {
  const t = el.tags ?? {};
  if (!t.name) return null;
  if (t.disused === 'yes' || t['disused:shop'] || t['abandoned'] === 'yes') return null;
  const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  // The query was limited to this area, so the searched place is a safe fallback for the city.
  const city = t['addr:city'] ?? geo.city ?? (location.split(',')[0].trim() || null);
  const address = [street, t['addr:suburb'], city, t['addr:postcode']].filter(Boolean).join(', ') || null;
  const catKey = CATEGORY_KEYS.find((k) => t[k]);
  const socials: Socials = {};
  if (t['contact:facebook']) socials.facebook = t['contact:facebook'];
  if (t['contact:instagram']) socials.instagram = t['contact:instagram'];
  if (t['contact:linkedin']) socials.linkedin = t['contact:linkedin'];
  if (t['contact:twitter']) socials.x = t['contact:twitter'];
  return {
    name: t.name,
    website: first(t.website ?? t['contact:website'] ?? t.url),
    phone: first(t.phone ?? t['contact:phone'] ?? t['contact:mobile'] ?? t.mobile),
    email: first(t.email ?? t['contact:email']),
    address,
    city,
    country: t['addr:country'] ?? geo.country,
    category: catKey ? t[catKey].replace(/_/g, ' ') : null,
    source: 'osm',
    sourceRef: `${el.type}/${el.id}`,
    sourceUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
    socials,
  };
}

export async function searchOsm(location: string, tags: OsmTag[], limit = 400): Promise<Candidate[]> {
  if (!tags.length || !location.trim()) return [];
  const geo = await geocode(location);
  if (!geo) return [];
  const query = buildOverpassQuery(geo, tags, limit);
  await throttle('overpass', 5_000);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await safeFetch(config.overpassUrl(), {
        method: 'POST',
        body: 'data=' + encodeURIComponent(query),
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        timeoutMs: 120_000,
        maxBytes: 25_000_000,
      });
      const json = JSON.parse(res.text) as { elements?: Array<{ type: string; id: number; tags?: Record<string, string> }> };
      return (json.elements ?? []).map((el) => toCandidate(el, geo, location)).filter((c): c is Candidate => c !== null);
    } catch (err) {
      lastErr = err;
      await throttle('overpass', 15_000 * (attempt + 1));
    }
  }
  throw lastErr;
}
