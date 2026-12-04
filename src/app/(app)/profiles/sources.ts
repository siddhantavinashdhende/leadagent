import { config } from '@/lib/env';
import type { SourceAvailability } from './ProfileForm';

export function sourceAvailability(): SourceAvailability[] {
  const search = config.searchProvider();
  const searchNote = search
    ? `Uses ${search === 'searxng' ? 'your SearXNG instance' : search === 'brave' ? 'Brave Search' : 'Serper'}.`
    : 'Needs a search provider (SEARXNG_URL, BRAVE_API_KEY or SERPER_API_KEY).';
  return [
    { key: 'osm', available: true, note: 'Free business listings with phone, website and sometimes email. Needs locations.' },
    {
      key: 'google_places',
      available: Boolean(config.googlePlacesApiKey()),
      note: config.googlePlacesApiKey() ? 'Official Google Places API.' : 'Needs GOOGLE_PLACES_API_KEY.',
    },
    { key: 'web_search', available: Boolean(search), note: `Finds company websites, then reads their contact pages. ${searchNote}` },
    {
      key: 'linkedin',
      available: Boolean(search),
      note: `Finds decision makers from public search results; LinkedIn itself is never logged into or scraped. ${search ? '' : searchNote}`.trim(),
    },
    { key: 'x', available: Boolean(search), note: `Finds business profiles from public search results. ${search ? '' : searchNote}`.trim() },
  ];
}
