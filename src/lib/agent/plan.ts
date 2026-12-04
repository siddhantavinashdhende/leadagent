import { aiAvailable, planWithAI } from '../ai/claude';
import { config } from '../env';
import { logActivity } from '../repo/activity';
import { setProfilePlan } from '../repo/profiles';
import { roleSearchTerms } from '../roles';
import type { OsmTag, Profile, SearchPlan } from '../types';

// Turns an ideal-client profile into concrete search inputs for every source.

const OSM_MAP: [RegExp, OsmTag[]][] = [
  [/dent|orthodont/i, [{ key: 'amenity', value: 'dentist' }, { key: 'healthcare', value: 'dentist' }]],
  [/hospital/i, [{ key: 'amenity', value: 'hospital' }]],
  [/clinic|doctor|physician|medical|health ?care|dermatolog|pediatric|paediatric|gyn|cardio|ortho(?!dont)/i, [
    { key: 'amenity', value: 'clinic' }, { key: 'amenity', value: 'doctors' }, { key: 'healthcare', value: 'doctor' },
  ]],
  [/pharmac|chemist|drug ?store/i, [{ key: 'amenity', value: 'pharmacy' }]],
  [/veterinar|\bvet\b|pet clinic/i, [{ key: 'amenity', value: 'veterinary' }]],
  [/physio/i, [{ key: 'healthcare', value: 'physiotherapist' }]],
  [/optic|optometr|eyewear|spectacle/i, [{ key: 'shop', value: 'optician' }]],
  [/\blaw\b|legal|attorney|advocate|solicitor|lawyer/i, [{ key: 'office', value: 'lawyer' }]],
  [/account|chartered|\bca firm|bookkeep|tax/i, [{ key: 'office', value: 'accountant' }, { key: 'office', value: 'tax_advisor' }]],
  [/real ?estate|realtor|property|estate agent|broker/i, [{ key: 'office', value: 'estate_agent' }]],
  [/insurance/i, [{ key: 'office', value: 'insurance' }]],
  [/financ|wealth|investment|loan/i, [{ key: 'office', value: 'financial' }, { key: 'office', value: 'financial_advisor' }]],
  [/architect/i, [{ key: 'office', value: 'architect' }]],
  [/interior/i, [{ key: 'shop', value: 'interior_decoration' }, { key: 'craft', value: 'interior_decorator' }]],
  [/software|\bit\b|saas|tech|developer|web design|app develop|digital/i, [{ key: 'office', value: 'it' }, { key: 'office', value: 'software' }]],
  [/marketing|advertis|branding|seo|media agency|creative agency/i, [{ key: 'office', value: 'advertising_agency' }, { key: 'office', value: 'marketing' }]],
  [/consult/i, [{ key: 'office', value: 'consulting' }]],
  [/recruit|staffing|placement|employment agency/i, [{ key: 'office', value: 'employment_agency' }]],
  [/travel|tour operator/i, [{ key: 'shop', value: 'travel_agency' }, { key: 'office', value: 'travel_agent' }]],
  [/hotel|resort/i, [{ key: 'tourism', value: 'hotel' }]],
  [/guest ?house|homestay|hostel|\bb&b\b/i, [{ key: 'tourism', value: 'guest_house' }, { key: 'tourism', value: 'hostel' }]],
  [/restaurant|dining|eatery/i, [{ key: 'amenity', value: 'restaurant' }]],
  [/cafe|coffee/i, [{ key: 'amenity', value: 'cafe' }]],
  [/bakery|cake|patisserie/i, [{ key: 'shop', value: 'bakery' }, { key: 'shop', value: 'pastry' }]],
  [/\bbar\b|\bpub\b|brewery/i, [{ key: 'amenity', value: 'bar' }, { key: 'amenity', value: 'pub' }]],
  [/gym|fitness|crossfit/i, [{ key: 'leisure', value: 'fitness_centre' }]],
  [/yoga|pilates/i, [{ key: 'sport', value: 'yoga' }, { key: 'leisure', value: 'fitness_centre' }]],
  [/salon|hair|barber/i, [{ key: 'shop', value: 'hairdresser' }]],
  [/beauty|\bspa\b|cosmetic|skin ?care|nail/i, [{ key: 'shop', value: 'beauty' }, { key: 'shop', value: 'cosmetics' }]],
  [/jewel|gold|diamond/i, [{ key: 'shop', value: 'jewelry' }, { key: 'craft', value: 'jeweller' }]],
  [/cloth|fashion|apparel|boutique|garment/i, [{ key: 'shop', value: 'clothes' }, { key: 'shop', value: 'boutique' }]],
  [/shoe|footwear/i, [{ key: 'shop', value: 'shoes' }]],
  [/furniture/i, [{ key: 'shop', value: 'furniture' }]],
  [/electronic|mobile phone|computer (shop|store)/i, [{ key: 'shop', value: 'electronics' }, { key: 'shop', value: 'mobile_phone' }, { key: 'shop', value: 'computer' }]],
  [/car dealer|automobile|showroom|auto dealer/i, [{ key: 'shop', value: 'car' }]],
  [/car repair|garage|mechanic|auto repair|service station/i, [{ key: 'shop', value: 'car_repair' }]],
  [/\bschool/i, [{ key: 'amenity', value: 'school' }]],
  [/college|university/i, [{ key: 'amenity', value: 'college' }, { key: 'amenity', value: 'university' }]],
  [/coaching|tuition|training institute|academy|education/i, [{ key: 'amenity', value: 'training' }, { key: 'office', value: 'educational_institution' }]],
  [/kindergarten|preschool|daycare|play ?school/i, [{ key: 'amenity', value: 'kindergarten' }, { key: 'amenity', value: 'childcare' }]],
  [/construct|builder|contractor/i, [{ key: 'craft', value: 'builder' }, { key: 'office', value: 'construction_company' }]],
  [/electrician/i, [{ key: 'craft', value: 'electrician' }]],
  [/plumb/i, [{ key: 'craft', value: 'plumber' }]],
  [/carpent/i, [{ key: 'craft', value: 'carpenter' }]],
  [/photograph/i, [{ key: 'craft', value: 'photographer' }, { key: 'shop', value: 'photo' }]],
  [/print/i, [{ key: 'shop', value: 'copyshop' }, { key: 'craft', value: 'printer' }]],
  [/manufactur|factory|industr/i, [{ key: 'man_made', value: 'works' }, { key: 'industrial', value: 'factory' }]],
  [/logistic|courier|transport|shipping|freight/i, [{ key: 'office', value: 'logistics' }, { key: 'office', value: 'moving_company' }]],
  [/event|wedding planner/i, [{ key: 'office', value: 'event_management' }]],
  [/ngo|non-?profit|charity|foundation/i, [{ key: 'office', value: 'ngo' }, { key: 'office', value: 'foundation' }]],
  [/coworking|co-working/i, [{ key: 'amenity', value: 'coworking_space' }, { key: 'office', value: 'coworking' }]],
  [/supermarket|grocery|kirana/i, [{ key: 'shop', value: 'supermarket' }, { key: 'shop', value: 'convenience' }]],
  [/hardware/i, [{ key: 'shop', value: 'hardware' }, { key: 'shop', value: 'doityourself' }]],
  [/florist|flower/i, [{ key: 'shop', value: 'florist' }]],
  [/pet (shop|store)/i, [{ key: 'shop', value: 'pet' }]],
  [/book ?(shop|store)/i, [{ key: 'shop', value: 'books' }]],
  [/notary/i, [{ key: 'office', value: 'notary' }]],
  [/telecom/i, [{ key: 'office', value: 'telecommunication' }]],
  [/solar|energy/i, [{ key: 'office', value: 'energy_supplier' }]],
];

/** Map categories that fit any industry; used only when nothing more specific matches. */
const GENERIC_OSM = new Set([/manufactur|factory|industr/i.source, /consult/i.source]);

export function osmTagsFor(terms: string[]): OsmTag[] {
  const collect = (allowGeneric: boolean) => {
    const out: OsmTag[] = [];
    for (const term of terms) {
      for (const [re, tags] of OSM_MAP) {
        if (!re.test(term) || (!allowGeneric && GENERIC_OSM.has(re.source))) continue;
        for (const t of tags) if (!out.some((o) => o.key === t.key && o.value === t.value)) out.push(t);
      }
    }
    return out;
  };
  // "Jewellery manufacturer" should search jewellers, not every factory in the city.
  const specific = collect(false);
  return (specific.length ? specific : collect(true)).slice(0, 12);
}

const quote = (s: string) => `"${s.replace(/"/g, '')}"`;

/** A deterministic plan built from the structured profile fields (used without AI, or as a fallback). */
export function rulesPlan(profile: Profile): SearchPlan {
  const categories = profile.categories.length
    ? profile.categories
    : profile.keywords.length
      ? profile.keywords.slice(0, 3)
      : [profile.name];
  const locations = profile.locations.length ? profile.locations : [''];
  const web: string[] = [];
  const places: string[] = [];
  const linkedin: string[] = [];
  const x: string[] = [];
  for (const loc of locations) {
    for (const cat of categories) {
      web.push(loc ? `${cat} in ${loc}` : cat);
      web.push(`${cat} ${loc} contact us`.trim());
      if (loc) places.push(`${cat} in ${loc}`);
      for (const kw of profile.keywords.slice(0, 2)) web.push(`${kw} ${cat} ${loc}`.trim());
    }
    const titles = roleSearchTerms(profile.target_roles, profile.job_titles, 3);
    if (titles.length) {
      for (const cat of categories.slice(0, 2)) {
        linkedin.push(`site:linkedin.com/in (${titles.map(quote).join(' OR ')}) ${quote(cat)}${loc ? ' ' + quote(loc) : ''}`);
      }
    }
    for (const cat of categories.slice(0, 2)) x.push(`site:x.com ${quote(cat)}${loc ? ' ' + quote(loc) : ''}`);
  }
  return {
    summary: profile.description || `${categories.join(', ')}${profile.locations.length ? ` in ${profile.locations.join(', ')}` : ''}`,
    web_queries: web,
    linkedin_queries: linkedin,
    x_queries: x,
    places_queries: places,
    osm_tags: osmTagsFor([...profile.categories, ...profile.keywords, profile.name]),
    positive_keywords: [...profile.categories, ...profile.keywords],
    negative_keywords: profile.exclude_keywords,
    target_titles: roleSearchTerms(profile.target_roles, profile.job_titles, 15),
  };
}

function cleanList(items: string[], max: number, maxLen = 160): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    out.push(item);
    if (out.length >= max) break;
  }
  return out;
}

export function sanitizePlan(plan: SearchPlan, profile: Profile): SearchPlan {
  const tags = plan.osm_tags
    .map((t) => ({ key: t.key.trim().toLowerCase(), value: t.value.trim() || '*' }))
    .filter((t) => /^[a-z_:]{2,40}$/.test(t.key) && /^[\w*:;. -]{1,60}$/.test(t.value));
  const fallbackTags = osmTagsFor([...profile.categories, ...profile.keywords, profile.name]);
  return {
    summary: plan.summary.slice(0, 500),
    web_queries: cleanList(plan.web_queries, 30),
    linkedin_queries: cleanList(plan.linkedin_queries.filter((q) => q.toLowerCase().includes('linkedin.com')), 12, 250),
    x_queries: cleanList(plan.x_queries.filter((q) => /x\.com|twitter\.com/i.test(q)), 6, 200),
    places_queries: cleanList(plan.places_queries, 15),
    osm_tags: (tags.length ? tags : fallbackTags).slice(0, 12),
    positive_keywords: cleanList([...plan.positive_keywords, ...profile.keywords], 40, 60),
    negative_keywords: cleanList([...plan.negative_keywords, ...profile.exclude_keywords], 40, 60),
    target_titles: cleanList([...roleSearchTerms(profile.target_roles, profile.job_titles, 15), ...plan.target_titles], 15, 60),
  };
}

/** Returns the cached plan, or builds one (with Claude when available). */
export async function ensurePlan(profile: Profile): Promise<SearchPlan> {
  if (profile.plan) return profile.plan;
  let plan: SearchPlan | null = null;
  let source: 'ai' | 'rules' = 'rules';
  if (aiAvailable()) {
    plan = await planWithAI(profile);
    if (plan) source = 'ai';
  }
  const finalPlan = sanitizePlan(plan ?? rulesPlan(profile), profile);
  // Only cache a rules plan when AI is not configured, so a temporary AI failure is retried next run.
  if (source === 'ai' || !config.aiEnabled()) {
    setProfilePlan(profile.id, finalPlan, source);
    logActivity('discovery', `Built a ${source === 'ai' ? 'AI' : 'rule-based'} search plan for "${profile.name}".`, {
      profileId: profile.id,
    });
  }
  return finalPlan;
}
