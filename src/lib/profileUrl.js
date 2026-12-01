// Parse whatever the user pasted for "Posts" mode (a profile link) into a
// normalized profile reference. Pure functions — no chrome APIs.

const PROFILE_ID_RE = /^ACoA[A-Za-z0-9_-]{10,}$/; // LinkedIn's internal member id
const PROFILE_URN_RE = /urn:li:(?:fsd_profile|fs_miniProfile|fs_profile):(ACoA[A-Za-z0-9_-]+)/;

/**
 * @returns {{ok: true, publicIdentifier: string, profileId: string, url: string}
 *          | {ok: false, error: string}}
 * `profileId` is set when the link already carries the internal id (ACoA…); otherwise
 * it's looked up from `publicIdentifier` when the export starts.
 */
export function parseProfileInput(raw) {
  const input = String(raw || '').trim();
  if (!input) return { ok: false, error: 'Please enter a profile link.' };

  const urn = input.match(PROFILE_URN_RE);
  if (urn && !input.includes('linkedin.com')) return fromId(urn[1]);

  let url;
  try {
    url = new URL(input.startsWith('http') ? input : `https://${input}`);
  } catch {
    return { ok: false, error: 'That does not look like a valid link.' };
  }
  if (!/(^|\.)linkedin\.com$/.test(url.hostname)) {
    return { ok: false, error: 'Please use a linkedin.com profile link.' };
  }

  const parts = url.pathname.split('/').filter(Boolean).map(safeDecode);
  if (parts[0] === 'company' || parts[0] === 'school' || parts[0] === 'showcase') {
    return { ok: false, error: 'Company pages are not supported yet. Use a person\'s profile link (linkedin.com/in/...).' };
  }
  if (parts[0] === 'posts' || parts[0] === 'feed') {
    return { ok: false, error: 'This is a post link. Switch to Comments, or paste the author\'s profile link (linkedin.com/in/...).' };
  }
  if (parts[0] !== 'in' || !parts[1]) {
    return { ok: false, error: 'Use a profile link like linkedin.com/in/someone' };
  }

  const id = parts[1];
  if (PROFILE_ID_RE.test(id)) return fromId(id);
  return {
    ok: true,
    publicIdentifier: id,
    profileId: '',
    url: `https://www.linkedin.com/in/${encodeURIComponent(id)}/`,
  };
}

function fromId(id) {
  return { ok: true, publicIdentifier: '', profileId: id, url: `https://www.linkedin.com/in/${id}/` };
}

/** True for linkedin.com/in/<someone> pages (used to pre-fill the popup). */
export function isProfilePage(url) {
  return /^https:\/\/([a-z]+\.)?linkedin\.com\/in\/[^/?#]+/.test(String(url || ''));
}

/** Stable short label for file names / history. */
export function profileKey(profile) {
  return (profile?.publicIdentifier || profile?.profileId || 'profile').slice(0, 60);
}

function safeDecode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
