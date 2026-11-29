// Run with:  node --test test/
// Exercises the real modules against a mocked `chrome` API and mocked LinkedIn/Hunter HTTP.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// ---------------- chrome mock (must exist before importing storage.js) ----------------
const store = {};
globalThis.chrome = {
  storage: {
    local: {
      async get(keys) {
        if (keys == null) return { ...store };
        const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in store) out[k] = structuredClone(store[k]);
        return out;
      },
      async set(obj) {
        Object.assign(store, structuredClone(obj));
      },
      async remove(keys) {
        for (const k of [].concat(keys)) delete store[k];
      },
    },
  },
  cookies: {
    async get({ name }) {
      return { JSESSIONID: { value: '"ajax:123"' }, li_at: { value: 'x' } }[name] || null;
    },
  },
};

// ---------------- fixtures ----------------
const TYPES = {
  C: 'com.linkedin.voyager.dash.social.Comment',
  SD: 'com.linkedin.voyager.dash.social.SocialDetail',
  CNT: 'com.linkedin.voyager.dash.feed.SocialActivityCounts',
  P: 'com.linkedin.voyager.dash.identity.profile.Profile',
};

function commentFixture(n, { company = false } = {}) {
  return [
    {
      $type: TYPES.C,
      entityUrn: `urn:li:fsd_comment:(${n},urn:li:activity:7067849833004322817)`,
      createdAt: 1700000000000 + n,
      pinned: n === 1,
      permalink: `https://www.linkedin.com/feed/update/urn:li:activity:7067849833004322817?commentUrn=${n}${n === 6 ? '&replyUrn=r6' : ''}`,
      commentary: { text: n === 2 ? '=HYPERLINK("x")' : `Great post #${n}, "really"` },
      '*socialDetail': `sd-${n}`,
      actorUnion: company ? {} : { profileUrn: `urn:li:fsd_profile:P${n}` },
      commenter: {
        trackingActionType: company ? 'viewCompany' : 'viewMember',
        navigationUrl: `https://www.linkedin.com/in/user-${n}?miniProfileUrn=abc`,
        subtitle: `Engineer at Co${n}`,
        author: n === 3,
        commenterProfileId: `ACoAA${n}`,
        title: { text: company ? `Acme Corp ${n}` : `First${n} Last${n}` },
        actor: {},
        supplementaryActorInfo: { text: ' • 2nd' },
      },
    },
    { $type: TYPES.SD, entityUrn: `sd-${n}`, '*totalSocialActivityCounts': `cnt-${n}` },
    { $type: TYPES.CNT, entityUrn: `cnt-${n}`, numComments: n % 3, reactionTypeCounts: [{ count: 2 }, { count: n }] },
    company
      ? null
      : {
          $type: TYPES.P,
          entityUrn: `urn:li:fsd_profile:P${n}`,
          firstName: `First${n}`,
          lastName: `Last${n}`,
          publicIdentifier: `user-${n}`,
          profilePicture: {
            a11yText: n === 4 ? 'First4 Last4 is open to work' : '',
            displayImageReferenceResolutionResult: {
              vectorImage: {
                rootUrl: 'https://media.licdn.com/img/',
                artifacts: [
                  { width: 100, fileIdentifyingUrlPathSegment: 'small.jpg' },
                  { width: 800, fileIdentifyingUrlPathSegment: 'big.jpg' },
                ],
              },
            },
          },
        },
  ].filter(Boolean);
}

function commentsPage(start, total) {
  const included = [];
  for (let n = start + 1; n <= Math.min(start + 10, total); n++) {
    included.push(...commentFixture(n, { company: n === 5 }));
  }
  return { data: { data: { socialDashCommentsBySocialDetail: { paging: { total } } } }, included };
}

const profileFixture = (id) => ({
  elements: [
    {
      publicIdentifier: id,
      firstName: 'F',
      lastName: 'L',
      headline: `Headline of ${id}`,
      industry: { name: 'Software' },
      geoLocation: { geo: { defaultLocalizedNameWithoutCountryName: 'Berlin', country: { defaultLocalizedName: 'Germany' } } },
      primaryLocale: { country: 'DE', language: 'de' },
      profileSkills: { elements: [{ name: 'JS' }, { name: 'Go' }] },
      profileEducations: { elements: [{ schoolName: 'TU', degreeName: 'MSc', dateRange: { start: { year: 2010 }, end: { year: 2012 } } }] },
      profilePositionGroups: {
        elements: [
          {
            profilePositionInPositionGroup: {
              elements: [
                {
                  title: 'CTO',
                  companyName: 'Acme',
                  companyUrn: 'urn:li:fsd_company:42',
                  dateRange: { start: { year: 2020, month: 3 } },
                  company: { universalName: 'acme', url: 'https://www.linkedin.com/company/acme', employeeCountRange: { start: 11, end: 50 } },
                },
              ],
            },
          },
          {
            profilePositionInPositionGroup: {
              elements: [
                {
                  title: 'Lead Engineer',
                  companyName: 'Globex',
                  locationName: 'Munich',
                  employmentType: { name: 'Full-time' },
                  dateRange: { start: { year: 2015, month: 1 }, end: { year: 2020, month: 2 } },
                },
              ],
            },
          },
        ],
      },
      profileLanguages: { elements: [{ name: 'German', proficiency: 'NATIVE_OR_BILINGUAL' }, { name: 'English' }] },
      profileHonors: { elements: [{ title: 'Top 40 under 40', issuer: 'Forbes' }] },
    },
  ],
});

// ---------------- fetch mock ----------------
const calls = [];
const TOTAL_COMMENTS = 23;
globalThis.fetch = async (url, opts = {}) => {
  calls.push({ url: String(url), opts });
  const u = new URL(url);
  const json = (body, status = 200) => ({ ok: status < 300, status, statusText: '', json: async () => body, text: async () => JSON.stringify(body) });

  if (u.hostname === 'www.linkedin.com') {
    assert.equal(opts.headers?.['csrf-token'] ?? 'ajax:123', 'ajax:123');
    if (u.pathname === '/voyager/api/feed/updatesV2') {
      return json({
        data: { '*elements': ['urn:li:fs_updateV2:X'] },
        included: [
          { entityUrn: 'urn:li:fs_updateV2:X', '*socialDetail': 'urn:li:fs_socialDetail:X' },
          { entityUrn: 'urn:li:fs_socialDetail:X', dashEntityUrn: 'urn:li:fsd_socialDetail:(urn:li:activity:7067849833004322817,urn:li:activity:7067849833004322817,urn:li:highlightedReply:-)' },
        ],
      });
    }
    if (u.pathname === '/voyager/api/graphql') {
      const start = Number(u.search.match(/start:(\d+)/)[1]);
      assert.match(u.search, /socialDetailUrn:urn%3Ali%3Afsd_socialDetail%3A%28/);
      return json(commentsPage(start, TOTAL_COMMENTS));
    }
    if (u.pathname === '/voyager/api/identity/dash/profiles') {
      const id = u.searchParams.get('memberIdentity');
      if (id === 'user-7') return json({}, 404); // non-fatal: row gets an error, job continues
      return json(profileFixture(id));
    }
    const contact = u.pathname.match(/^\/voyager\/api\/identity\/profiles\/([^/]+)\/profileContactInfo$/);
    if (contact) {
      const id = decodeURIComponent(contact[1]);
      if (id === 'user-3') return json({}, 403); // not shared with us: row error, job continues
      if (id !== 'user-1') return json({ websites: [] }); // 2nd-degree: nothing shared
      return json({
        emailAddress: 'first1@gmail.com',
        phoneNumbers: [{ number: '+49 170 1234567', type: 'MOBILE' }],
        websites: [{ url: 'https://first1.dev', type: { 'com.linkedin.voyager.identity.profile.StandardWebsite': { category: 'PERSONAL' } } }],
        twitterHandles: [{ name: 'first1' }],
        connectedAt: 1700000000000,
      });
    }
    if (u.pathname === '/voyager/api/organization/companies') {
      return json({ included: [{ $type: 'com.linkedin.voyager.organization.Company', name: 'Acme', universalName: 'acme', companyPageUrl: 'https://www.acme.io/home' }] });
    }
  }
  if (u.hostname === 'api.hunter.io' && u.pathname === '/v2/email-finder') {
    assert.equal(u.searchParams.get('domain'), 'acme.io');
    return json({ data: { email: `${u.searchParams.get('linkedin_handle')}@acme.io`, score: 91, verification: { status: 'valid' } } });
  }
  throw new Error(`Unexpected fetch ${url}`);
};

// ---------------- imports (after mocks) ----------------
const { parsePostInput, fallbackSocialDetailUrn } = await import('../src/lib/postUrl.js');
const { parseCommentsResponse, findSocialDetailUrnInHtml, parseProfile, parseContactInfo, yearsOfExperience, domainFromUrl } = await import('../src/lib/parse.js');
const { toTable, toCsv, toJson, availableGroups, applyRowOptions, COLUMN_GROUPS, DEFAULT_HIDDEN, resolveHidden } = await import('../src/lib/export.js');
const storage = await import('../src/lib/storage.js');
const { ExportJob, STATUS } = await import('../src/dashboard/job.js');

// ---------------- tests ----------------
test('parsePostInput handles all link shapes', () => {
  const a = parsePostInput('https://www.linkedin.com/posts/leadership-first_leadership-management-activity-7067849833004322817-3d8V/?utm_source=x');
  assert.deepEqual([a.ok, a.kind, a.id], [true, 'activity', '7067849833004322817']);
  assert.equal(a.slug, 'leadership-first_leadership-management-activity-7067849833004322817-3d8V');

  const b = parsePostInput('https://www.linkedin.com/feed/update/urn:li:ugcPost:7100000000000000000/');
  assert.deepEqual([b.ok, b.kind, b.id], [true, 'ugcPost', '7100000000000000000']);

  const c = parsePostInput('https://www.linkedin.com/feed/update/urn%3Ali%3Aactivity%3A7111111111111111111');
  assert.equal(c.id, '7111111111111111111');

  assert.equal(parsePostInput('7067849833004322817').id, '7067849833004322817');
  assert.equal(parsePostInput('urn:li:share:7000000000000000001').kind, 'share');
  assert.equal(parsePostInput('linkedin.com/posts/a_b-activity-7000000000000000002-xx').id, '7000000000000000002');

  assert.equal(parsePostInput('').ok, false);
  assert.equal(parsePostInput('https://example.com/posts/x-activity-1').ok, false);
  assert.equal(parsePostInput('https://www.linkedin.com/in/someone/').ok, false);

  assert.equal(
    fallbackSocialDetailUrn({ kind: 'activity', id: '1' }),
    'urn:li:fsd_socialDetail:(urn:li:activity:1,urn:li:activity:1,urn:li:highlightedReply:-)'
  );
});

test('parseCommentsResponse extracts commenters', () => {
  const { total, comments } = parseCommentsResponse(commentsPage(0, 23));
  assert.equal(total, 23);
  assert.equal(comments.length, 10);
  const c1 = comments[0];
  assert.equal(c1.publicIdentifier, 'user-1');
  assert.equal(c1.firstName, 'First1');
  assert.equal(c1.profileUrl, 'https://www.linkedin.com/in/user-1');
  assert.equal(c1.pictureUrl, 'https://media.licdn.com/img/big.jpg');
  assert.equal(c1.numLikes, 3);
  assert.equal(c1.connectionDegree, '2nd');
  assert.equal(c1.pinned, true);
  assert.equal(comments[3].openToWork, true);
  assert.equal(comments[2].isAuthor, true);
  assert.equal(comments[4].commenterType, 'company');
  assert.equal(comments[5].isReply, true, 'replyUrn in the permalink marks a reply');
  assert.equal(comments[0].isReply, false);
  assert.throws(() => parseCommentsResponse({ data: {} }), /no comment data/);
});

test('findSocialDetailUrnInHtml + domainFromUrl + parseProfile', () => {
  const html = 'x "urn:li:fsd_socialDetail:(urn:li:activity:1,urn:li:activity:1,urn:li:highlightedReply:-)" y urn:li:fsd_socialDetail:(urn:li:ugcPost:22,urn:li:activity:23,urn:li:highlightedReply:-)';
  assert.match(findSocialDetailUrnInHtml(html, '22'), /ugcPost:22/);
  assert.equal(findSocialDetailUrnInHtml('nothing', '1'), null);
  assert.equal(domainFromUrl('https://www.acme.io/home'), 'acme.io');
  assert.equal(domainFromUrl('acme.com'), 'acme.com');
  const p = parseProfile(profileFixture('user-1'));
  assert.equal(p.company.companyName, 'Acme');
  assert.equal(p.company.companyId, '42');
  assert.equal(p.company.startDate, '2020-03');
  assert.equal(p.school.schoolName, 'TU');
  assert.equal(p.skills, 'JS\nGo');
  assert.equal(p.positions.length, 2);
  assert.deepEqual(p.positions.map((x) => [x.companyName, x.current]), [['Acme', true], ['Globex', false]]);
  assert.equal(p.languages, 'German (native or bilingual)\nEnglish');
  assert.equal(p.honors, 'Top 40 under 40 — Forbes');
  assert.equal(yearsOfExperience(p.positions, new Date(2025, 0, 1)), 10);
});

test('parseContactInfo reads email, phone, websites, twitter', () => {
  const c = parseContactInfo({
    emailAddress: 'a@b.com',
    phoneNumbers: [{ number: '+1 555', type: 'WORK' }, { number: '+1 666' }],
    websites: [{ url: 'https://x.io', type: { 'com.linkedin.voyager.identity.profile.StandardWebsite': { category: 'COMPANY' } } }, { url: 'https://blog.io', type: { 'com.linkedin.voyager.identity.profile.CustomWebsite': { label: 'Blog' } } }],
    twitterHandles: [{ name: 'ab' }],
    connectedAt: Date.UTC(2023, 4, 6),
  });
  assert.equal(c.email, 'a@b.com');
  assert.equal(c.phones, '+1 555 (work)\n+1 666');
  assert.equal(c.websites, 'https://x.io (company)\nhttps://blog.io (blog)');
  assert.equal(c.twitter, '@ab');
  assert.equal(c.connectedAt, '2023-05-06');
  // normalized responses wrap the entity in `data`
  assert.equal(parseContactInfo({ data: { emailAddress: 'n@x.y' } }).email, 'n@x.y');
  assert.equal(parseContactInfo({}).email, '');
});

test('toTable / toCsv produce safe CSV with dynamic columns', () => {
  const { comments } = parseCommentsResponse(commentsPage(0, 3));
  const basic = toTable(comments);
  assert.ok(!basic.fields.includes('Company Name'));
  const csv = toCsv(basic);
  assert.ok(csv.startsWith('﻿Full Name,First Name,Last Name'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`), 'formula is neutralised');
  assert.ok(csv.includes('"Great post #1, ""really"""'), 'quotes escaped');

  const enriched = toTable([{ ...comments[0], user: parseProfile(profileFixture('user-1')), email: { email: 'a@b.c', score: 90, verifyStatus: 'deliverable' } }]);
  assert.ok(enriched.fields.includes('Company Name') && enriched.fields.includes('Work Email'));
  assert.equal(enriched.data[0]['Company Name'], 'Acme');
  assert.equal(enriched.data[0]['Work Email'], 'a@b.c');
  assert.equal(enriched.data[0]['Best Email'], 'a@b.c');
  assert.equal(enriched.data[0]['Email Source'], 'Hunter');
  assert.equal(enriched.data[0]['Previous Companies'], 'Globex');
  assert.match(enriched.data[0].Experience, /^CTO @ Acme · 2020-03 – Present\nLead Engineer @ Globex · Full-time · 2015-01 – 2020-02 · Munich$/);
  assert.equal(enriched.data[0]['All Education'], 'TU · MSc · 2010 – 2012');
  assert.ok(!enriched.fields.includes('Phone'), 'contact columns only when contact info was requested');

  const withContact = toTable([{ ...comments[0], user: parseProfile(profileFixture('user-1')), contact: { email: 'me@gmail.com', phones: '+1 555' }, email: { email: 'a@b.c' } }]);
  assert.equal(withContact.data[0]['Best Email'], 'me@gmail.com');
  assert.equal(withContact.data[0]['Email Source'], 'LinkedIn');
  assert.equal(withContact.data[0].Phone, '+1 555');
});

test('column picker: groups per job options, hidden columns left out of CSV and JSON', () => {
  assert.deepEqual(availableGroups({}).map((g) => g.key), ['commenter', 'comment']);
  assert.deepEqual(
    availableGroups({ withProfile: true, withContact: true }).map((g) => g.key),
    ['commenter', 'comment', 'bestEmail', 'job', 'experience', 'background', 'personal', 'contact']
  );
  assert.equal(availableGroups({ withProfile: true, withEmail: true }).at(-1).key, 'hunter');
  // every column toTable can produce belongs to exactly one group
  const grouped = COLUMN_GROUPS.flatMap((g) => g.fields);
  assert.equal(new Set(grouped).size, grouped.length);

  const { comments } = parseCommentsResponse(commentsPage(0, 2));
  const records = [{ ...comments[0], user: parseProfile(profileFixture('user-1')), contact: { email: 'x@y.z', phones: '+1' } }];
  const full = toTable(records);
  assert.ok(full.fields.every((f) => grouped.includes(f)), 'no ungrouped columns');

  const picked = toTable(records, { hidden: ['Comment Text', 'Phone', 'Not A Column'] });
  assert.equal(picked.fields.length, full.fields.length - 2);
  assert.ok(!picked.fields.includes('Comment Text') && !picked.fields.includes('Phone'));
  assert.ok(!toCsv(picked).includes('Comment Text'));
  const json = JSON.parse(toJson(picked))[0];
  assert.ok(!('Phone' in json) && !('Comment Text' in json));
  assert.equal(json['Best Email'], 'x@y.z');
  assert.equal(toTable(records, { hidden: full.fields }).fields.length, 0);

  // Defaults: only the recommended columns, and every recommended name is a real column
  for (const g of COLUMN_GROUPS) assert.ok(g.recommended.every((f) => g.fields.includes(f)), g.key);
  assert.equal(resolveHidden(null), DEFAULT_HIDDEN);
  assert.deepEqual(resolveHidden({ hidden: [] }), [], 'an explicit "select all" is respected');
  const def = toTable(records, { hidden: resolveHidden(null) });
  assert.ok(def.fields.includes('Full Name') && def.fields.includes('Experience') && def.fields.includes('Phone'));
  assert.ok(!def.fields.includes('Profile ID') && !def.fields.includes('Picture URL') && !def.fields.includes('Contact Error'));
});

test('row options: one row per person, leave out author / replies', () => {
  const r = (id, person, extra = {}) => ({ id, publicIdentifier: person, firstName: person, lastName: '', text: `text ${id}`, ...extra });
  const records = [
    r('a1', 'author', { isAuthor: true }),
    r('b1', 'bob'),
    r('a2', 'author', { isAuthor: true, isReply: true }),
    r('b2', 'bob', { isReply: true }),
    r('c1', 'cara', { isReply: true }),
    r('a3', 'author', { isAuthor: true, isReply: true }),
  ];
  const all = applyRowOptions(records, {});
  assert.equal(all.length, 6);
  assert.deepEqual(all.map((x) => x.personCommentCount), [3, 2, 3, 2, 1, 3]);

  const people = applyRowOptions(records, { onePerPerson: true });
  assert.deepEqual(people.map((x) => x.id), ['a1', 'b1', 'c1'], 'first appearance order, top-level comment kept');
  assert.equal(people[0].text, 'text a1\n\ntext a2\n\ntext a3');
  assert.equal(people[0].personCommentCount, 3);
  assert.equal(people[2].text, 'text c1');

  assert.deepEqual(applyRowOptions(records, { skipAuthor: true }).map((x) => x.id), ['b1', 'b2', 'c1']);
  assert.deepEqual(applyRowOptions(records, { skipReplies: true }).map((x) => x.id), ['a1', 'b1']);
  assert.deepEqual(applyRowOptions(records, { onePerPerson: true, skipAuthor: true }).map((x) => x.id), ['b1', 'c1']);

  // old saved rows: isReply false but the link says reply
  assert.equal(applyRowOptions([r('x', 'x', { commentUrl: 'https://l.com/u?commentUrn=1&replyUrn=2' })], { skipReplies: true }).length, 0);

  const t = toTable(records, { rows: { onePerPerson: true } });
  assert.equal(t.data.length, 3);
  assert.equal(t.data[1]['Comment Count'], 2);
});

test('storage: settings defaults and history trimming', async () => {
  assert.equal((await storage.getSettings()).exportType, 'csv');
  await storage.saveSettings({ exportType: 'json' });
  assert.equal((await storage.getSettings()).exportType, 'json');
  await storage.saveSettings({ exportType: 'csv' });

  for (let i = 0; i < 102; i++) await storage.createJob({ id: `t${i}`, input: 'x' });
  const jobs = await storage.listJobs();
  assert.equal(jobs.length, 100);
  assert.equal(jobs[0].id, 't101');
  assert.ok(!('rows:t0' in store), 'old rows removed');
  await storage.clearJobs();
  assert.equal((await storage.listJobs()).length, 0);
});

function runJob(job) {
  return new Promise((resolve, reject) => {
    job.addEventListener('finished', resolve);
    job.addEventListener('update', () => {
      if (job.status === STATUS.PAUSED) reject(new Error(`job paused: ${job.error}`));
    });
    job.start();
  });
}

test('end-to-end export job (comments only, no delays)', async () => {
  await storage.saveSettings({ delayMin: 0, delayMax: 0, pauseEvery: 0 });
  const post = parsePostInput('https://www.linkedin.com/posts/a_b-activity-7067849833004322817-3d8V/');
  const meta = await storage.createJob({ id: 'e2e1', input: 'x', post, sortOrder: 'RELEVANCE', limit: 15, withProfile: false, withEmail: false });
  const job = new ExportJob(meta);
  await job.load();
  await runJob(job);
  assert.equal(job.rows.length, 15, 'stops at the limit');
  await job.persist(true);
  const saved = await storage.getJob('e2e1');
  assert.equal(saved.finished, true);
  assert.equal(saved.total, 15);
  assert.equal((await storage.getRows('e2e1')).length, 15);
});

test('end-to-end export job with profiles + emails, then resume-safe', async () => {
  await storage.saveEmailFinder({ apiKey: 'k', delaySeconds: 0 });
  const post = parsePostInput('https://www.linkedin.com/feed/update/urn:li:activity:7067849833004322817/');
  const meta = await storage.createJob({ id: 'e2e2', input: 'x', post, sortOrder: 'REVERSE_CHRONOLOGICAL', limit: 1000, withProfile: true, withEmail: true, withContact: true });
  const job = new ExportJob(meta);
  await job.load();
  calls.length = 0;
  await runJob(job);

  assert.equal(job.rows.length, TOTAL_COMMENTS, 'collects every comment when under the limit');
  assert.ok(job.rows.every((r) => r.enriched));
  const company = job.rows.find((r) => r.commenterType === 'company');
  assert.equal(company.user, undefined, 'company commenters are not enriched');
  const missing = job.rows.find((r) => r.publicIdentifier === 'user-7');
  assert.match(missing.profileError, /404/);
  const ok = job.rows.find((r) => r.publicIdentifier === 'user-1');
  assert.equal(ok.user.company.companyName, 'Acme');
  assert.equal(ok.email.email, 'user-1@acme.io');
  assert.equal(ok.email.verifyStatus, 'deliverable');
  assert.equal(ok.contact.email, 'first1@gmail.com');
  assert.equal(ok.contact.phones, '+49 170 1234567 (mobile)');
  assert.match(job.rows.find((r) => r.publicIdentifier === 'user-3').contactError, /403/, '403 on contact info does not pause the job');
  assert.equal(job.rows.find((r) => r.publicIdentifier === 'user-2').contact.email, '');
  assert.ok(calls.some((c) => c.url.includes('sortOrder:REVERSE_CHRONOLOGICAL')));

  const table = toTable(job.readyRows);
  assert.equal(table.data.length, TOTAL_COMMENTS);
  assert.ok(table.fields.includes('Verify Status'));
  assert.ok(table.fields.includes('Phone') && table.fields.includes('Experience'));
  const row1 = table.data.find((r) => r['Public Identifier'] === 'user-1');
  assert.equal(row1['Best Email'], 'first1@gmail.com');
  assert.equal(row1['Email Source'], 'LinkedIn');

  // A reloaded finished job does not refetch anything
  await job.persist(true);
  const again = new ExportJob(await storage.getJob('e2e2'));
  await again.load();
  assert.equal(again.status, STATUS.FINISHED);
  assert.equal(again.rows.length, TOTAL_COMMENTS);
});
