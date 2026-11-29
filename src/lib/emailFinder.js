// Work-email lookup through Hunter.io using the user's own API key.
// Docs: https://hunter.io/api-documentation/v2#email-finder

const HUNTER = 'https://api.hunter.io/v2';

const VERIFY_STATUS = {
  valid: 'deliverable',
  invalid: 'undeliverable',
  accept_all: 'risky',
  webmail: 'risky',
  disposable: 'undeliverable',
  unknown: 'unknown',
};

export class EmailFinderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
  /** Stop the job (bad key, out of credits, rate limited) instead of skipping one row. */
  get isFatal() {
    return [401, 402, 403, 429].includes(this.status);
  }
}

async function hunterGet(path, params) {
  const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  const res = await fetch(`${HUNTER}${path}?${qs}`);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON error */
  }
  if (res.ok) return body;
  const detail = body?.errors?.[0]?.details || res.statusText;
  const known = {
    401: 'Invalid Hunter API key.',
    402: 'Hunter account is out of credits.',
    403: 'Hunter refused the request.',
    429: 'Hunter rate limit reached.',
  };
  throw new EmailFinderError(known[res.status] || `Hunter error: ${detail}`, res.status);
}

/** Validate a key. Resolves to a short account description. */
export async function testHunterKey(apiKey) {
  const { data } = await hunterGet('/account', { api_key: apiKey });
  const left = data?.requests?.searches
    ? data.requests.searches.available - data.requests.searches.used
    : null;
  return `${data?.email || 'Account OK'}${left != null ? ` · ${left} searches left` : ''}`;
}

/**
 * @param {{firstName, lastName, domain, company, linkedinHandle}} person
 * @returns {Promise<{email: string, score: number|null, verifyStatus: string, domain: string}>}
 */
export async function findEmail(apiKey, person) {
  const { data } = await hunterGet('/email-finder', {
    api_key: apiKey,
    first_name: person.firstName,
    last_name: person.lastName,
    domain: person.domain,
    company: person.domain ? '' : person.company,
    linkedin_handle: person.linkedinHandle,
  });
  return {
    email: data?.email || '',
    score: data?.score ?? null,
    verifyStatus: VERIFY_STATUS[data?.verification?.status] || 'unknown',
    domain: data?.domain || person.domain || '',
  };
}
