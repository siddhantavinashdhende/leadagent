// Domain knowledge used to classify URLs and email addresses.

/** Sites that are never a company's own website (social networks, directories, marketplaces, media). */
const NON_COMPANY_SITES = [
  'facebook.com', 'fb.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'youtube.com', 'youtu.be',
  'tiktok.com', 'pinterest.com', 'reddit.com', 'quora.com', 'medium.com', 'wikipedia.org', 'wikimedia.org',
  'google.com', 'goo.gl', 'g.page', 'maps.app.goo.gl', 'bing.com', 'yahoo.com', 'duckduckgo.com', 'apple.com',
  'yelp.com', 'yelp.co.uk', 'tripadvisor.com', 'tripadvisor.in', 'foursquare.com', 'yellowpages.com', 'yell.com',
  'justdial.com', 'indiamart.com', 'sulekha.com', 'practo.com', 'zomato.com', 'swiggy.com', 'magicpin.in',
  'tradeindia.com', 'exportersindia.com', 'clutch.co', 'goodfirms.co', 'glassdoor.com', 'glassdoor.co.in',
  'indeed.com', 'naukri.com', 'monster.com', 'crunchbase.com', 'zoominfo.com', 'apollo.io', 'rocketreach.co',
  'dnb.com', 'bloomberg.com', 'trustpilot.com', 'bbb.org', 'mapquest.com', 'waze.com', 'amazon.com', 'amazon.in',
  'flipkart.com', 'ebay.com', 'etsy.com', 'alibaba.com', 'booking.com', 'airbnb.com', 'expedia.com', 'agoda.com',
  'makemytrip.com', 'goibibo.com', 'housing.com', '99acres.com', 'magicbricks.com', 'zillow.com', 'realtor.com',
  'github.com', 'gitlab.com', 'wordpress.com', 'blogspot.com', 'wix.com', 'squarespace.com', 'linktr.ee',
  'whatsapp.com', 'wa.me', 't.me', 'telegram.me', 'threads.net', 'snapchat.com', 'vimeo.com', 'scribd.com',
  'slideshare.net', 'issuu.com', 'angel.co', 'wellfound.com', 'producthunt.com', 'g2.com', 'capterra.com',
  'manta.com', 'hotfrog.com', 'cylex.net', 'europages.com', 'kompass.com', 'opencorporates.com', 'zaubacorp.com',
  'tofler.in', 'thecompanycheck.com', 'gov.in', 'nic.in', 'gov.uk', 'openstreetmap.org', 'archive.org',
];

export function isNonCompanySite(domain: string | null | undefined): boolean {
  if (!domain) return true;
  const d = domain.toLowerCase().replace(/^www\./, '');
  return NON_COMPANY_SITES.some((s) => d === s || d.endsWith('.' + s));
}

export const FREEMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.in', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
  'hotmail.com', 'hotmail.co.uk', 'outlook.com', 'live.com', 'msn.com', 'aol.com', 'icloud.com', 'me.com',
  'mac.com', 'proton.me', 'protonmail.com', 'zoho.com', 'zohomail.in', 'gmx.com', 'gmx.de', 'web.de',
  'mail.com', 'yandex.com', 'yandex.ru', 'rediffmail.com', 'qq.com', '163.com', '126.com', 'naver.com',
  'fastmail.com', 'tutanota.com', 'hey.com', 'inbox.com',
]);

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com', 'guerrillamail.com', '10minutemail.com', 'tempmail.com', 'temp-mail.org', 'yopmail.com',
  'trashmail.com', 'getnada.com', 'dispostable.com', 'maildrop.cc', 'sharklasers.com', 'throwawaymail.com',
  'fakeinbox.com', 'mintemail.com', 'mohmal.com', 'emailondeck.com', 'burnermail.io', 'mailnesia.com',
]);

export function isDisposableDomain(domain: string): boolean {
  return DISPOSABLE_DOMAINS.has(domain.toLowerCase());
}

const ROLE_LOCAL_PARTS = new Set([
  'info', 'contact', 'contactus', 'hello', 'hi', 'hey', 'sales', 'enquiry', 'enquiries', 'inquiry', 'inquiries',
  'office', 'admin', 'administrator', 'support', 'help', 'team', 'mail', 'email', 'business', 'marketing', 'hr',
  'careers', 'jobs', 'recruitment', 'billing', 'accounts', 'accounting', 'finance', 'service', 'services',
  'customerservice', 'customercare', 'care', 'reception', 'frontdesk', 'booking', 'bookings', 'reservations',
  'appointments', 'orders', 'press', 'media', 'pr', 'partners', 'partnerships', 'feedback', 'general', 'connect',
  'studio', 'webmaster', 'web', 'it', 'legal', 'privacy', 'compliance', 'security', 'abuse', 'postmaster',
]);

const ROLE_STEMS = ['reception', 'contact', 'enquir', 'inquir', 'support', 'office', 'booking', 'appointment', 'customer', 'frontdesk', 'careers', 'accounts', 'billing', 'marketing', 'admin'];

export function isRoleAddress(localPart: string): boolean {
  const lower = localPart.toLowerCase();
  const l = lower.replace(/[._-]+/g, '');
  if (ROLE_LOCAL_PARTS.has(l) || /^(info|contact|sales|support|enquir|hello)\d*$/.test(l)) return true;
  // "reception_wakad", "info.pune", "sales-india": a role word plus a branch or region.
  if (lower.split(/[._+-]+/).some((t) => ROLE_LOCAL_PARTS.has(t.replace(/\d+$/, '')))) return true;
  // "punereception", "contactus2": longer role words glued to a place name.
  return ROLE_STEMS.some((w) => l.startsWith(w) || l.endsWith(w));
}

/** Second-level public suffixes common in business domains (approximation of the Public Suffix List). */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'ltd.uk', 'plc.uk', 'me.uk', 'com.au', 'net.au', 'org.au', 'co.in',
  'net.in', 'org.in', 'firm.in', 'gen.in', 'ind.in', 'co.nz', 'org.nz', 'co.za', 'org.za', 'com.br', 'com.mx',
  'com.sg', 'com.my', 'co.jp', 'co.kr', 'com.cn', 'com.hk', 'com.tw', 'com.tr', 'co.id', 'com.ph', 'com.pk',
  'com.ng', 'com.eg', 'com.sa', 'co.ae', 'com.ar', 'com.co', 'com.pe', 'com.vn', 'co.th', 'co.il', 'co.ke',
  'com.bd', 'com.np', 'com.lk', 'com.qa', 'com.kw', 'com.om', 'com.bh', 'co.za',
]);

export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/^www\./, '').replace(/\.$/, '');
  const parts = h.split('.');
  if (parts.length <= 2) return h;
  const lastTwo = parts.slice(-2).join('.');
  if (TWO_LEVEL_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

export function sameOrganizationDomain(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return registrableDomain(a) === registrableDomain(b);
}

const PLACEHOLDER_DOMAINS = new Set([
  'example.com', 'example.org', 'example.net', 'domain.com', 'yourdomain.com', 'your-domain.com', 'yourcompany.com',
  'company.com', 'email.com', 'test.com', 'website.com', 'site.com', 'mysite.com', 'yoursite.com', 'sentry.io',
  'wixpress.com', 'sentry-next.wixpress.com', 'mail.com.example', 'address.com', 'xyz.com', 'abc.com',
  'godaddy.com', 'domainsbyproxy.com', 'cloudflare.com', 'w3.org', 'schema.org', 'jquery.com', 'gravatar.com',
  'sentry.wixpress.com', 'ingest.sentry.io', 'squarespace.com', 'shopify.com', 'wordpress.com', 'wix.com',
]);

const PLACEHOLDER_LOCALS = new Set([
  'your', 'youremail', 'your.email', 'yourname', 'name', 'email', 'user', 'username', 'example', 'test',
  'johndoe', 'john.doe', 'janedoe', 'jane.doe', 'firstname.lastname', 'first.last', 'someone', 'somebody',
]);

const NO_REPLY = /^(no-?reply|do-?not-?reply|donotreply|noreply|mailer-daemon|bounce[s]?)([._+-].*)?$/i;
const FILE_EXT = /\.(png|jpe?g|gif|svg|webp|avif|bmp|ico|tiff?|css|js|mjs|json|xml|pdf|mp4|webm|woff2?|ttf|eot|zip)$/i;

/** True for addresses that are obviously not a real inbox for this business. */
export function isJunkEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at < 1) return true;
  const local = email.slice(0, at).toLowerCase();
  const domain = email.slice(at + 1).toLowerCase();
  if (FILE_EXT.test(email)) return true;
  if (PLACEHOLDER_DOMAINS.has(domain)) return true;
  if ([...PLACEHOLDER_DOMAINS].some((d) => domain.endsWith('.' + d))) return true;
  if (domain.endsWith('.example') || domain.endsWith('.invalid') || domain.endsWith('.test') || domain.endsWith('.local')) return true;
  if (PLACEHOLDER_LOCALS.has(local)) return true;
  if (NO_REPLY.test(local)) return true;
  if (/^[0-9a-f]{16,}$/.test(local)) return true; // tracking / error-reporting keys
  if (/^\d+$/.test(local) && local.length > 12) return true;
  if (/(^|\.)(u003e|x22|x27)/.test(local)) return true;
  return false;
}
