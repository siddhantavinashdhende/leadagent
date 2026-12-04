// End-to-end run of the agent against local mock websites, search, maps and an SMTP sink.
// Nothing leaves this machine: DNS for *-e2e.com is pointed at 127.0.0.1.
import './setup';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';

const HOST_SUFFIX = '-e2e.com';
const origLookup = dns.lookup;
(dns as unknown as { lookup: unknown }).lookup = (hostname: string, options: unknown, callback?: unknown) => {
  const cb = (typeof options === 'function' ? options : callback) as (...args: unknown[]) => void;
  const opts = (typeof options === 'object' && options ? options : {}) as { all?: boolean };
  if (hostname.endsWith(HOST_SUFFIX)) {
    return opts.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4);
  }
  return (origLookup as unknown as (...a: unknown[]) => void)(hostname, options, callback);
};

let port = 0;
const received: { to: string; raw: string }[] = [];
const hunterCalls: string[] = [];
let web: http.Server;
let smtp: SMTPServer;

const page = (title: string, body: string, head = '') =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;

function site(host: string, path: string): { status: number; body: string; type?: string } {
  const base = `http://${host}:${port}`;
  if (host === 'acme-dental-e2e.com') {
    if (path === '/robots.txt') return { status: 200, body: 'User-agent: *\nAllow: /\n', type: 'text/plain' };
    if (path === '/') return { status: 200, body: page('Acme Dental Care | Dentist in Pune', `<h1>Acme Dental Care</h1><p>Family dental clinic in Pune offering implants and aligners.</p><a href="/contact-us">Contact</a> <a href="/our-team">Our team</a> <a href="https://www.linkedin.com/company/acme-dental">LinkedIn</a>`) };
    if (path === '/contact-us') return { status: 200, body: page('Contact | Acme Dental Care', `<p>Email <a href="mailto:hello@acme-dental-e2e.com">hello@acme-dental-e2e.com</a></p><p>Call <a href="tel:+912024567890">020 2456 7890</a></p><p>FC Road, Pune</p>`) };
    if (path === '/our-team')
      return {
        status: 200,
        body: page(
          'Team | Acme Dental Care',
          `<div class="team-member"><h2>Rahul Mehta</h2><p>Practice Manager</p><a href="mailto:rahul.mehta@acme-dental-e2e.com">rahul.mehta@acme-dental-e2e.com</a> <a href="tel:+919822033333">Call</a> <a href="https://www.linkedin.com/in/rahul-mehta-e2e">LinkedIn</a></div>`,
          `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Person","name":"Rahul Mehta","jobTitle":"Practice Manager","email":"rahul.mehta@acme-dental-e2e.com"}</script>`,
        ),
      };
  }
  if (host === 'smile-studio-e2e.com') {
    if (path === '/robots.txt') return { status: 200, body: 'User-agent: *\nDisallow: /private\n', type: 'text/plain' };
    if (path === '/') return { status: 200, body: page('Smile Studio - Dental Clinic Pune', `<h1>Smile Studio</h1><p>Modern dental clinic in Pune for cosmetic dentistry and implants.</p><p>Write to info@smile-studio-e2e.com or call +91 98220 54321.</p><a href="/about">About</a> <a href="/private/admin">Admin</a>`) };
    if (path === '/about') return { status: 200, body: page('About Smile Studio', `<p>Founded in 2015 by Dr. Anita Rao.</p>`) };
  }
  if (host === 'bright-teeth-e2e.com') {
    if (path === '/robots.txt') return { status: 200, body: 'User-agent: *\nDisallow: /\n', type: 'text/plain' };
    return { status: 200, body: page('Bright Teeth', '<p>dental clinic Pune contact@bright-teeth-e2e.com</p>') };
  }
  if (host === 'city-hospital-e2e.com') {
    if (path === '/robots.txt') return { status: 404, body: '' };
    if (path === '/') return { status: 200, body: page('City Hospital Pune', `<p>Multi-speciality hospital with a dental clinic department in Pune.</p><p>desk@city-hospital-e2e.com</p>`) };
  }
  if (host === 'pearl-clinic-e2e.com') {
    if (path === '/robots.txt') return { status: 404, body: '' };
    if (path === '/') return { status: 200, body: page('Pearl Dental Clinic', `<p>Pearl Dental Clinic, Kothrud, Pune. Implants and root canal.</p><a href="mailto:care@pearl-clinic-e2e.com">care@pearl-clinic-e2e.com</a>`) };
  }
  void base;
  return { status: 404, body: 'not found' };
}

function api(path: string, url: URL, body: string): { status: number; body: string; type: string } | null {
  const json = (o: unknown) => ({ status: 200, body: JSON.stringify(o), type: 'application/json' });
  if (path === '/search' && url.searchParams.get('format') === 'json') {
    const q = url.searchParams.get('q') ?? '';
    if (q.includes('linkedin.com') && q.includes('"Acme Dental Care"')) {
      return json({
        results: [
          { url: 'https://in.linkedin.com/in/priya-kulkarni-1', title: 'Priya Kulkarni - Founder - Acme Dental Care | LinkedIn', content: 'Pune' },
          { url: 'https://www.linkedin.com/in/vikram-shah-e2e', title: 'Vikram Shah - CFO - Acme Dental Care | LinkedIn', content: 'Finance' },
          { url: 'https://www.linkedin.com/in/john-doe-e2e', title: 'John Doe - CTO - Other Corp | LinkedIn', content: 'Mumbai' },
        ],
      });
    }
    if (q.includes('linkedin.com') && /in "[^"]+" \(/.test(q)) return json({ results: [] }); // people searches for other companies
    if (q.startsWith('site:x.com "Priya Kulkarni"')) {
      return json({ results: [{ url: 'https://x.com/priyasmiles', title: 'Priya Kulkarni (@priyasmiles) / X', content: 'Founder, Acme Dental Care, Pune' }] });
    }
    if (q.startsWith('site:x.com')) return json({ results: [] });
    if (q.includes('linkedin.com')) {
      return json({
        results: [
          { url: 'https://in.linkedin.com/in/priya-kulkarni-1', title: 'Priya Kulkarni - Founder - Acme Dental Care | LinkedIn', content: 'Pune' },
          { url: 'https://www.linkedin.com/in/someone', title: 'Someone | LinkedIn', content: 'no company here' },
        ],
      });
    }
    if (q.startsWith('"Acme Dental Care"')) {
      return json({ results: [{ url: `http://acme-dental-e2e.com:${port}/`, title: 'Acme Dental Care | Dentist in Pune', content: '' }] });
    }
    if (q.startsWith('"')) return json({ results: [] }); // website lookups for map listings without a site
    return json({
      results: [
        { url: `http://acme-dental-e2e.com:${port}/`, title: 'Acme Dental Care | Dentist in Pune', content: 'Family dental clinic' },
        { url: `http://smile-studio-e2e.com:${port}/services`, title: 'Services | Smile Studio - Dental Clinic Pune', content: '' },
        { url: `http://bright-teeth-e2e.com:${port}/`, title: 'Bright Teeth', content: '' },
        { url: `http://city-hospital-e2e.com:${port}/`, title: 'City Hospital Pune', content: '' },
        { url: 'https://www.justdial.com/Pune/Dentists', title: 'Dentists in Pune - Justdial', content: '' },
        { url: `http://blog-e2e.com:${port}/top-10`, title: 'Top 10 dentists in Pune', content: '' },
      ],
    });
  }
  if (path === '/search') {
    return json([{ osm_type: 'relation', osm_id: 1234, display_name: 'Pune, Maharashtra, India', lat: '18.52', lon: '73.85', boundingbox: ['18.4', '18.6', '73.7', '74.0'], address: { city: 'Pune', country: 'India' } }]);
  }
  if (path.startsWith('/hunter/v2/')) {
    hunterCalls.push(`${path.split('/').pop()}:${url.searchParams.get('domain')}:${url.searchParams.get('full_name') ?? ''}`);
    if (path.endsWith('/domain-search')) {
      if (url.searchParams.get('domain') !== 'acme-dental-e2e.com') return json({ data: { emails: [], pattern: null, accept_all: false } });
      return json({
        data: {
          organization: 'Acme Dental Care',
          pattern: '{first}.{last}',
          accept_all: false,
          emails: [
            {
              value: 'meera.iyer@acme-dental-e2e.com', type: 'personal', confidence: 94, first_name: 'Meera', last_name: 'Iyer',
              position: 'Chief Technology Officer', linkedin: 'https://www.linkedin.com/in/meeraiyer', twitter: 'meera_codes',
              phone_number: '+91 98220 11111', verification: { status: 'valid' }, sources: [{ uri: 'https://news.example.org/acme' }],
            },
          ],
        },
      });
    }
    if (path.endsWith('/email-finder')) {
      if (url.searchParams.get('full_name') === 'Priya Kulkarni') {
        return json({ data: { first_name: 'Priya', last_name: 'Kulkarni', email: 'priya.kulkarni@acme-dental-e2e.com', score: 96, position: 'Founder', verification: { status: 'valid' }, sources: [] } });
      }
      return json({ data: { email: null } });
    }
  }
  if (path === '/api/interpreter') {
    assert.ok(decodeURIComponent(body).includes('area(id:3600001234)'), 'Overpass query uses the geocoded area');
    return json({
      elements: [
        { type: 'node', id: 1, tags: { name: 'Pearl Dental Clinic', amenity: 'dentist', website: `http://pearl-clinic-e2e.com:${port}`, email: 'care@pearl-clinic-e2e.com', 'addr:city': 'Pune' } },
        { type: 'node', id: 2, tags: { name: 'Sunrise Dental', amenity: 'dentist', phone: '+91 20 2555 1234', 'addr:city': 'Pune' } },
        { type: 'way', id: 3, tags: { amenity: 'dentist' } },
      ],
    });
  }
  return null;
}

before(async () => {
  web = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const host = (req.headers.host ?? '').split(':')[0];
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      if (url.pathname.startsWith('/hunter/') && req.headers['x-api-key'] !== 'test-hunter-key') {
        res.writeHead(401, { 'content-type': 'application/json' });
        return res.end('{"errors":[{"id":"authentication_failed"}]}');
      }
      const r = host === '127.0.0.1' ? api(url.pathname, url, Buffer.concat(chunks).toString()) : site(host, url.pathname);
      const out = r ?? { status: 404, body: 'not found' };
      res.writeHead(out.status, { 'content-type': ('type' in out && out.type) || 'text/html; charset=utf-8' });
      res.end(out.body);
    });
  });
  await new Promise<void>((resolve) => web.listen(0, '127.0.0.1', resolve));
  port = (web.address() as AddressInfo).port;

  smtp = new SMTPServer({
    authOptional: true,
    disabledCommands: ['STARTTLS', 'AUTH'],
    logger: false,
    onData(stream, session, callback) {
      const parts: Buffer[] = [];
      stream.on('data', (c: Buffer) => parts.push(c));
      stream.on('end', () => {
        received.push({ to: session.envelope.rcptTo.map((r) => r.address).join(','), raw: Buffer.concat(parts).toString('utf8') });
        callback();
      });
    },
  });
  await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
  const smtpPort = (smtp.server.address() as AddressInfo).port;

  Object.assign(process.env, {
    ALLOW_PRIVATE_NETWORK: 'true',
    SEARXNG_URL: `http://127.0.0.1:${port}`,
    NOMINATIM_URL: `http://127.0.0.1:${port}`,
    OVERPASS_URL: `http://127.0.0.1:${port}/api/interpreter`,
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtpPort),
    SMTP_SECURE: 'false',
    APP_URL: 'https://leads.app-e2e.com',
    HUNTER_API_KEY: 'test-hunter-key',
    HUNTER_API_URL: `http://127.0.0.1:${port}/hunter/v2`,
    AGENT_TICK_MS: '100',
  });
});

after(async () => {
  web?.close();
  await new Promise<void>((resolve) => (smtp ? smtp.close(() => resolve()) : resolve()));
});

// E2E_TIMEOUT_MS lets slow or sleeping machines finish; the default catches hangs.
test('discovers, researches, scores, emails, and handles replies, unsubscribes and bounces', { timeout: Number(process.env.E2E_TIMEOUT_MS) || 120_000 }, async () => {
  const { saveSettings, setState, getState } = await import('../src/lib/repo/settings');
  const { createCampaign } = await import('../src/lib/repo/campaigns');
  const { createProfile, dueProfiles, getProfile } = await import('../src/lib/repo/profiles');
  const { runDueDiscovery } = await import('../src/lib/agent/discover');
  const { processCrawlQueue, processResolveQueue } = await import('../src/lib/agent/crawl');
  const { processAnalysisQueue } = await import('../src/lib/agent/analyze');
  const { processPeopleQueue } = await import('../src/lib/agent/people');
  const { processOutbox } = await import('../src/lib/agent/outreach');
  const { handleIncoming } = await import('../src/lib/agent/inbox');
  const { all, get, run } = await import('../src/lib/db');
  const { verifySignedValue } = await import('../src/lib/secret');
  const { unsubscribe } = await import('../src/lib/unsubscribe');
  const { isSuppressed } = await import('../src/lib/repo/leads');

  saveSettings({
    sender_name: 'Sam Seller',
    sender_email: 'sam@sender-e2e.com',
    sender_company: 'Growth Co',
    postal_address: '1 Market Street, Pune',
    timezone: 'UTC',
    send_window_start: '00:00',
    send_window_end: '23:59',
    send_days: [0, 1, 2, 3, 4, 5, 6],
    min_gap_seconds: 10,
    default_country: 'IN',
  });
  const campaignId = createCampaign(
    { name: 'Dental intro', active: true, auto_send: true, daily_limit: 50, min_score: 50, allow_role_emails: true, allow_guessed_emails: false, deck_url: 'https://deck.example.org/growth', attach_deck: false, calendar_url: 'https://cal.example.org/sam/intro' },
    [
      { delay_days: 0, subject: 'Idea for {{company}}', body: 'Hi {{first_name|there}},\n\n{{personalized_opener}}\n\nDeck: {{deck_link}}\nBook: {{calendar_link}}\n\n{{sender_name}}' },
      { delay_days: 3, subject: '', body: 'Hi {{first_name|there}}, following up. {{calendar_link}}' },
    ],
  );
  const profileId = createProfile({
    name: 'Pune dentists',
    description: 'Independent dental clinics in Pune',
    categories: ['dental clinic'],
    locations: ['Pune, India'],
    keywords: ['implants'],
    exclude_keywords: ['hospital'],
    job_titles: ['Founder', 'Owner'],
    company_size: '',
    sources: { osm: true, google_places: false, web_search: true, linkedin: true, x: false },
    min_score: 50,
    run_interval_minutes: 360,
    max_new_leads_per_run: 40,
    campaign_id: campaignId,
    active: true,
    target_roles: ['founder', 'owner', 'ceo', 'cfo'],
  });

  // 1. Discovery
  await runDueDiscovery(dueProfiles());
  const companies = all<{ name: string; domain: string | null; status: string; source: string }>('SELECT name, domain, status, source FROM companies ORDER BY id');
  const names = companies.map((c) => c.name);
  assert.ok(names.includes('Acme Dental Care'), names.join(', '));
  assert.ok(names.includes('Smile Studio'), names.join(', '));
  assert.ok(names.includes('Pearl Dental Clinic'));
  assert.ok(names.includes('Sunrise Dental'));
  assert.ok(!companies.some((c) => c.domain?.includes('justdial') || c.domain?.includes('blog-e2e')), 'directories and listicles skipped');
  assert.equal(companies.filter((c) => c.name === 'Acme Dental Care').length, 1, 'LinkedIn result merged into the web result');
  assert.ok(getProfile(profileId)?.plan, 'plan cached');
  assert.ok(getProfile(profileId)!.next_run_at! > new Date().toISOString(), 'next run scheduled');

  // 2. Research + scoring until the queues drain
  for (let i = 0; i < 12; i++) {
    await processResolveQueue(5);
    await processCrawlQueue(10);
    await processAnalysisQueue(20);
    await processPeopleQueue(10);
    const pending = get<{ n: number }>("SELECT COUNT(*) AS n FROM leads WHERE status = 'pending'")!.n;
    const people = get<{ n: number }>("SELECT COUNT(*) AS n FROM companies WHERE people_status = 'pending'")!.n;
    if (!pending && !people) break;
  }
  const leads = all<{ company: string; status: string; score: number; email: string | null; email_status: string | null; next_step: number | null; reason: string }>(
    `SELECT c.name AS company, l.status, l.score, ct.email, ct.email_status, l.next_step, l.score_reason AS reason
     FROM leads l JOIN companies c ON c.id = l.company_id LEFT JOIN contacts ct ON ct.id = l.primary_contact_id ORDER BY l.id`,
  );
  const byName = new Map(leads.map((l) => [l.company, l]));
  if (process.env.E2E_DEBUG) console.log(all('SELECT id, name, domain, website, status, attempts, error, length(page_text) AS text FROM companies'), all('SELECT company_id, name, email, email_status FROM contacts'), all("SELECT kind, level, message FROM activity WHERE kind IN ('crawl','analysis','system')"));
  assert.equal(leads.filter((l) => l.status === 'pending').length, 0, 'all leads analyzed');

  const acme = byName.get('Acme Dental Care')!;
  assert.equal(acme.status, 'qualified', JSON.stringify(acme));
  assert.equal(acme.email, 'priya.kulkarni@acme-dental-e2e.com', 'the founder is chosen over the practice manager');
  assert.equal(acme.email_status, 'verified');
  assert.equal(acme.next_step, 1, 'queued automatically after the people search');

  type P = { name: string; role: string | null; title: string | null; email: string | null; email_status: string | null; phone: string | null; linkedin_url: string | null; x_url: string | null; source: string | null };
  const people = new Map(
    all<P>("SELECT ct.name, ct.role, ct.title, ct.email, ct.email_status, ct.phone, ct.linkedin_url, ct.x_url, ct.source FROM contacts ct JOIN companies c ON c.id = ct.company_id WHERE c.name = 'Acme Dental Care' AND ct.name IS NOT NULL").map((p) => [p.name, p]),
  );
  assert.deepEqual([...people.keys()].sort(), ['Meera Iyer', 'Priya Kulkarni', 'Rahul Mehta', 'Vikram Shah'], 'John Doe from Other Corp is rejected');
  const priya = people.get('Priya Kulkarni')!;
  assert.equal(priya.role, 'founder');
  assert.equal(priya.email_status, 'verified', 'founder email confirmed by the email finder');
  assert.equal(priya.linkedin_url, 'https://www.linkedin.com/in/priya-kulkarni-1');
  assert.equal(priya.x_url, 'https://x.com/priyasmiles', 'X profile found and matched to the company');
  const vikram = people.get('Vikram Shah')!;
  assert.equal(vikram.role, 'cfo');
  assert.equal(vikram.email, 'vikram.shah@acme-dental-e2e.com', 'email built from the company format');
  assert.equal(vikram.email_status, 'guessed');
  const meera = people.get('Meera Iyer')!;
  assert.deepEqual(
    { role: meera.role, email: meera.email, status: meera.email_status, phone: meera.phone, x: meera.x_url, li: meera.linkedin_url },
    { role: 'cto', email: 'meera.iyer@acme-dental-e2e.com', status: 'verified', phone: '+91 98220 11111', x: 'https://x.com/meera_codes', li: 'https://www.linkedin.com/in/meeraiyer' },
  );
  const rahul = people.get('Rahul Mehta')!;
  assert.deepEqual(
    { role: rahul.role, phone: rahul.phone, li: rahul.linkedin_url, status: rahul.email_status },
    { role: 'manager', phone: '+91 98220 33333', li: 'https://www.linkedin.com/in/rahul-mehta-e2e', status: 'verified' },
  );
  assert.ok(hunterCalls.includes('email-finder:acme-dental-e2e.com:Priya Kulkarni'), hunterCalls.join(' '));
  assert.ok(!hunterCalls.some((c) => c.includes('city-hospital')), 'no credits spent on companies that do not fit');

  assert.equal(byName.get('Smile Studio')!.email, 'info@smile-studio-e2e.com');
  assert.equal(byName.get('Smile Studio')!.status, 'qualified');
  assert.equal(byName.get('City Hospital Pune')!.status, 'disqualified', 'excluded keyword');
  assert.ok(byName.get('City Hospital Pune')!.reason.includes('hospital'));
  const bright = get<{ error: string | null }>("SELECT error FROM companies WHERE name = 'Bright Teeth'");
  assert.match(bright!.error ?? '', /robots/i, 'robots.txt respected');
  assert.equal(byName.get('Pearl Dental Clinic')!.status, 'qualified');
  const sunrise = byName.get('Sunrise Dental')!;
  assert.equal(sunrise.email, null, 'no invented email for a listing without one');

  // 3. Outreach: one email per call, spaced by the gap
  const sentBefore = received.length;
  assert.equal(await processOutbox(), true);
  assert.equal(await processOutbox(), false, 'gap between emails is enforced');
  for (let i = 0; i < 5; i++) {
    setState('next_send_allowed_at', null);
    await processOutbox();
  }
  const sent = received.slice(sentBefore);
  assert.ok(sent.length >= 3, `expected at least 3 emails, got ${sent.length}`);
  const acmeMail = sent.find((m) => m.to === 'priya.kulkarni@acme-dental-e2e.com');
  assert.ok(acmeMail, 'acme emailed');
  const raw = acmeMail!.raw.replace(/=\r?\n/g, '');
  assert.match(raw, /Subject: Idea for Acme Dental Care/);
  assert.match(raw, /Hi Priya,/);
  assert.match(raw, /https:\/\/deck\.example\.org\/growth/);
  assert.match(raw, /https:\/\/cal\.example\.org\/sam\/intro/);
  assert.match(raw, /List-Unsubscribe:\s+<https:\/\/leads\.app-e2e\.com\/api\/unsubscribe\//);
  assert.match(raw, /List-Unsubscribe-Post: List-Unsubscribe=One-Click/);
  assert.match(raw, /1 Market Street, Pune/);
  assert.ok(!received.some((m) => m.to.includes('vikram')), 'guessed address not emailed');
  assert.ok(!received.some((m) => m.to.includes('hospital')), 'disqualified lead not emailed');

  // 4. A reply stops the sequence
  const reply = handleIncoming({ from: 'priya.kulkarni@acme-dental-e2e.com', subject: 'Re: Idea for Acme Dental Care', text: "Sounds good, let's talk Tuesday.\n\nOn Mon, Sam wrote:\n> unsubscribe link" });
  assert.equal(reply.event, 'replied');
  const acmeAfter = get<{ status: string; next_step: number | null }>("SELECT l.status, l.next_step FROM leads l JOIN companies c ON c.id = l.company_id WHERE c.name = 'Acme Dental Care'");
  assert.deepEqual({ ...acmeAfter }, { status: 'replied', next_step: null });

  // Out-of-office replies are ignored
  assert.equal(handleIncoming({ from: 'care@pearl-clinic-e2e.com', subject: 'Automatic reply: Idea for Pearl Dental Clinic', text: 'I am away' }).event, 'ignored');

  // 5. Follow-up threads under the first email
  run("UPDATE leads SET next_send_at = '2000-01-01T00:00:00.000Z' WHERE next_step = 2");
  setState('next_send_allowed_at', null);
  const beforeFollow = received.length;
  await processOutbox();
  const follow = received.slice(beforeFollow)[0];
  assert.ok(follow, 'follow-up sent');
  assert.match(follow.raw, /Subject: Re: Idea for /);
  assert.match(follow.raw, /In-Reply-To: </);

  // 6. Unsubscribe link and bounces
  const smileMail = received.find((m) => m.to === 'info@smile-studio-e2e.com')!;
  const token = /unsubscribe\/([A-Za-z0-9_\-.]+)/.exec(smileMail.raw.replace(/=\r?\n/g, ''))![1];
  assert.equal(verifySignedValue(token), 'info@smile-studio-e2e.com');
  assert.equal(verifySignedValue(token.slice(0, -2) + 'xx'), null, 'tampered tokens are rejected');
  unsubscribe('info@smile-studio-e2e.com');
  assert.ok(isSuppressed('info@smile-studio-e2e.com'));
  assert.equal(get<{ status: string }>("SELECT l.status FROM leads l JOIN companies c ON c.id = l.company_id WHERE c.name = 'Smile Studio'")!.status, 'unsubscribed');

  const bounce = handleIncoming({ from: 'MAILER-DAEMON@mx.example.org', subject: 'Undelivered Mail Returned to Sender', text: 'Final-Recipient: rfc822; care@pearl-clinic-e2e.com\nStatus: 5.1.1' });
  assert.equal(bounce.event, 'bounced');
  assert.ok(isSuppressed('care@pearl-clinic-e2e.com'));

  // 7. Nothing else goes to suppressed or finished leads
  run("UPDATE leads SET next_send_at = '2000-01-01T00:00:00.000Z' WHERE next_step IS NOT NULL");
  const beforeFinal = received.length;
  for (let i = 0; i < 4; i++) {
    setState('next_send_allowed_at', null);
    await processOutbox();
  }
  const late = received.slice(beforeFinal).map((m) => m.to);
  assert.ok(!late.includes('info@smile-studio-e2e.com') && !late.includes('care@pearl-clinic-e2e.com') && !late.includes('priya.kulkarni@acme-dental-e2e.com'), late.join(', '));
  assert.equal(getState('outbox_blocked', null), null);
});

test('the agent loop runs, heartbeats and stops cleanly', { timeout: Number(process.env.E2E_TIMEOUT_MS) || 30_000 }, async () => {
  const { runAgent } = await import('../src/lib/agent/runner');
  const { getState } = await import('../src/lib/repo/settings');
  const { all } = await import('../src/lib/db');
  const controller = new AbortController();
  const done = runAgent(controller.signal);
  await new Promise((r) => setTimeout(r, 1500));
  const hb = getState<{ status: string } | null>('worker_heartbeat', null);
  assert.equal(hb?.status, 'running');
  controller.abort();
  await done;
  assert.equal(getState<{ status: string } | null>('worker_heartbeat', null)?.status, 'stopped');
  const errors = all<{ message: string }>("SELECT message FROM activity WHERE level = 'error'");
  assert.deepEqual(errors, [], 'no errors logged');
});
