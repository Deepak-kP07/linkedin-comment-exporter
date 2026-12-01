// LinkedIn "voyager" API client. Runs in extension pages (popup/dashboard),
// which share the user's logged-in linkedin.com cookies via host_permissions.

import { LINKEDIN_ORIGIN, PAGE_SIZE, POSTS_PAGE_SIZE } from './constants.js';
import {
  parseCommentsResponse,
  parseSocialDetailUrn,
  findSocialDetailUrnInHtml,
  parseProfile,
  parseCompany,
  parseContactInfo,
  parseProfilePosts,
} from './parse.js';
import { fallbackSocialDetailUrn } from './postUrl.js';

export class LinkedInError extends Error {
  constructor(message, status) {
    super(message);
    this.name = 'LinkedInError';
    this.status = status;
  }
  /** Errors that mean "stop and let the user retry later" rather than "skip this row". */
  get isFatal() {
    return [401, 403, 429, 999].includes(this.status) || this.status === 'LOGIN';
  }
}

/** CSRF token = JSESSIONID cookie value without quotes. Null when logged out. */
export async function getCsrfToken() {
  const cookie = await chrome.cookies.get({ url: LINKEDIN_ORIGIN, name: 'JSESSIONID' });
  return cookie ? cookie.value.replace(/"/g, '') : null;
}

export async function isLoggedIn() {
  const [jsession, liAt] = await Promise.all([
    chrome.cookies.get({ url: LINKEDIN_ORIGIN, name: 'JSESSIONID' }),
    chrome.cookies.get({ url: LINKEDIN_ORIGIN, name: 'li_at' }),
  ]);
  return !!(jsession && liAt);
}

const ACCEPT = {
  normalized: 'application/vnd.linkedin.normalized+json+2.1',
  json: 'application/json',
};

/**
 * GET a voyager endpoint.
 * @param {string} path e.g. "/voyager/api/graphql"
 * @param {string} query pre-encoded query string (voyager's restli syntax must not be re-encoded)
 */
async function voyagerGet(path, query, accept = 'normalized') {
  const csrf = await getCsrfToken();
  if (!csrf) throw new LinkedInError('You are not logged in to LinkedIn. Log in and try again.', 'LOGIN');

  const res = await fetch(`${LINKEDIN_ORIGIN}${path}${query ? `?${query}` : ''}`, {
    method: 'GET',
    credentials: 'include',
    headers: {
      'csrf-token': csrf,
      'x-restli-protocol-version': '2.0.0',
      accept: ACCEPT[accept],
    },
  });

  if (res.ok) return res.json();
  const messages = {
    400: 'LinkedIn rejected the request (400).',
    401: 'LinkedIn session expired. Log in to LinkedIn again.',
    403: 'LinkedIn refused access (403). Try again later.',
    404: 'Not found on LinkedIn (404).',
    429: 'LinkedIn rate limit hit (429). Wait a while, then resume with longer delays.',
    999: 'LinkedIn temporarily blocked requests (999). Wait a while before resuming.',
  };
  throw new LinkedInError(messages[res.status] || `LinkedIn error (${res.status}).`, res.status);
}

const enc = (s) => encodeURIComponent(s).replace(/\(/g, '%28').replace(/\)/g, '%29');

/**
 * Find the dash socialDetail URN for a parsed post.
 * Tries, in order: feed updatesV2 API → post HTML page → constructed URN.
 */
export async function resolveSocialDetailUrn(post) {
  // 1. updatesV2 API
  try {
    let q = `commentsCount=10&likesCount=10&moduleKey=${enc('feed-item:desktop')}`;
    if (post.slug) q += `&q=postSlug&slug=${enc(post.slug)}`;
    else q += `&q=backendUrnOrNss&urnOrNss=${enc(`urn:li:${post.kind}:${post.id}`)}`;
    const urn = parseSocialDetailUrn(await voyagerGet('/voyager/api/feed/updatesV2', q));
    if (urn) return urn;
  } catch (e) {
    if (e instanceof LinkedInError && e.status === 'LOGIN') throw e;
  }

  // 2. Scrape it out of the post's HTML
  try {
    const pageUrl =
      post.url || `${LINKEDIN_ORIGIN}/feed/update/urn:li:${post.kind}:${post.id}/`;
    const res = await fetch(pageUrl, { credentials: 'include' });
    if (res.ok) {
      const urn = findSocialDetailUrnInHtml(await res.text(), post.id);
      if (urn) return urn;
    }
  } catch {
    /* fall through */
  }

  // 3. Construct it
  if (post.id) return fallbackSocialDetailUrn(post);
  throw new Error('Could not find this post. Please check the link.');
}

/** One page of comments. */
export async function fetchCommentsPage({ socialDetailUrn, sortOrder, start, queryId }) {
  const variables =
    `(count:${PAGE_SIZE},numReplies:1,socialDetailUrn:${enc(socialDetailUrn)},` +
    `sortOrder:${sortOrder},start:${start})`;
  const json = await voyagerGet(
    '/voyager/api/graphql',
    `variables=${variables}&queryId=${queryId}`
  );
  return parseCommentsResponse(json);
}

export async function fetchProfile(publicIdentifier, decoration) {
  const q =
    `q=memberIdentity&memberIdentity=${encodeURIComponent(publicIdentifier)}` +
    `&decorationId=${decoration}`;
  const profile = parseProfile(await voyagerGet('/voyager/api/identity/dash/profiles', q, 'json'));
  if (!profile) throw new LinkedInError('Profile not available.', 404);
  return profile;
}

export async function fetchCompany(universalName) {
  const q = `q=universalName&universalName=${encodeURIComponent(universalName)}`;
  return parseCompany(await voyagerGet('/voyager/api/organization/companies', q));
}

/** Email / phone / websites the person shares with you (mostly 1st-degree connections). */
export async function fetchContactInfo(publicIdentifier) {
  const path = `/voyager/api/identity/profiles/${encodeURIComponent(publicIdentifier)}/profileContactInfo`;
  const info = parseContactInfo(await voyagerGet(path, '', 'json'));
  if (!info) throw new LinkedInError('Contact info not available.', 404);
  return info;
}

/**
 * Look up the profile behind a "Posts" export: its internal URN plus name/headline.
 * @param {{publicIdentifier: string, profileId: string, url: string}} ref from parseProfileInput
 */
export async function resolveProfile(ref, decoration) {
  try {
    const p = await fetchProfile(ref.publicIdentifier || ref.profileId, decoration);
    const urn = p.profileUrn || (ref.profileId ? `urn:li:fsd_profile:${ref.profileId}` : '');
    if (!urn) throw new LinkedInError('Could not find this profile.', 404);
    return {
      profileUrn: urn,
      publicIdentifier: p.publicIdentifier || ref.publicIdentifier,
      name: `${p.firstName} ${p.lastName}`.trim(),
      headline: p.headline,
      url: p.publicIdentifier ? `${LINKEDIN_ORIGIN}/in/${encodeURIComponent(p.publicIdentifier)}/` : ref.url,
    };
  } catch (e) {
    // An ACoA… link already carries the id, so a failed lookup isn't fatal for it
    if (ref.profileId && !(e instanceof LinkedInError && e.isFatal)) {
      return { profileUrn: `urn:li:fsd_profile:${ref.profileId}`, publicIdentifier: '', name: '', headline: '', url: ref.url };
    }
    if (e instanceof LinkedInError && e.status === 404) {
      throw new LinkedInError('Could not find this profile. Check the link.', 404);
    }
    throw e;
  }
}

/** One page of a member's posts and reposts, newest first (the profile's Activity → Posts list). */
export async function fetchProfilePostsPage({ profileUrn, start, paginationToken, owner }) {
  let q =
    `q=memberShareFeed&moduleKey=${enc('member-shares:phone')}&count=${POSTS_PAGE_SIZE}&start=${start}` +
    `&profileUrn=${enc(profileUrn)}&includeLongTermHistory=true`;
  if (paginationToken) q += `&paginationToken=${enc(paginationToken)}`;
  const raw = await voyagerGet('/voyager/api/identity/profileUpdatesV2', q, 'json');
  return { ...parseProfilePosts(raw, owner), raw };
}
