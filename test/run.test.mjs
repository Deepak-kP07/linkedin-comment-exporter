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

const MAIN_POST = '7067849833004322817';
function commentFixture(n, { company = false, postId = MAIN_POST } = {}) {
  return [
    {
      $type: TYPES.C,
      entityUrn: `urn:li:fsd_comment:(${n},urn:li:activity:${postId})`,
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

function commentsPage(start, total, postId = MAIN_POST) {
  const included = [];
  for (let n = start + 1; n <= Math.min(start + 10, total); n++) {
    included.push(...commentFixture(n, { company: n === 5, postId }));
  }
  return { data: { data: { socialDashCommentsBySocialDetail: { paging: { total } } } }, included };
}

const profileFixture = (id) => ({
  elements: [
    {
      entityUrn: `urn:li:fsd_profile:ACoAA-${id}`,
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

// Profile posts: post n was created n days before 2025-06-01; ids encode the time like LinkedIn's
const POSTS_TOTAL = 45;
const BASE_MS = Date.UTC(2025, 5, 1);
const postIdFor = (n) => ((BigInt(BASE_MS - n * 86400000) << 22n) + BigInt(n)).toString();
const counts = (n) => ({
  numLikes: 10 + n,
  numComments: n % 3, // every third post has no comments
  numShares: n % 5,
  reactionTypeCounts: [
    { reactionType: 'LIKE', count: 8 + n },
    { reactionType: 'PRAISE', count: 2 },
  ],
});
const owner = { name: { text: 'Jane Doe' }, description: { text: 'Founder at Acme' }, navigationContext: { actionTarget: 'https://www.linkedin.com/in/jane-doe?miniProfileUrn=x' } };
function postUpdate(n) {
  const urn = `urn:li:activity:${postIdFor(n)}`;
  const social = { totalSocialActivityCounts: counts(n), dashEntityUrn: `urn:li:fsd_socialDetail:(${urn},${urn},urn:li:highlightedReply:-)` };
  const base = { entityUrn: `urn:li:fs_updateV2:(${urn},MEMBER_SHARES,EMPTY,DEFAULT,false)`, updateMetadata: { urn }, socialDetail: social };
  switch (n % 4) {
    case 0: // plain repost: shown as the original post with a header
      return {
        ...base,
        header: { text: { text: 'Jane Doe reposted this' } },
        actor: { name: { text: 'Bob Smith' }, navigationContext: { actionTarget: 'https://www.linkedin.com/in/bob-smith?x=1' } },
        commentary: { text: { text: `Bob's post ${n}` } },
      };
    case 1: // original with image, hashtags and a mention
      return {
        ...base,
        actor: owner,
        commentary: { text: { text: `Post ${n} thanks Acme Corp #growth #b2b`, attributes: [{ start: 14, length: 9, type: 'COMPANY_NAME' }] } },
        content: { 'com.linkedin.voyager.feed.render.ImageComponent': { images: [{ attributes: [{ vectorImage: { rootUrl: 'https://media.licdn.com/p/', artifacts: [{ width: 800, fileIdentifyingUrlPathSegment: `img${n}.jpg` }] } }] }] } },
        socialContent: { shareUrl: `https://www.linkedin.com/posts/jane-doe_post-${n}?utm=x` },
      };
    case 2: // quote repost (repost with their own text)
      return {
        ...base,
        actor: owner,
        commentary: { text: { text: `My take on this ${n}` } },
        resharedUpdate: { updateMetadata: { urn: 'urn:li:activity:7000000000000000009' }, actor: { name: { text: 'Carol' }, navigationContext: { actionTarget: 'https://www.linkedin.com/in/carol' } } },
      };
    default: // original document post
      return {
        ...base,
        actor: owner,
        commentary: { text: { text: `Carousel ${n}` } },
        content: { 'com.linkedin.voyager.feed.render.DocumentComponent': { document: { title: 'Deck', transcribedDocumentUrl: 'https://media.licdn.com/doc.pdf' } } },
      };
  }
}
function postsPage(start) {
  const elements = [];
  for (let n = start + 1; n <= Math.min(start + 20, POSTS_TOTAL); n++) elements.push(postUpdate(n));
  const more = start + 20 < POSTS_TOTAL;
  return { elements, metadata: { paginationToken: more ? `tok-${start + 20}` : '' }, paging: { start, count: 20 } };
}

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
      const postId = u.search.match(/activity%3A(\d+)/)[1];
      // posts from the profile feed have (n % 3) comments, the main test post TOTAL_COMMENTS
      const n = [...Array(POSTS_TOTAL + 1).keys()].find((i) => i && postIdFor(i) === postId);
      return json(commentsPage(start, n ? n % 3 : TOTAL_COMMENTS, postId));
    }
    if (u.pathname === '/voyager/api/identity/profileUpdatesV2') {
      assert.equal(u.searchParams.get('q'), 'memberShareFeed');
      assert.equal(u.searchParams.get('profileUrn'), 'urn:li:fsd_profile:ACoAA-jane-doe');
      const start = Number(u.searchParams.get('start'));
      if (start > 0) assert.equal(u.searchParams.get('paginationToken'), `tok-${start}`);
      return json(postsPage(start));
    }
    if (u.pathname === '/voyager/api/identity/dash/profiles') {
      const id = u.searchParams.get('memberIdentity');
      if (id === 'user-7' || id === 'nobody') return json({}, 404); // non-fatal: row gets an error, job continues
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
const { parseProfileInput, isProfilePage } = await import('../src/lib/profileUrl.js');
const { parseCommentsResponse, findSocialDetailUrnInHtml, parseProfile, parseContactInfo, yearsOfExperience, domainFromUrl, parseProfilePosts, postedAtFromId, denormalize, findImpressions } = await import('../src/lib/parse.js');
const { toTable, toCsv, toJson, availableGroups, applyRowOptions, COLUMN_GROUPS, POST_COLUMN_GROUPS, DEFAULT_HIDDEN, resolveHidden, exportFileBase, formatTime } = await import('../src/lib/export.js');
const storage = await import('../src/lib/storage.js');
const { ExportJob, PostsJob, jobRunner, STATUS } = await import('../src/dashboard/job.js');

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
  assert.deepEqual(availableGroups({ fromPosts: { who: 'x' } }).map((g) => g.key), ['onPost', 'commenter', 'comment']);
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

// ======================= Posts by a person =======================

test('parseProfileInput handles profile links and rejects the rest', () => {
  const a = parseProfileInput('https://www.linkedin.com/in/jane-doe/recent-activity/all/?x=1');
  assert.deepEqual([a.ok, a.publicIdentifier, a.profileId, a.url], [true, 'jane-doe', '', 'https://www.linkedin.com/in/jane-doe/']);
  assert.equal(parseProfileInput('linkedin.com/in/jane-doe').publicIdentifier, 'jane-doe');
  assert.equal(parseProfileInput('https://de.linkedin.com/in/j%C3%BCrgen-m/').publicIdentifier, 'jürgen-m');
  const id = parseProfileInput('https://www.linkedin.com/in/ACoAABcdEfGhIjKlMn0');
  assert.deepEqual([id.ok, id.profileId, id.publicIdentifier], [true, 'ACoAABcdEfGhIjKlMn0', '']);
  assert.equal(parseProfileInput('urn:li:fsd_profile:ACoAABcdEfGhIjKlMn0').profileId, 'ACoAABcdEfGhIjKlMn0');
  assert.match(parseProfileInput('https://www.linkedin.com/company/acme/').error, /Company pages/);
  assert.match(parseProfileInput('https://www.linkedin.com/posts/a_b-activity-7000000000000000002-xx').error, /post link/);
  assert.equal(parseProfileInput('https://example.com/in/x').ok, false);
  assert.equal(parseProfileInput('').ok, false);
  assert.equal(isProfilePage('https://www.linkedin.com/in/jane-doe/'), true);
  assert.equal(isProfilePage('https://www.linkedin.com/feed/'), false);
});

test('postedAtFromId decodes the time from a post id', () => {
  assert.equal(new Date(postedAtFromId('7067849833004322817')).toISOString(), '2023-05-26T13:11:54.488Z');
  assert.equal(postedAtFromId(postIdFor(3)), BASE_MS - 3 * 86400000);
  assert.equal(postedAtFromId('123'), null);
  assert.equal(postedAtFromId('abc'), null);
});

test('parseProfilePosts: originals, reposts, quote reposts, media, engagement', () => {
  const who = { publicIdentifier: 'jane-doe', name: 'Jane Doe', headline: 'Founder at Acme', url: 'https://www.linkedin.com/in/jane-doe/' };
  const { posts, paginationToken, count } = parseProfilePosts(postsPage(0), who);
  assert.equal(count, 20);
  assert.equal(posts.length, 20);
  assert.equal(paginationToken, 'tok-20');

  const [p1, p2, p3, p4] = posts;
  assert.equal(p1.recordType, 'post');
  assert.equal(p1.postType, 'Original');
  assert.equal(p1.postUrl, `https://www.linkedin.com/feed/update/urn:li:activity:${postIdFor(1)}/`);
  assert.equal(p1.postedAt, BASE_MS - 86400000);
  assert.equal(p1.mediaType, 'Image');
  assert.equal(p1.mediaUrl, 'https://media.licdn.com/p/img1.jpg');
  assert.equal(p1.hashtags, '#growth #b2b');
  assert.equal(p1.mentions, 'Acme Corp');
  assert.equal(p1.shareUrl, 'https://www.linkedin.com/posts/jane-doe_post-1');
  assert.deepEqual([p1.reactions, p1.comments, p1.reposts], [11, 1, 1]);
  assert.deepEqual(p1.reactionCounts, { LIKE: 9, PRAISE: 2 });
  assert.equal(p1.authorName, 'Jane Doe');
  assert.match(p1.socialDetailUrn, /^urn:li:fsd_socialDetail:\(urn:li:activity:/);

  assert.equal(p2.postType, 'Quote repost');
  assert.equal(p2.originalAuthor, 'Carol');
  assert.equal(p2.originalPostUrl, 'https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000009/');
  assert.equal(p2.text, 'My take on this 2');

  assert.equal(p3.mediaType, 'Document');
  assert.equal(p3.mediaUrl, 'https://media.licdn.com/doc.pdf');
  assert.equal(p3.linkTitle, 'Deck');

  assert.equal(p4.postType, 'Repost');
  assert.equal(p4.originalAuthor, 'Bob Smith');
  assert.equal(p4.originalAuthorUrl, 'https://www.linkedin.com/in/bob-smith');
  assert.equal(p4.authorName, 'Jane Doe', 'author is always the profile owner');

  // A repost is detected from the actor even without the header
  const noHeader = postUpdate(4);
  delete noHeader.header;
  assert.equal(parseProfilePosts({ elements: [noHeader], metadata: {} }, who).posts[0].postType, 'Repost');

  assert.throws(() => parseProfilePosts({}, who), /no post data/);
  assert.equal(parseProfilePosts({ elements: [], metadata: { paginationToken: '' } }, who).count, 0);
});

test('parseProfilePosts reads the normalized response shape too', () => {
  const urn = 'urn:li:activity:7100000000000000001';
  const normalized = {
    data: { '*elements': ['urn:li:fs_updateV2:1'], metadata: { paginationToken: 'next' } },
    included: [
      { entityUrn: 'urn:li:fs_updateV2:1', updateMetadata: { urn }, '*socialDetail': 'sd1', commentary: { text: { text: 'Hello #world' } }, actor: owner },
      { entityUrn: 'sd1', '*totalSocialActivityCounts': 'c1', dashEntityUrn: 'urn:li:fsd_socialDetail:X' },
      { entityUrn: 'c1', numComments: 4, numShares: 2, numLikes: 7, reactionTypeCounts: [{ reactionType: 'EMPATHY', count: 7 }] },
    ],
  };
  assert.equal(denormalize(normalized).elements[0].socialDetail.totalSocialActivityCounts.numComments, 4);
  const { posts, paginationToken } = parseProfilePosts(normalized, { publicIdentifier: 'jane-doe' });
  assert.equal(paginationToken, 'next');
  assert.deepEqual([posts[0].comments, posts[0].reposts, posts[0].reactions], [4, 2, 7]);
  assert.equal(posts[0].socialDetailUrn, 'urn:li:fsd_socialDetail:X');
  assert.equal(posts[0].text, 'Hello #world');
  assert.equal(posts[0].authorName, 'Jane Doe', 'falls back to the actor when the owner name is unknown');
});

test('posts table: columns, reactions by type, leave out plain reposts', () => {
  const { posts } = parseProfilePosts(postsPage(0), { publicIdentifier: 'jane-doe', name: 'Jane Doe' });
  const t = toTable(posts);
  const allPostFields = POST_COLUMN_GROUPS.flatMap((g) => g.fields);
  assert.deepEqual(t.fields, allPostFields);
  assert.equal(new Set(allPostFields).size, allPostFields.length);
  const r1 = t.data[0];
  assert.equal(r1['Posted At'], formatTime(BASE_MS - 86400000));
  assert.match(r1['Posted At'], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.equal(r1['Total Engagement'], 11 + 1 + 1);
  assert.equal(r1.Likes, 9);
  assert.equal(r1.Celebrates, 2);
  assert.equal(r1.Loves, 0);
  assert.equal(t.data[3]['Post Type'], 'Repost');

  assert.equal(applyRowOptions(posts, { onePerPerson: true }).length, 20, 'comment row options do not merge posts');
  const kept = applyRowOptions(posts, { skipReposts: true });
  assert.equal(kept.length, 15);
  assert.ok(kept.every((p) => p.postType !== 'Repost'));
  assert.equal(toTable(posts, { rows: { skipReposts: true } }).data.length, 15);

  const def = toTable(posts, { hidden: resolveHidden(null) });
  assert.deepEqual(def.fields, ['Post Url', 'Posted At', 'Post Text', 'Hashtags', 'Post Type', 'Media Type', 'Original Author', 'Total Engagement', 'Reactions', 'Comments', 'Reposts', 'Author Name']);
  assert.ok(toCsv(def).startsWith('﻿Post Url,Posted At'));
  assert.deepEqual(availableGroups({ type: 'posts' }), POST_COLUMN_GROUPS);
  assert.equal(exportFileBase({ type: 'posts', author: { publicIdentifier: 'jane-doe' } }, 45), 'LI_POSTS_jane-doe_45');
});

test('end-to-end posts export: resolves the profile, follows pagination, stops at the limit', async () => {
  await storage.saveSettings({ delayMin: 0, delayMax: 0, pauseEvery: 0 });
  const profile = parseProfileInput('https://www.linkedin.com/in/jane-doe/');
  const meta = await storage.createJob({ id: 'posts1', type: 'posts', input: profile.url, profile, limit: 30 });
  const job = jobRunner(meta);
  assert.ok(job instanceof PostsJob);
  await job.load();
  calls.length = 0;
  await runJob(job);
  assert.equal(job.rows.length, 30);
  assert.equal(job.meta.author.name, 'F L');
  assert.equal(job.meta.author.profileUrn, 'urn:li:fsd_profile:ACoAA-jane-doe');
  assert.equal(calls.filter((c) => c.url.includes('profileUpdatesV2')).length, 2);
  await job.persist(true);
  const saved = await storage.getJob('posts1');
  assert.equal(saved.finished, true);
  assert.equal(saved.total, 30);

  // Without a limit it reads every page and stops when the token runs out
  const all = jobRunner(await storage.createJob({ id: 'posts2', type: 'posts', input: profile.url, profile, limit: 1000 }));
  await all.load();
  await runJob(all);
  assert.equal(all.rows.length, POSTS_TOTAL);
  assert.equal(all.target, POSTS_TOTAL);

  // A missing profile pauses with a clear message
  const missing = jobRunner(await storage.createJob({ id: 'posts3', type: 'posts', input: 'x', profile: parseProfileInput('linkedin.com/in/nobody'), limit: 10 }));
  await missing.load();
  await assert.rejects(runJob(missing), /Could not find this profile/);
});

test('end-to-end comments from a posts export: one post after another, tagged with the post', async () => {
  const posts = (await storage.getRows('posts2')).filter((p) => p.comments > 0).slice(0, 6);
  const meta = await storage.createJob({
    id: 'fromposts1',
    type: 'comments',
    input: '6 posts by Jane Doe',
    fromPosts: { jobId: 'posts2', who: 'jane-doe', url: 'https://www.linkedin.com/in/jane-doe/' },
    sources: posts.map((p) => ({ post: parsePostInput(p.postUrl), postUrl: p.postUrl, postText: p.text, postedAt: p.postedAt, socialDetailUrn: p.socialDetailUrn, start: 0, total: p.comments, done: false, count: 0 })),
    sortOrder: 'RELEVANCE',
    limit: 1, // per post
    withProfile: false,
  });
  const job = jobRunner(meta);
  assert.ok(job instanceof ExportJob);
  await job.load();
  assert.equal(job.target, 6);
  calls.length = 0;
  await runJob(job);
  assert.equal(job.rows.length, 6, 'one comment per post');
  assert.equal(new Set(job.rows.map((r) => r.postUrl)).size, 6);
  assert.ok(!calls.some((c) => c.url.includes('updatesV2?')), 'socialDetail URNs come from the posts export');
  assert.equal(job.sourcesDone, 6);

  const t = toTable(job.rows, { rows: { onePerPerson: false } });
  assert.deepEqual(t.fields.slice(0, 3), ['Post Url', 'Post Text', 'Posted At']);
  assert.equal(t.data[0]['Post Url'], posts[0].postUrl);
  assert.equal(exportFileBase(job.meta, 6), 'LI_COMMENTS_jane-doe_6posts_6');

  // Plain single-post comment exports don't get the post columns
  const { comments } = parseCommentsResponse(commentsPage(0, 2));
  assert.ok(!toTable(comments).fields.includes('Post Url'));
});

test('formatTime: local "YYYY-MM-DD HH:mm"', () => {
  const d = new Date(2026, 10, 28, 9, 5, 33); // 28 Nov 2026, 09:05:33 local time
  assert.equal(formatTime(d.getTime()), '2026-11-28 09:05');
  assert.equal(formatTime(null), '');
  assert.equal(formatTime(NaN), '');
});

test('findImpressions: numeric fields or "1,234 impressions" text, else empty', () => {
  assert.equal(findImpressions({ a: { analytics: { numImpressions: 812 } } }), 812);
  assert.equal(findImpressions({ footer: { text: { text: '1,234 impressions' } } }), 1234);
  assert.equal(findImpressions({ x: [{ y: '2.5K impressions' }] }), 2500);
  assert.equal(findImpressions({ text: 'My post about impressions and 5 impressions of it' }), '');
  assert.equal(findImpressions(postUpdate(1)), '');
  // reaches the posts parser
  const own = { ...postUpdate(1), analyticsFooter: { text: { text: '3,210 impressions' } } };
  assert.equal(parseProfilePosts({ elements: [own], metadata: {} }, { publicIdentifier: 'jane-doe' }).posts[0].impressions, 3210);
});

test('posts from a real response shape: liked posts, mentions next to bold unicode text', () => {
  const who = { publicIdentifier: 'jane-doe', name: 'Jane Doe' };
  const actor = (name, id) => ({ name: { text: name }, navigationContext: { actionTarget: `https://www.linkedin.com/in/${id}?miniProfileUrn=x` } });
  const social = (urn, n) => ({ urn, threadId: urn.replace('urn:li:', ''), dashEntityUrn: `urn:li:fsd_socialDetail:(${urn},${urn},urn:li:highlightedReply:-)`, totalSocialActivityCounts: { numComments: n, numLikes: n, numShares: 0, reactionTypeCounts: [{ count: n, reactionType: 'LIKE' }] } });
  const own = {
    updateMetadata: { urn: 'urn:li:activity:7533017434300162048' },
    actor: actor('Jane Doe', 'jane-doe'),
    // "𝗝𝗮𝗻 𝟮𝟬𝟮𝟱. I joined Acme" — LinkedIn's offset 19 counts the bold letters once each
    commentary: { text: { text: '𝗝𝗮𝗻 𝟮𝟬𝟮𝟱. I joined Acmeco believing #Startups', attributes: [{ start: 19, length: 6, type: 'COMPANY_NAME' }] } },
    socialDetail: social('urn:li:ugcPost:7530722154334769152', 5),
  };
  const ownWithEntity = { ...own, commentary: { text: { text: 'Hi Zopkit', attributes: [{ start: 3, length: 6, type: 'COMPANY_NAME', miniCompany: { name: 'Zopkit' } }] } } };
  const liked = {
    updateMetadata: { urn: 'urn:li:activity:7519764197195497472' },
    header: { text: { text: 'Jane Doe likes this' } },
    actor: actor('Lakshmi K', 'lakshmi-k'),
    commentary: { text: { text: 'Partner with us' } },
    socialDetail: social('urn:li:activity:7519763710911913985', 12),
  };
  const commented = { ...liked, header: { text: { text: 'Jane Doe commented on this' } } };
  const { posts } = parseProfilePosts({ elements: [own, ownWithEntity, liked, commented], metadata: { paginationToken: '' } }, who);
  assert.equal(posts[0].mentions, 'Acmeco');
  assert.equal(posts[0].postType, 'Original');
  assert.equal(posts[0].socialDetailUrn, 'urn:li:fsd_socialDetail:(urn:li:ugcPost:7530722154334769152,urn:li:ugcPost:7530722154334769152,urn:li:highlightedReply:-)');
  assert.equal(posts[1].mentions, 'Zopkit');
  assert.equal(posts[2].postType, 'Liked');
  assert.equal(posts[2].originalAuthor, 'Lakshmi K');
  assert.equal(posts[2].originalPostUrl, 'https://www.linkedin.com/feed/update/urn:li:activity:7519763710911913985/');
  assert.equal(posts[2].authorName, 'Jane Doe');
  assert.equal(posts[3].postType, 'Commented');
  // "Only their own posts" leaves out liked/commented/reposted posts
  assert.deepEqual(applyRowOptions(posts, { skipReposts: true }).map((p) => p.postType), ['Original', 'Original']);
});
