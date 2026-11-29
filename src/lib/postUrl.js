// Parse whatever the user pasted (post URL, feed URL, URN or bare id)
// into a normalized post reference. Pure functions — no chrome APIs.

const URN_RE = /urn:li:(activity|ugcPost|share):(\d+)/;
const SLUG_RE = /-(activity|ugcPost|share)-(\d+)/;

/**
 * @returns {{ok: true, kind: string, id: string|null, slug: string|null, url: string|null}
 *          | {ok: false, error: string}}
 */
export function parsePostInput(raw) {
  const input = String(raw || '').trim();
  if (!input) return { ok: false, error: 'Please enter a post link.' };

  // Bare numeric activity id
  if (/^\d{10,}$/.test(input)) {
    return { ok: true, kind: 'activity', id: input, slug: null, url: null };
  }

  // Raw URN
  const urnMatch = input.match(URN_RE);
  if (urnMatch && !input.includes('linkedin.com')) {
    return { ok: true, kind: urnMatch[1], id: urnMatch[2], slug: null, url: null };
  }

  let url;
  try {
    url = new URL(input.startsWith('http') ? input : `https://${input}`);
  } catch {
    return { ok: false, error: 'That does not look like a valid link.' };
  }
  if (!/(^|\.)linkedin\.com$/.test(url.hostname)) {
    return { ok: false, error: 'Please use a linkedin.com post link.' };
  }

  const path = safeDecode(url.pathname);
  const cleanUrl = `https://www.linkedin.com${url.pathname}`;

  // https://www.linkedin.com/posts/<author>_<words>-activity-1234567890-abcd/
  if (path.startsWith('/posts/')) {
    const slug = path.split('/')[2] || '';
    if (!slug) return { ok: false, error: 'Could not read the post id from this link.' };
    const m = slug.match(SLUG_RE);
    return {
      ok: true,
      kind: m ? m[1] : 'activity',
      id: m ? m[2] : null,
      slug,
      url: cleanUrl,
    };
  }

  // https://www.linkedin.com/feed/update/urn:li:activity:1234567890/
  if (path.startsWith('/feed/update/')) {
    const m = path.match(URN_RE);
    if (!m) return { ok: false, error: 'Could not read the post id from this link.' };
    return { ok: true, kind: m[1], id: m[2], slug: null, url: cleanUrl };
  }

  // Anything else on linkedin.com that still carries a post urn/id
  const m = path.match(URN_RE) || path.match(SLUG_RE);
  if (m) return { ok: true, kind: m[1], id: m[2], slug: null, url: cleanUrl };

  return {
    ok: false,
    error:
      'Use a post link like linkedin.com/posts/... or linkedin.com/feed/update/urn:li:activity:...',
  };
}

export function isValidPostInput(raw) {
  return parsePostInput(raw).ok;
}

/** Best-guess socialDetail URN when LinkedIn lookups fail. */
export function fallbackSocialDetailUrn(post) {
  const kind = post.kind === 'ugcPost' ? 'ugcPost' : 'activity';
  const urn = `urn:li:${kind}:${post.id}`;
  return `urn:li:fsd_socialDetail:(${urn},${urn},urn:li:highlightedReply:-)`;
}

/** Stable short label for file names / history. */
export function postKey(post) {
  return post.id || (post.slug || 'post').slice(-40);
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
