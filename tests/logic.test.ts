import './setup';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEmail } from '../src/lib/agent/verify';
import { composeEmail, renderTemplate, unknownVariables } from '../src/lib/mail/template';
import { nameFromTitle, parseLinkedInResult, parseXResult, webResultToCandidate } from '../src/lib/agent/sources/search';
import { detectPattern, renderPattern } from '../src/lib/email-patterns';
import { splitName } from '../src/lib/names';
import { isPrivateAddress } from '../src/lib/agent/fetcher';
import { registrableDomain, sameOrganizationDomain } from '../src/lib/agent/domains';
import { startOfZonedDayIso, parseList } from '../src/lib/util';
import { withinSendingWindow } from '../src/lib/agent/outreach';
import { defaultSettings } from '../src/lib/repo/settings';
import { osmTagsFor, rulesPlan, sanitizePlan } from '../src/lib/agent/plan';
import { buildOverpassQuery } from '../src/lib/agent/sources/osm';
import type { Profile } from '../src/lib/types';

test('checkEmail grades addresses by source and domain', async () => {
  const v = await checkEmail('priya@acmedental.in', { companyDomain: 'acmedental.in', source: 'published' });
  assert.equal(v.status, 'verified');
  assert.equal(v.type, 'personal');
  const role = await checkEmail('info@acmedental.in', { companyDomain: 'acmedental.in', source: 'published' });
  assert.equal(role.type, 'role');
  const free = await checkEmail('acmedental@gmail.com', { companyDomain: 'acmedental.in', source: 'published' });
  assert.equal(free.status, 'valid');
  assert.ok(free.freemail);
  const guess = await checkEmail('priya.k@acmedental.in', { companyDomain: 'acmedental.in', source: 'inferred' });
  assert.equal(guess.status, 'guessed');
  const junk = await checkEmail('test@mailinator.com', { companyDomain: null, source: 'published' });
  assert.equal(junk.status, 'invalid');
});

test('templates render variables with fallbacks and add a compliant footer', () => {
  assert.equal(renderTemplate('Hi {{first_name|there}}, {{ company }}!', { first_name: '', company: 'Acme' }), 'Hi there, Acme!');
  assert.deepEqual(unknownVariables('{{first_name}} {{foo}} {{deck_link}}'), ['foo']);
  const email = composeEmail({
    subjectTemplate: 'Idea for {{company}}',
    bodyTemplate: 'Hi {{first_name|there}},\n\n{{personalized_opener}}\n\nDeck: {{deck_link}}\nBook: {{calendar_link}}\n\n<b>Thanks</b>',
    vars: { company: 'Acme <Dental>', first_name: 'Priya', personalized_opener: '', deck_link: 'https://x.co/deck', calendar_link: 'https://cal.com/me' },
    footerText: 'You got this because…',
    postalLine: 'My Co · 1 Main St',
    unsubscribeUrl: 'https://app.example.org/unsubscribe/abc',
    unsubscribeMailto: 'mailto:me@x.co?subject=unsubscribe',
  });
  assert.equal(email.subject, 'Idea for Acme <Dental>');
  assert.ok(!email.text.includes('\n\n\n'));
  assert.ok(email.text.includes('Unsubscribe: https://app.example.org/unsubscribe/abc'));
  assert.ok(email.text.includes('My Co · 1 Main St'));
  assert.ok(email.html.includes('&lt;b&gt;Thanks&lt;/b&gt;'));
  assert.ok(email.html.includes('<a href="https://cal.com/me">https://cal.com/me</a>'));
  const noUrl = composeEmail({ subjectTemplate: 's', bodyTemplate: 'b', vars: {}, footerText: '', postalLine: 'Addr', unsubscribeUrl: null, unsubscribeMailto: 'mailto:a@b.co' });
  assert.ok(noUrl.text.includes('reply with "unsubscribe"'));
});

test('LinkedIn and X search results are parsed without visiting those sites', () => {
  const p = parseLinkedInResult({ url: 'https://in.linkedin.com/in/priya-kulkarni-123', title: 'Priya Kulkarni - Founder - Acme Dental Care | LinkedIn', snippet: '' });
  assert.deepEqual(p, { kind: 'person', name: 'Priya Kulkarni', title: 'Founder', company: 'Acme Dental Care', url: 'https://www.linkedin.com/in/priya-kulkarni-123' });
  const p2 = parseLinkedInResult({ url: 'https://www.linkedin.com/in/rahul', title: 'Rahul Mehta – Owner at Smile Studio | LinkedIn', snippet: '' });
  assert.equal(p2?.kind === 'person' && p2.company, 'Smile Studio');
  const p3 = parseLinkedInResult({ url: 'https://www.linkedin.com/in/anita', title: 'Anita Rao | LinkedIn', snippet: 'Practice Manager at Pearl Dental Clinic. Pune.' });
  assert.equal(p3?.kind === 'person' && p3.company, 'Pearl Dental Clinic');
  const c = parseLinkedInResult({ url: 'https://www.linkedin.com/company/acme-dental/', title: 'Acme Dental Care | LinkedIn', snippet: '' });
  assert.deepEqual(c, { kind: 'company', name: 'Acme Dental Care', url: 'https://www.linkedin.com/company/acme-dental' });
  const x = parseXResult({ url: 'https://x.com/acmedental', title: 'Acme Dental (@acmedental) / X', snippet: 'Smiles in Pune. acmedental.in' });
  assert.deepEqual(x, { name: 'Acme Dental', handle: 'acmedental', url: 'https://x.com/acmedental', website: 'https://acmedental.in/' });
  assert.equal(parseXResult({ url: 'https://x.com/acmedental/status/1', title: 't', snippet: '' }), null);
});

test('web results become company candidates; directories and listicles are skipped', () => {
  const c = webResultToCandidate({ url: 'https://www.acmedental.in/services/implants', title: 'Dental Implants | Acme Dental Care - Pune', snippet: '' }, 'Pune');
  assert.equal(c?.website, 'https://www.acmedental.in/');
  assert.equal(c?.name, 'Acme Dental Care');
  assert.equal(webResultToCandidate({ url: 'https://www.justdial.com/Pune/Dentists', title: 'Dentists in Pune', snippet: '' }, ''), null);
  assert.equal(webResultToCandidate({ url: 'https://blog.example.org/x', title: 'Top 10 dentists in Pune', snippet: '' }, ''), null);
  assert.equal(nameFromTitle('Home', 'smilestudio.in'), 'Smilestudio');
});

test('email pattern detection and name splitting', () => {
  assert.deepEqual(splitName('Dr. Priya Kulkarni'), { first: 'priya', last: 'kulkarni' });
  assert.equal(detectPattern([{ name: 'Priya Kulkarni', email: 'priya.kulkarni@acme.in' }, { name: 'Rahul Mehta', email: 'rahul.mehta@acme.in' }]), '{first}.{last}');
  assert.equal(detectPattern([{ name: 'Dr. Priya Kulkarni', email: 'pkulkarni@acme.in' }]), '{f}{last}');
  assert.equal(detectPattern([{ name: 'Priya Kulkarni', email: 'priya@acme.in' }]), '{first}');
  assert.equal(renderPattern('{first}.{last}', 'Anita Rao', 'acme.in'), 'anita.rao@acme.in');
  assert.equal(renderPattern('{f}{last}', 'Anita Rao', 'acme.in'), 'arao@acme.in');
  assert.equal(renderPattern('{first}.{last}', 'Madonna', 'acme.in'), null);
});

test('network guard blocks private ranges', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.1.10', '::1', '::ffff:10.0.0.1', 'fd00::1']) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.ok(!isPrivateAddress(ip), ip);
});

test('domain helpers', () => {
  assert.equal(registrableDomain('www.shop.acme.co.uk'), 'acme.co.uk');
  assert.ok(sameOrganizationDomain('mail.acme.in', 'www.acme.in'));
  assert.ok(!sameOrganizationDomain('acme.in', 'acme.com'));
});

test('time helpers and sending window', () => {
  const start = startOfZonedDayIso('Asia/Kolkata', new Date('2026-10-09T10:00:00Z'));
  assert.equal(start, '2026-10-08T18:30:00.000Z');
  const s = { ...defaultSettings(), timezone: 'Asia/Kolkata', send_window_start: '09:00', send_window_end: '18:00', send_days: [1, 2, 3, 4, 5] };
  assert.ok(withinSendingWindow(s, new Date('2026-10-09T05:00:00Z'))); // Fri 10:30 IST
  assert.ok(!withinSendingWindow(s, new Date('2026-10-09T13:00:00Z'))); // Fri 18:30 IST
  assert.ok(!withinSendingWindow(s, new Date('2026-10-10T05:00:00Z'))); // Saturday
  assert.deepEqual(parseList('Dentist, dental clinic\nDENTIST;orthodontist'), ['Dentist', 'dental clinic', 'orthodontist']);
});

test('rule-based plan and Overpass query', () => {
  const profile = {
    id: 1, name: 'Dentists', description: '', categories: ['dental clinic'], locations: ['Pune, India'], keywords: ['implants'],
    exclude_keywords: ['hospital'], job_titles: ['Owner', 'Founder'], company_size: '', min_score: 60, run_interval_minutes: 360,
    max_new_leads_per_run: 40, campaign_id: null, active: true, target_roles: [], plan: null, plan_source: null, next_run_at: null, last_run_at: null,
    last_run_summary: null, created_at: '', updated_at: '',
    sources: { osm: true, google_places: false, web_search: true, linkedin: true, x: false },
  } satisfies Profile;
  const plan = sanitizePlan(rulesPlan(profile), profile);
  assert.ok(plan.web_queries.includes('dental clinic in Pune, India'));
  assert.ok(plan.linkedin_queries[0].startsWith('site:linkedin.com/in ("Owner" OR "Founder")'));
  assert.deepEqual(osmTagsFor(['dental clinic']).slice(0, 2), [{ key: 'amenity', value: 'dentist' }, { key: 'healthcare', value: 'dentist' }]);
  const q = buildOverpassQuery({ displayName: 'Pune', areaId: 3601234, bbox: null, lat: 0, lon: 0, city: 'Pune', country: 'India' }, [{ key: 'amenity', value: 'dentist' }, { key: 'office', value: '*' }], 50);
  assert.equal(q, '[out:json][timeout:90];area(id:3601234)->.searchArea;(nwr["amenity"="dentist"]["name"](area.searchArea);nwr["office"]["name"](area.searchArea););out tags 50;');
});

test('shared inboxes are recognised as general addresses', async () => {
  const { isRoleAddress } = await import('../src/lib/agent/domains');
  for (const l of ['info', 'reception_wakad', 'punereception', 'info.pune', 'sales-india', 'contact2', 'appointments', 'frontdesk']) assert.ok(isRoleAddress(l), l);
  for (const l of ['rahul.mehta', 'priya', 'drdixitdentalcare', 'anita.rao', 'kiran_joshi']) assert.ok(!isRoleAddress(l), l);
});

test('listing phone numbers are formatted consistently', async () => {
  const { formatPhone } = await import('../src/lib/agent/extract');
  assert.equal(formatPhone('+912066859900', 'IN'), '+91 20 6685 9900');
  assert.equal(formatPhone('020 2456 7890', 'IN'), '+91 20 2456 7890');
  assert.equal(formatPhone('12', 'IN'), null);
});

test('job titles map to roles and seniority', async () => {
  const { classifyRole, rolesInTitle, isTargetPerson, roleSearchTerms } = await import('../src/lib/roles');
  assert.deepEqual(rolesInTitle('Co-Founder & CTO'), ['founder', 'cto']);
  assert.equal(classifyRole('Chief Financial Officer').role, 'cfo');
  assert.equal(classifyRole('Vice President, Sales').role, 'director');
  assert.equal(classifyRole('Managing Director').role, 'ceo');
  assert.equal(classifyRole('Practice Manager').role, 'manager');
  assert.equal(classifyRole('Dentist').role, null);
  assert.ok(classifyRole('Founder').rank > classifyRole('CFO').rank && classifyRole('CFO').rank > classifyRole('Manager').rank);
  const profile = { target_roles: ['cfo', 'cto'], job_titles: ['Head of Procurement'] };
  assert.ok(isTargetPerson({ title: 'Co-Founder & CTO', role: 'founder' }, profile), 'any role in the title counts');
  assert.ok(isTargetPerson({ title: 'Head of Procurement', role: 'director' }, profile), 'custom titles count');
  assert.ok(!isTargetPerson({ title: 'Practice Manager', role: 'manager' }, profile));
  assert.deepEqual(roleSearchTerms(['founder', 'cfo'], ['Practice Manager'], 6), ['Founder', 'CFO', 'Practice Manager', 'Co-Founder', 'Finance Director']);
});

test('team pages yield people with their own email, phone and profiles', async () => {
  const { extractPage } = await import('../src/lib/agent/extract');
  const html = `<html><body>
    <section class="our-team">
      <div class="team-member"><img src="a.jpg"><h3>Dr. Priya Kulkarni</h3><p>Founder &amp; Lead Dentist</p>
        <a href="mailto:priya@acmedental.in">Email</a> <a href="tel:+919822012345">Call</a>
        <a href="https://in.linkedin.com/in/priya-kulkarni/">LinkedIn</a> <a href="https://twitter.com/priyasmiles">Twitter</a></div>
      <div class="team-member"><h3>Rahul Mehta</h3><p>Chief Financial Officer</p><a href="https://www.linkedin.com/in/rahulmehta">in</a></div>
      <div class="team-member"><h4>Anita Rao</h4><span class="designation">Practice Manager</span><p>anita.rao@acmedental.in</p></div>
    </section>
    <section class="testimonials"><div class="testimonial"><p>Great care!</p><h5>Sunita Sharma</h5><p>Patient, Director at Somewhere</p><a href="https://www.linkedin.com/in/sunita">in</a></div></section>
    <footer><p>Contact us: info@acmedental.in</p><a href="https://www.linkedin.com/company/acme">Follow us</a></footer>
  </body></html>`;
  const page = extractPage(html, 'https://acmedental.in/team', 'IN');
  const byName = new Map(page.people.map((p) => [p.name, p]));
  assert.deepEqual([...byName.keys()].sort(), ['Anita Rao', 'Dr. Priya Kulkarni', 'Rahul Mehta']);
  const priya = byName.get('Dr. Priya Kulkarni')!;
  assert.equal(priya.title, 'Founder & Lead Dentist');
  assert.equal(priya.email, 'priya@acmedental.in');
  assert.equal(priya.phone, '+91 98220 12345');
  assert.equal(priya.linkedin, 'https://www.linkedin.com/in/priya-kulkarni');
  assert.equal(priya.x, 'https://x.com/priyasmiles');
  assert.equal(byName.get('Rahul Mehta')!.title, 'Chief Financial Officer');
  assert.equal(byName.get('Rahul Mehta')!.linkedin, 'https://www.linkedin.com/in/rahulmehta');
  assert.equal(byName.get('Anita Rao')!.email, 'anita.rao@acmedental.in');
  assert.equal(byName.get('Anita Rao')!.title, 'Practice Manager');
});

test('LinkedIn results must mention the company', async () => {
  const { mentionsCompany, searchableName } = await import('../src/lib/agent/people');
  const acme = { name: 'Acme Dental Care Pvt Ltd', domain: 'acmedental.in' };
  assert.ok(mentionsCompany('Acme Dental Care', acme));
  assert.ok(mentionsCompany('Founder at AcmeDental', acme));
  assert.ok(!mentionsCompany('Founder at Acme Corporation', acme));
  assert.ok(!mentionsCompany('CTO - Other Corp', acme));
  assert.equal(searchableName('Acme Dental Care Pvt. Ltd.'), 'Acme Dental Care');
});

test('Hunter verification maps onto email labels', async () => {
  const { hunterEmailStatus } = await import('../src/lib/agent/sources/hunter');
  assert.equal(hunterEmailStatus({ verification: 'valid', sourceUrl: null }), 'verified');
  assert.equal(hunterEmailStatus({ verification: 'accept_all', sourceUrl: null }), 'valid');
  assert.equal(hunterEmailStatus({ verification: 'invalid', sourceUrl: 'https://x.y' }), 'invalid');
  assert.equal(hunterEmailStatus({ verification: null, sourceUrl: 'https://x.y/team' }), 'valid');
  assert.equal(hunterEmailStatus({ verification: 'unknown', sourceUrl: null }), 'guessed');
});

test('the same person from different sources becomes one contact', async () => {
  const { insertCompany, upsertContact, contactsForCompany } = await import('../src/lib/repo/leads');
  const companyId = insertCompany({ name: 'Merge Test Co', source: 'web_search', status: 'ready' });
  upsertContact({ company_id: companyId, name: 'Priya Kulkarni', title: 'Founder', linkedin_url: 'https://www.linkedin.com/in/pk', source: 'linkedin' });
  upsertContact({ company_id: companyId, email: 'priya.kulkarni@merge.example', email_status: 'guessed', email_source: 'inferred', name: 'Dr. Priya Kulkarni', source: 'website' });
  upsertContact({ company_id: companyId, name: 'Priya Kulkarni', email: 'priya@merge.example', email_status: 'verified', email_source: 'directory', confidence: 95, phone: '+91 98220 12345', x_url: 'https://x.com/pk', source: 'hunter' });
  upsertContact({ company_id: companyId, name: 'Priya Kulkarni', title: 'Dentist', source: 'website' });
  const people = contactsForCompany(companyId);
  assert.equal(people.length, 1, JSON.stringify(people));
  const p = people[0];
  assert.equal(p.role, 'founder', 'a junior-sounding title does not replace a senior one');
  assert.equal(p.email, 'priya@merge.example', 'confirmed email replaces the guess');
  assert.equal(p.email_status, 'verified');
  assert.equal(p.linkedin_url, 'https://www.linkedin.com/in/pk');
  assert.equal(p.x_url, 'https://x.com/pk');
  assert.equal(p.phone, '+91 98220 12345');
});

test('role-like titles become roles; plurals and CXO are understood', async () => {
  const { titlesToRoles, titleMatches, isTargetPerson } = await import('../src/lib/roles');
  assert.deepEqual(titlesToRoles(['Founders', 'CFO', 'CTO', 'CXO', 'Managers']), {
    roles: ['founder', 'cfo', 'cto', 'ceo', 'coo', 'cmo', 'clevel', 'manager'],
    rest: [],
  });
  assert.deepEqual(titlesToRoles(['Practice Manager', 'MD', 'Owners']), { roles: ['ceo', 'owner'], rest: ['Practice Manager'] });
  assert.ok(titleMatches('Founder & CEO', ['Founders']));
  const legacy = { target_roles: ['founder'], job_titles: ['CXO', 'Managers'] };
  assert.ok(isTargetPerson({ title: 'Chief Revenue Officer', role: null }, legacy));
  assert.ok(isTargetPerson({ title: 'Store Manager', role: null }, legacy));
  assert.ok(!isTargetPerson({ title: 'Sales Executive', role: null }, legacy));
});

test('saved profiles move role-like titles onto role choices', async () => {
  const { db, promoteRoleTitles } = await import('../src/lib/db');
  const { getProfile } = await import('../src/lib/repo/profiles');
  const conn = db();
  const r = conn
    .prepare("INSERT INTO profiles (name, job_titles, target_roles) VALUES ('Legacy', ?, ?)")
    .run(JSON.stringify(['Founders', 'CFO', 'Practice Manager']), JSON.stringify(['owner']));
  promoteRoleTitles(conn);
  const p = getProfile(Number(r.lastInsertRowid))!;
  assert.deepEqual(p.target_roles, ['founder', 'owner', 'cfo']);
  assert.deepEqual(p.job_titles, ['Practice Manager']);
});

test('specific map categories do not pull in every factory', () => {
  const tags = osmTagsFor(['Jewellery manufacturer']);
  assert.ok(tags.some((t) => t.key === 'shop' && t.value === 'jewelry'));
  assert.ok(tags.some((t) => t.key === 'craft' && t.value === 'jeweller'));
  assert.ok(!tags.some((t) => t.key === 'industrial' || t.key === 'man_made'), JSON.stringify(tags));
  assert.ok(osmTagsFor(['manufacturer']).some((t) => t.key === 'man_made'), 'generic terms still work on their own');
});

test('a shop listing alone does not qualify for a manufacturer profile', async () => {
  const { rulesScore } = await import('../src/lib/agent/analyze');
  const profile = {
    id: 9, name: 'Jewellery makers', description: '', categories: ['Jewellery manufacturer'], locations: ['Mumbai, India'], keywords: [],
    exclude_keywords: [], job_titles: [], company_size: '', min_score: 60, run_interval_minutes: 360, max_new_leads_per_run: 40,
    campaign_id: null, active: true, target_roles: [], plan: null, plan_source: null, next_run_at: null, last_run_at: null,
    last_run_summary: null, created_at: '', updated_at: '', sources: { osm: true, google_places: false, web_search: false, linkedin: false, x: false },
  } satisfies Profile;
  const plan = sanitizePlan(rulesPlan(profile), profile);
  const shop = {
    name: 'Sparkle Jewels', category: 'jewelry', industry: null, summary: null, address: 'Mumbai', city: 'Mumbai', source: 'osm', phone: '+91 22 1234 5678',
    page_text: 'Bridal collection, rings and necklaces. Visit our showroom in Mumbai.',
  } as unknown as Parameters<typeof rulesScore>[2];
  const retail = rulesScore(profile, plan, shop, []);
  assert.ok(retail.score < 60, JSON.stringify(retail));
  const maker = rulesScore(profile, plan, { ...shop, page_text: 'Leading gold jewellery manufacturer in Mumbai supplying retailers.' } as typeof shop, []);
  assert.ok(maker.score >= 60, JSON.stringify(maker));
});
