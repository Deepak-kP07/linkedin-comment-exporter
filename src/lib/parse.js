// Turn LinkedIn "voyager" API responses into flat records.
// Pure functions — no chrome APIs — so they can be unit-tested in Node.

const T = {
  COMMENT: 'com.linkedin.voyager.dash.social.Comment',
  SOCIAL_DETAIL: 'com.linkedin.voyager.dash.social.SocialDetail',
  COUNTS: 'com.linkedin.voyager.dash.feed.SocialActivityCounts',
  PROFILE: 'com.linkedin.voyager.dash.identity.profile.Profile',
  IMAGE_ATTR: 'com.linkedin.voyager.dash.common.image.ImageAttribute',
  COMPANY: 'com.linkedin.voyager.organization.Company',
};

const MEMBER_ACTIONS = ['viewMember', 'viewAttributedMember'];

/** Largest rendition URL of a LinkedIn vector image. */
export function bestImageUrl(holder) {
  if (!holder) return '';
  const img = holder.vectorImage || holder.image || holder.picture || holder;
  const artifacts = img?.artifacts;
  if (!img?.rootUrl || !Array.isArray(artifacts) || artifacts.length === 0) return '';
  const best = artifacts.reduce((a, b) => ((b.width || 0) > (a.width || 0) ? b : a));
  return `${img.rootUrl}${best.fileIdentifyingUrlPathSegment || ''}`;
}

/**
 * Parse one page of the voyagerSocialDashComments GraphQL response
 * (Accept: application/vnd.linkedin.normalized+json+2.1).
 * @returns {{total: number, comments: object[]}}
 */
export function parseCommentsResponse(json) {
  const block = json?.data?.data?.socialDashCommentsBySocialDetail;
  if (!block) {
    const err = new Error(
      'LinkedIn returned no comment data. The link may be wrong, or the Comments Query ID in Settings → Advanced may be outdated.'
    );
    err.code = 'NO_COMMENT_DATA';
    throw err;
  }
  const total = block.paging?.total ?? 0;
  const included = Array.isArray(json.included) ? json.included : [];
  const byUrn = new Map(included.map((e) => [e.entityUrn, e]));

  const comments = included
    .filter((e) => e.$type === T.COMMENT)
    .map((c) => parseComment(c, byUrn))
    .filter(Boolean);

  return { total, comments };
}

function parseComment(c, byUrn) {
  const commenter = c.commenter || {};
  const isMember = MEMBER_ACTIONS.includes(commenter.trackingActionType);

  // Reaction / reply counts for this comment
  const social = byUrn.get(c['*socialDetail']);
  const counts = social ? byUrn.get(social['*totalSocialActivityCounts']) : null;
  const numComments = counts?.numComments ?? 0;
  const numLikes = (counts?.reactionTypeCounts || []).reduce((s, r) => s + (r.count || 0), 0);

  // Name: start from the visible title, then prefer the profile entity
  const title = commenter.title?.text || '';
  let firstName = title.split(' ')[0] || '';
  let lastName = title.slice(firstName.length).trim();
  let publicIdentifier = commenter.commenterProfileId || '';
  let pictureUrl = '';
  let openToWork = false;

  const profileUrn = c.actorUnion?.profileUrn || commenter.actor?.['*profileUrn'];
  const profile = profileUrn ? byUrn.get(profileUrn) : null;
  if (profile && profile.$type === T.PROFILE) {
    if (profile.firstName) firstName = profile.firstName;
    if (profile.lastName) lastName = profile.lastName;
    if (profile.publicIdentifier) publicIdentifier = profile.publicIdentifier;
    const pic = profile.profilePicture;
    if (pic) {
      pictureUrl = bestImageUrl(
        pic.displayImageReferenceResolutionResult ||
          pic.displayImageWithFrameReferenceUnion ||
          pic.displayImageReference
      );
      openToWork = /open to work/i.test(pic.a11yText || '');
    }
  }
  if (!pictureUrl) {
    const attr = (commenter.image?.attributes || []).find((a) => a.$type === T.IMAGE_ATTR) ||
      (commenter.image?.attributes || [])[0];
    const np =
      attr?.detailData?.nonEntityProfilePicture ||
      attr?.detailDataUnion?.nonEntityProfilePicture ||
      attr?.detailData?.nonEntityCompanyLogo ||
      attr?.detailDataUnion?.nonEntityCompanyLogo;
    if (np) pictureUrl = bestImageUrl(np);
  }

  // "… • 2nd" → "2nd"
  const supp = (commenter.supplementaryActorInfo?.text || '').split('•');
  const connectionDegree = supp[supp.length - 1].trim();

  return {
    id: c.entityUrn,
    commentUrl: c.permalink || '',
    text: c.commentary?.text || '',
    pinned: !!c.pinned,
    // Replies carry a replyUrn in their permalink (the dash Comment has no parent field)
    isReply: !!(c.parentCommentUrn || /[?&]replyUrn=/.test(c.permalink || '')),
    createdAt: c.createdAt || null,
    numLikes,
    numComments,
    commenterType: isMember ? 'member' : 'company',
    profileId: commenter.commenterProfileId || '',
    publicIdentifier,
    profileUrl: (commenter.navigationUrl || '').split('?')[0],
    firstName,
    lastName,
    subtitle: commenter.subtitle || '',
    isAuthor: !!commenter.author,
    pictureUrl,
    openToWork,
    connectionDegree,
  };
}

/** Normalized "updatesV2" response → dash socialDetail URN (or null). */
export function parseSocialDetailUrn(json) {
  const first = json?.data?.['*elements']?.[0];
  if (!first) return null;
  const included = json.included || [];
  const update = included.find((e) => e.entityUrn === first);
  const social = update && included.find((e) => e.entityUrn === update['*socialDetail']);
  return social?.dashEntityUrn || null;
}

/** Find a socialDetail URN inside a post's HTML page. */
export function findSocialDetailUrnInHtml(html, postId) {
  const re =
    /urn:li:fsd_socialDetail:\(urn:li:(?:activity|ugcPost|share):\d+,urn:li:(?:activity|ugcPost|share):\d+,urn:li:highlightedReply:-\)/g;
  const found = [...new Set(String(html).match(re) || [])];
  if (found.length === 0) return null;
  return (postId && found.find((u) => u.includes(postId))) || found[0];
}

export function formatDateParts(d) {
  if (!d) return '';
  const parts = [];
  if (d.year) parts.push(d.year);
  if (d.month) parts.push(String(d.month).padStart(2, '0'));
  if (d.day) parts.push(String(d.day).padStart(2, '0'));
  return parts.join('-');
}

const els = (x) => (Array.isArray(x?.elements) ? x.elements : []);
const isEmptyDate = (d) => !d || !(d.year || d.month || d.day);

/** Every position across all position groups, newest first (LinkedIn's order). */
function parsePositions(p) {
  const out = [];
  for (const group of els(p.profilePositionGroups)) {
    for (const pos of els(group.profilePositionInPositionGroup)) {
      const company = pos.company || group.company || {};
      out.push({
        title: pos.title || '',
        companyName: pos.companyName || group.companyName || company.name || '',
        companyUniversalName: company.universalName || '',
        employmentType: pos.employmentType?.name || '',
        location: pos.locationName || '',
        startDate: formatDateParts(pos.dateRange?.start),
        endDate: formatDateParts(pos.dateRange?.end),
        current: !isEmptyDate(pos.dateRange?.start) && isEmptyDate(pos.dateRange?.end),
        _raw: pos,
      });
    }
  }
  return out;
}

/** Years from the earliest position start to the latest end (or today). */
export function yearsOfExperience(positions, now = new Date()) {
  const toMonths = (s) => {
    const [y, m] = String(s).split('-').map(Number);
    return y ? y * 12 + ((m || 1) - 1) : null;
  };
  const starts = positions.map((x) => toMonths(x.startDate)).filter((n) => n != null);
  if (!starts.length) return '';
  const nowM = now.getFullYear() * 12 + now.getMonth();
  const ends = positions.map((x) => (x.current ? nowM : toMonths(x.endDate) ?? toMonths(x.startDate)));
  const months = Math.max(...ends.filter((n) => n != null)) - Math.min(...starts);
  return months > 0 ? Math.round((months / 12) * 10) / 10 : 0;
}

/** Full profile (Accept: application/json, FullProfileWithEntities decoration). */
export function parseProfile(json) {
  const p = json?.elements?.[0];
  if (!p) return null;
  const positions = parsePositions(p);
  // Current job: first position with no end date, else the most recent one
  const currentPos = positions.find((x) => x.current) || positions[0];
  const pos = currentPos?._raw;
  const company = pos?.company;
  const industryUrn = company?.industryUrns?.[0];
  const educations = els(p.profileEducations).map((e) => ({
    schoolName: e.schoolName || e.school?.name || '',
    degreeName: e.degreeName || '',
    fieldOfStudy: e.fieldOfStudy || '',
    startDate: formatDateParts(e.dateRange?.start),
    endDate: formatDateParts(e.dateRange?.end),
  }));
  const edu = educations[0];

  return {
    publicIdentifier: p.publicIdentifier || '',
    profileUrn: p.entityUrn || '',
    firstName: p.firstName || '',
    lastName: p.lastName || '',
    headline: p.headline || '',
    summary: p.summary || '',
    industryName: p.industry?.name || '',
    geoLocationName: p.geoLocation?.geo?.defaultLocalizedNameWithoutCountryName || '',
    geoCountryName: p.geoLocation?.geo?.country?.defaultLocalizedName || '',
    country: p.primaryLocale?.country || '',
    language: p.primaryLocale?.language || '',
    birthDate: formatDateParts(p.birthDateOn),
    creator: !!p.creator,
    influencer: !!p.influencer,
    premium: !!p.premium,
    skills: (p.profileSkills?.elements || []).map((s) => s.name).join('\n'),
    certifications: (p.profileCertifications?.elements || []).map((s) => s.name).join('\n'),
    projects: (p.profileProjects?.elements || [])
      .map((s) => [s.title, s.description].filter(Boolean).join('\n'))
      .join('\n\n'),
    languages: els(p.profileLanguages)
      .map((l) => [l.name, l.proficiency && `(${String(l.proficiency).replace(/_/g, ' ').toLowerCase()})`].filter(Boolean).join(' '))
      .join('\n'),
    honors: els(p.profileHonors)
      .map((h) => [h.title, h.issuer && `— ${h.issuer}`].filter(Boolean).join(' '))
      .join('\n'),
    volunteer: els(p.profileVolunteerExperiences)
      .map((v) => [v.role, v.companyName && `@ ${v.companyName}`].filter(Boolean).join(' '))
      .join('\n'),
    publications: els(p.profilePublications).map((x) => x.name).filter(Boolean).join('\n'),
    positions: positions.map(({ _raw, ...rest }) => rest),
    educations,
    yearsOfExperience: yearsOfExperience(positions),
    company: {
      jobTitle: currentPos?.title || '',
      employmentType: currentPos?.employmentType || '',
      companyName: currentPos?.companyName || '',
      companyId: (pos?.companyUrn || '').split(':').pop() || '',
      companyUniversalName: company?.universalName || '',
      companyUrl: company?.url || '',
      companyIndustry: (industryUrn && company?.industry?.[industryUrn]?.name) || '',
      companyLocation: pos?.locationName || '',
      startDate: formatDateParts(pos?.dateRange?.start),
      endDate: formatDateParts(pos?.dateRange?.end),
      employeeCountStart: company?.employeeCountRange?.start ?? '',
      employeeCountEnd: company?.employeeCountRange?.end ?? '',
    },
    school: {
      schoolName: edu?.schoolName || '',
      degreeName: edu?.degreeName || '',
      fieldOfStudy: edu?.fieldOfStudy || '',
      startDate: edu?.startDate || '',
      endDate: edu?.endDate || '',
    },
  };
}

/**
 * profileContactInfo response → contact details.
 * LinkedIn only returns what the person shares with you: usually just for 1st-degree
 * connections, and only the fields they've filled in.
 */
export function parseContactInfo(json) {
  const c = json?.data && !json.emailAddress ? json.data : json;
  if (!c || typeof c !== 'object') return null;
  const websiteLabel = (w) => {
    const t = w.type || {};
    const inner = Object.values(t)[0] || {};
    return inner.category || inner.label || '';
  };
  return {
    email: c.emailAddress || '',
    phones: (c.phoneNumbers || [])
      .map((ph) => [ph.number, ph.type && `(${String(ph.type).toLowerCase()})`].filter(Boolean).join(' '))
      .filter(Boolean)
      .join('\n'),
    websites: (c.websites || [])
      .map((w) => [w.url, websiteLabel(w) && `(${websiteLabel(w).toLowerCase()})`].filter(Boolean).join(' '))
      .filter((s) => s && !s.startsWith('('))
      .join('\n'),
    twitter: (c.twitterHandles || []).map((t) => t.name).filter(Boolean).map((n) => `@${n}`).join('\n'),
    address: c.address || '',
    birthDate: formatDateParts(c.birthDateOn),
    connectedAt: c.connectedAt ? new Date(c.connectedAt).toISOString().slice(0, 10) : '',
  };
}

/** Normalized organization/companies response → company info incl. website. */
export function parseCompany(json) {
  const c = (json?.included || []).find((e) => e.$type === T.COMPANY);
  if (!c) return null;
  const website =
    c.companyPageUrl ||
    (c.callToAction?.callToActionType === 'VIEW_WEBSITE' ? c.callToAction.url : '') ||
    '';
  return {
    name: c.name || '',
    universalName: c.universalName || '',
    url: c.url || '',
    website,
    staffCount: c.staffCount ?? '',
    description: c.description || '',
  };
}

/** "https://www.acme.com/about" → "acme.com" */
export function domainFromUrl(u) {
  if (!u) return '';
  try {
    const host = new URL(u.startsWith('http') ? u : `https://${u}`).hostname;
    return host.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ---------- profile posts (identity/profileUpdatesV2) ----------

/**
 * Turn a normalized response (`data` + `included`, entities linked by "*key" URNs)
 * into a plain nested object, so one parser handles both response shapes.
 * Plain (non-normalized) responses are returned unchanged.
 */
export function denormalize(json) {
  const included = Array.isArray(json?.included) ? json.included : null;
  if (!included) return json;
  const byUrn = new Map(included.map((e) => [e.entityUrn, e]));
  const resolve = (v, depth) => {
    if (v == null || typeof v !== 'object' || depth > 14) return v;
    if (Array.isArray(v)) return v.map((x) => resolve(x, depth + 1));
    const out = {};
    for (const [k, val] of Object.entries(v)) {
      if (k.startsWith('*')) {
        const key = k.slice(1);
        out[key] = Array.isArray(val)
          ? val.map((u) => resolve(byUrn.get(u), depth + 1)).filter(Boolean)
          : resolve(byUrn.get(val), depth + 1);
      } else {
        out[k] = resolve(val, depth + 1);
      }
    }
    return out;
  };
  return resolve(json.data || {}, 0);
}

/** LinkedIn post ids carry their creation time: the top 41 bits are epoch milliseconds. */
export function postedAtFromId(id) {
  try {
    if (!/^\d{15,}$/.test(String(id))) return null;
    const ms = Number(BigInt(id) >> 22n);
    return ms > 1.1e12 && ms < 4.1e12 ? ms : null; // sanity: 2004 … 2100
  } catch {
    return null;
  }
}

// LinkedIn's internal reaction names → the names people see
export const REACTION_TYPES = {
  LIKE: 'Likes',
  PRAISE: 'Celebrates',
  APPRECIATION: 'Supports',
  EMPATHY: 'Loves',
  INTEREST: 'Insightfuls',
  ENTERTAINMENT: 'Funnies',
};

const MEDIA_TYPES = {
  ImageComponent: 'Image',
  LinkedInVideoComponent: 'Video',
  ExternalVideoComponent: 'Video',
  DocumentComponent: 'Document',
  ArticleComponent: 'Article / link',
  PollComponent: 'Poll',
  EventComponent: 'Event',
  CelebrationComponent: 'Celebration',
  EntityComponent: 'Link',
  JobComponent: 'Job',
  CarouselComponent: 'Carousel',
};

const POST_URN_RE = /urn:li:(activity|ugcPost|share):(\d+)/;
const text = (t) => (typeof t === 'string' ? t : t?.text || '');
const cleanLink = (u) => (u ? String(u).split('?')[0] : '');
const publicIdFromLink = (u) => (String(u || '').match(/linkedin\.com\/in\/([^/?#]+)/) || [])[1] || '';

/** The single "com.linkedin.voyager.feed.render.XComponent" entry of a content union. */
function contentEntry(content) {
  if (!content || typeof content !== 'object') return null;
  const key = Object.keys(content).find((k) => /Component$/.test(k));
  if (!key) return null;
  return { name: key.split('.').pop(), value: content[key] || {} };
}

function parseMedia(content) {
  const entry = contentEntry(content);
  if (!entry) return { mediaType: '', mediaUrl: '', linkUrl: '', linkTitle: '' };
  const v = entry.value;
  const mediaType =
    MEDIA_TYPES[entry.name] || entry.name.replace(/Component$/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  let mediaUrl = '';
  if (entry.name === 'ImageComponent') {
    mediaUrl = (v.images || [])
      .map((img) => {
        const attr = (img.attributes || [])[0] || {};
        return bestImageUrl(attr.vectorImage || attr.detailData?.vectorImage || attr.detailDataUnion?.vectorImage);
      })
      .filter(Boolean)
      .join('\n');
  } else if (entry.name === 'LinkedInVideoComponent') {
    mediaUrl = bestImageUrl(v.videoPlayMetadata?.thumbnail);
  } else if (entry.name === 'DocumentComponent') {
    mediaUrl = v.document?.transcribedDocumentUrl || v.document?.manifestUrl || '';
  }
  const linkUrl = cleanLink(v.navigationContext?.actionTarget || v.url || '');
  const linkTitle = text(v.title) || text(v.document?.title) || text(v.question) || text(v.headline);
  return { mediaType, mediaUrl, linkUrl, linkTitle };
}

/** "@Jane Doe, @Acme" from the commentary's mention attributes. */
function mentionsOf(commentary) {
  const full = text(commentary?.text);
  const attrs = [...(commentary?.text?.attributes || []), ...(commentary?.text?.attributesV2 || [])];
  const names = [];
  for (const a of attrs) {
    const kind = a.type || Object.keys(a.detailData || a.detailDataUnion || {})[0] || '';
    if (!/PROFILE_MENTION|COMPANY_NAME|profileMention|companyName|SCHOOL_NAME/i.test(kind)) continue;
    // Prefer the entity's own name; otherwise cut it from the text. LinkedIn's offsets count
    // characters (code points), so styled 𝗯𝗼𝗹𝗱 letters must not be counted twice.
    const p = a.miniProfile;
    let name = a.miniCompany?.name || (p ? [p.firstName, p.lastName].filter(Boolean).join(' ') : '');
    if (!name && typeof a.start === 'number' && a.length) {
      name = Array.from(full).slice(a.start, a.start + a.length).join('');
    }
    name = name.trim();
    if (name) names.push(name);
  }
  return [...new Set(names)].join(', ');
}

/**
 * Parse a page of identity/profileUpdatesV2 (either response shape).
 * @param {object} owner the profile being exported: {publicIdentifier, name, headline, url}
 * @returns {{posts: object[], paginationToken: string, count: number}}
 *   `count` = updates in the response (posts may be fewer if some couldn't be parsed)
 */
export function parseProfilePosts(json, owner = {}) {
  const root = denormalize(json) || {};
  const elements = Array.isArray(root.elements) ? root.elements : [];
  if (!Array.isArray(root.elements) && !root.metadata && !root.paging) {
    const err = new Error('LinkedIn returned no post data for this profile.');
    err.code = 'NO_POST_DATA';
    throw err;
  }
  return {
    posts: elements.map((u) => parsePostUpdate(u, owner)).filter(Boolean),
    paginationToken: root.metadata?.paginationToken || '',
    count: elements.length,
  };
}

export function parsePostUpdate(u, owner = {}) {
  if (!u || typeof u !== 'object') return null;
  const urnSource = u.updateMetadata?.urn || u.updateMetadata?.backendUrn || u.entityUrn || u.urn || '';
  const m = String(urnSource).match(POST_URN_RE);
  if (!m) return null;
  const [urn, kind, postId] = m;

  const actor = u.actor || {};
  const actorLink = cleanLink(actor.navigationContext?.actionTarget || '');
  const actorPublicId = publicIdFromLink(actorLink);
  const reshared = u.resharedUpdate || null;
  const ownText = text(u.commentary?.text);
  const header = text(u.header?.text);

  // Plain repost: LinkedIn shows the original post with a "… reposted this" header, so the
  // actor is the original author. Quote repost: the person's own post wrapping resharedUpdate.
  const ownerId = owner.publicIdentifier ? owner.publicIdentifier.toLowerCase() : '';
  const actorIsSomeoneElse = !!(ownerId && actorPublicId && decodeSafe(actorPublicId).toLowerCase() !== decodeSafe(ownerId));
  let postType = 'Original';
  let originalAuthor = '';
  let originalAuthorUrl = '';
  let originalPostUrl = '';
  if (reshared) {
    postType = 'Quote repost';
    originalAuthor = text(reshared.actor?.name);
    originalAuthorUrl = cleanLink(reshared.actor?.navigationContext?.actionTarget || '');
    const rm = String(reshared.updateMetadata?.urn || reshared.entityUrn || '').match(POST_URN_RE);
    if (rm) originalPostUrl = `https://www.linkedin.com/feed/update/${rm[0]}/`;
  } else if (actorIsSomeoneElse || /repost|reshare|likes|celebrates|supports|loves|finds this|reacted|comment/i.test(header)) {
    // Someone else's post that shows up in their activity: "… reposted this", "… likes this",
    // "… commented on this". The engagement numbers belong to that original post.
    postType = /comment/i.test(header)
      ? 'Commented'
      : /likes|celebrates|supports|loves|finds this|reacted/i.test(header)
        ? 'Liked'
        : 'Repost';
    originalAuthor = text(actor.name);
    originalAuthorUrl = actorLink;
    const thread = String(u.socialDetail?.urn || u.socialDetail?.threadId || '').match(/(activity|ugcPost|share):(\d+)/);
    originalPostUrl = `https://www.linkedin.com/feed/update/${thread ? `urn:li:${thread[1]}:${thread[2]}` : urn}/`;
  }

  const body = ownText || (reshared ? text(reshared.commentary?.text) : '');
  const media = parseMedia(u.content || reshared?.content);

  const social = u.socialDetail || {};
  const counts = social.totalSocialActivityCounts || {};
  const reactionCounts = {};
  for (const r of counts.reactionTypeCounts || []) {
    if (r?.reactionType) reactionCounts[r.reactionType] = (reactionCounts[r.reactionType] || 0) + (r.count || 0);
  }
  const reactionSum = Object.values(reactionCounts).reduce((a, b) => a + b, 0);
  const reactions = reactionSum || counts.numLikes || 0;
  const comments = counts.numComments || 0;
  const reposts = counts.numShares || 0;

  const socialDetailUrn =
    social.dashEntityUrn ||
    `urn:li:fsd_socialDetail:(urn:li:${kind === 'ugcPost' ? 'ugcPost' : 'activity'}:${postId},urn:li:${kind === 'ugcPost' ? 'ugcPost' : 'activity'}:${postId},urn:li:highlightedReply:-)`;

  return {
    recordType: 'post',
    id: urn,
    postId,
    kind,
    postUrl: `https://www.linkedin.com/feed/update/${urn}/`,
    shareUrl: cleanLink(u.socialContent?.shareUrl || ''),
    postedAt: postedAtFromId(postId),
    text: body,
    hashtags: [...new Set(body.match(/#[\p{L}\p{N}_]+/gu) || [])].join(' '),
    mentions: mentionsOf(u.commentary || (reshared && !ownText ? reshared.commentary : null)),
    postType,
    originalAuthor,
    originalAuthorUrl,
    originalPostUrl,
    ...media,
    reactions,
    reactionCounts,
    comments,
    reposts,
    videoViews: counts.numViews ?? '',
    impressions: counts.numImpressions ?? findImpressions(u),
    authorName: owner.name || (postType === 'Original' ? text(actor.name) : ''),
    authorHeadline: owner.headline || (postType === 'Original' ? text(actor.description) : ''),
    authorUrl: owner.url || (postType === 'Original' ? actorLink : ''),
    socialDetailUrn,
  };
}

/**
 * Impressions are only sent for your own posts, and not in a documented place. Look for
 * a numeric field named like "impressions", or rendered text such as "1,234 impressions".
 * Returns '' when there's nothing (always the case for other people's posts).
 */
export function findImpressions(update) {
  let found = '';
  const walk = (v, depth) => {
    if (found !== '' || v == null || depth > 12) return;
    if (typeof v === 'string') {
      const m = v.match(/^\s*([\d][\d,.]*)\s*([KkMm])?\s+impressions?\s*$/);
      if (m) {
        const n = parseFloat(m[1].replace(/,/g, ''));
        const mult = { k: 1e3, m: 1e6 }[(m[2] || '').toLowerCase()] || 1;
        found = Math.round(n * mult);
      }
      return;
    }
    if (typeof v !== 'object') return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [k, val] of Object.entries(v)) {
      if (/impression/i.test(k) && typeof val === 'number') {
        found = val;
        return;
      }
      walk(val, depth + 1);
    }
  };
  walk(update, 0);
  return found;
}

function decodeSafe(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
