import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeCfEmail, extractPage, normalizeEmail, rankContactLinks } from '../src/lib/agent/extract';

function cfEncode(email: string, key = 0x42): string {
  let out = key.toString(16).padStart(2, '0');
  for (const ch of email) out += (ch.charCodeAt(0) ^ key).toString(16).padStart(2, '0');
  return out;
}

test('normalizeEmail filters junk and placeholders', () => {
  assert.equal(normalizeEmail('logo@2x.png'), null);
  assert.equal(normalizeEmail('info@example.com'), null);
  assert.equal(normalizeEmail('noreply@acme.com'), null);
  assert.equal(normalizeEmail('8f14e45fceea167a5a36dedd4bea2543@o123.ingest.sentry.io'), null);
  assert.equal(normalizeEmail('mailto:Info@Acme.co.in.'), 'info@acme.co.in');
  assert.equal(normalizeEmail('rahul.sharma@acmedental.in'), 'rahul.sharma@acmedental.in');
});

test('decodeCfEmail reverses Cloudflare obfuscation', () => {
  assert.equal(decodeCfEmail(cfEncode('hello@acme.com')), 'hello@acme.com');
  assert.equal(decodeCfEmail('zz'), null);
});

const HTML = `<!doctype html><html><head><title>Contact | Acme Dental Care</title>
<meta name="description" content="Family dental clinic in Pune">
<meta property="og:site_name" content="Acme Dental Care">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
 {"@type":"Dentist","name":"Acme Dental Care","telephone":"+91 98220 12345","email":"care@acmedental.in",
  "address":{"@type":"PostalAddress","streetAddress":"12 FC Road","addressLocality":"Pune","addressCountry":"IN"},
  "sameAs":["https://www.instagram.com/acmedental/"]},
 {"@type":"Person","name":"Dr. Priya Kulkarni","jobTitle":"Founder & Lead Dentist","email":"priya@acmedental.in"}]}</script>
<script>var sentry = "abc@o1.ingest.sentry.io";</script>
</head><body>
<header><a href="/">Home</a> <a href="/about-us">About us</a> <a href="/our-team">Our Team</a> <a href="/blog/whitening-tips">Blog</a>
<a href="/privacy-policy">Privacy</a> <a href="https://www.facebook.com/sharer/sharer.php?u=x">Share</a>
<a href="https://www.linkedin.com/company/acme-dental/">LinkedIn</a> <a href="https://x.com/acmedental">X</a></header>
<main><h1>Contact us</h1>
<p>Email: <a href="mailto:hello@acmedental.in?subject=Hi">hello@acmedental.in</a></p>
<p>Billing: <a href="/cdn-cgi/l/email-protection#${cfEncode('billing@acmedental.in')}">[email protected]</a></p>
<p>Front desk: <span class="__cf_email__" data-cfemail="${cfEncode('frontdesk@acmedental.in')}">[email protected]</span></p>
<p>Write to rahul [at] acmedental [dot] in for partnerships.</p>
<p>Call <a href="tel:+912024567890">020 2456 7890</a> or 098220 54321</p>
<img src="/img/logo@2x.png">
</main></body></html>`;

test('extractPage finds emails, phones, socials, JSON-LD and links', () => {
  const page = extractPage(HTML, 'https://www.acmedental.in/contact', 'IN');
  for (const e of ['hello@acmedental.in', 'billing@acmedental.in', 'frontdesk@acmedental.in', 'rahul@acmedental.in', 'care@acmedental.in', 'priya@acmedental.in']) {
    assert.ok(page.emails.includes(e), `missing ${e}: ${page.emails.join(', ')}`);
  }
  assert.ok(!page.emails.some((e) => e.includes('sentry') || e.includes('.png')), page.emails.join(', '));
  assert.ok(page.phones.includes('+91 20 2456 7890'), page.phones.join(', '));
  assert.ok(page.phones.includes('+91 98220 12345'), page.phones.join(', '));
  assert.equal(page.socials.linkedin, 'https://linkedin.com/company/acme-dental');
  assert.equal(page.socials.x, 'https://x.com/acmedental');
  assert.equal(page.socials.instagram, 'https://instagram.com/acmedental');
  assert.equal(page.socials.facebook, undefined);
  assert.equal(page.org.name, 'Acme Dental Care');
  assert.equal(page.org.city, 'Pune');
  const priya = page.people.find((p) => p.name === 'Dr. Priya Kulkarni');
  assert.ok(priya, JSON.stringify(page.people));
  assert.equal(priya!.title, 'Founder & Lead Dentist');
  assert.equal(priya!.email, 'priya@acmedental.in');
  assert.equal(page.siteName, 'Acme Dental Care');
  assert.ok(page.text.includes('Contact us'));
  assert.ok(!page.text.includes('sentry'));
});

test('rankContactLinks prefers contact/team/about pages', () => {
  const page = extractPage(HTML, 'https://www.acmedental.in/', 'IN');
  const ranked = rankContactLinks(page.links, 'https://www.acmedental.in/');
  assert.deepEqual(ranked, ['https://www.acmedental.in/our-team', 'https://www.acmedental.in/about-us']);
});
