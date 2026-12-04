import { config } from '../../env';
import type { Candidate } from '../../types';
import { safeFetch, throttle } from '../fetcher';

// Google Maps business listings through the official Places API (Text Search).
// Note: Google's terms limit how long Places content may be stored.

interface Place {
  id: string;
  displayName?: { text: string };
  formattedAddress?: string;
  websiteUri?: string;
  internationalPhoneNumber?: string;
  primaryTypeDisplayName?: { text: string };
  businessStatus?: string;
  googleMapsUri?: string;
  addressComponents?: { longText: string; types: string[] }[];
}

const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.websiteUri',
  'places.internationalPhoneNumber',
  'places.primaryTypeDisplayName',
  'places.businessStatus',
  'places.googleMapsUri',
  'places.addressComponents',
  'nextPageToken',
].join(',');

export async function searchPlaces(query: string, maxPages = 3): Promise<Candidate[]> {
  const key = config.googlePlacesApiKey();
  if (!key) return [];
  const out: Candidate[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    await throttle('google-places', 500);
    const res = await safeFetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': FIELD_MASK },
      body: JSON.stringify({ textQuery: query, pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
      timeoutMs: 30_000,
    });
    const json = JSON.parse(res.text) as { places?: Place[]; nextPageToken?: string };
    for (const p of json.places ?? []) {
      if (!p.displayName?.text || p.businessStatus === 'CLOSED_PERMANENTLY') continue;
      const comp = (type: string) => p.addressComponents?.find((c) => c.types.includes(type))?.longText ?? null;
      out.push({
        name: p.displayName.text,
        website: p.websiteUri ?? null,
        phone: p.internationalPhoneNumber ?? null,
        address: p.formattedAddress ?? null,
        city: comp('locality') ?? comp('administrative_area_level_2'),
        country: comp('country'),
        category: p.primaryTypeDisplayName?.text ?? null,
        source: 'google_places',
        sourceRef: p.id,
        sourceUrl: p.googleMapsUri ?? null,
      });
    }
    pageToken = json.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}
