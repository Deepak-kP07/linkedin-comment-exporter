// Map records → spreadsheet rows, and write CSV / JSON / XLSX files.
// toTable() and toCsv() are pure; download helpers need a DOM (and XLSX global for Excel).

// Columns are grouped for the dashboard's column picker. `requires` says which
// export option produces the group (null = always available).
const COMMENTER_FIELDS = [
  'Full Name',
  'First Name',
  'Last Name',
  'Subtitle',
  'Profile Link',
  'Degree',
  'Public Identifier',
  'Profile ID',
  'Sales Nav Link',
  'Commenter Type',
  'Picture URL',
  'Open To Work',
];

const COMMENT_FIELDS = [
  'Comment Url',
  'Comment Text',
  'Comment Count',
  'Like Count',
  'Reply Count',
  'Is Reply',
  'Is Author',
  'Is Pinned',
  'Comment Time',
];

const BASE_FIELDS = [...COMMENTER_FIELDS, ...COMMENT_FIELDS];

const JOB_FIELDS = [
  'Headline',
  'Company Name',
  'Job Title',
  'Employment Type',
  'Company Industry',
  'Company Location',
  'Job Date Range',
  'Company Employee Count',
  'Company ID',
  'Company Universal Name',
  'Company URL',
];

const EXPERIENCE_FIELDS = [
  'Years Of Experience',
  'Experience',
  'Previous Companies',
  'School Name',
  'Degree Name',
  'Field Of Study',
  'Education Date',
  'All Education',
];

const BACKGROUND_FIELDS = [
  'Industry Name',
  'Summary',
  'Skills',
  'Certifications',
  'Projects',
  'Languages',
  'Honors & Awards',
  'Volunteer Experience',
  'Publications',
];

const PERSONAL_FIELDS = [
  'GEO Location Name',
  'GEO Country Name',
  'Prefer Country Code',
  'Prefer Language Code',
  'Birth Date',
  'Is Creator',
  'Is Influencer',
  'Is Premium',
  'Profile Error',
];

const PROFILE_FIELDS = [...JOB_FIELDS, ...EXPERIENCE_FIELDS, ...BACKGROUND_FIELDS, ...PERSONAL_FIELDS];

const CONTACT_FIELDS = [
  'LinkedIn Email',
  'Phone',
  'Websites',
  'Twitter',
  'Address',
  'Connected On',
  'Contact Error',
];

const EMAIL_FIELDS = ['Email Found', 'Work Email', 'Email Score', 'Verify Status', 'Company Domain'];

// Single "best" email column shown first when any email source is on
const BEST_EMAIL_FIELDS = ['Best Email', 'Email Source'];

/**
 * Column groups in export order. `recommended` columns are ticked by default in the
 * dashboard's column picker; the rest are available but start unticked.
 */
export const COLUMN_GROUPS = [
  {
    key: 'commenter', label: 'Commenter', requires: null, fields: COMMENTER_FIELDS,
    recommended: ['Full Name', 'First Name', 'Last Name', 'Subtitle', 'Profile Link', 'Degree'],
  },
  {
    key: 'comment', label: 'Comment', requires: null, fields: COMMENT_FIELDS,
    recommended: ['Comment Url', 'Comment Text', 'Comment Count', 'Like Count', 'Comment Time'],
  },
  {
    key: 'bestEmail', label: 'Best email', requires: 'anyEmail', fields: BEST_EMAIL_FIELDS,
    recommended: ['Best Email'],
  },
  {
    key: 'job', label: 'Current job & company', requires: 'profile', fields: JOB_FIELDS,
    recommended: ['Company Name', 'Job Title', 'Company Industry', 'Company Location', 'Company Employee Count'],
  },
  {
    key: 'experience', label: 'Experience & education', requires: 'profile', fields: EXPERIENCE_FIELDS,
    recommended: ['Years Of Experience', 'Experience', 'Previous Companies', 'All Education'],
  },
  {
    key: 'background', label: 'Skills & background', requires: 'profile', fields: BACKGROUND_FIELDS,
    recommended: ['Industry Name', 'Skills', 'Languages'],
  },
  {
    key: 'personal', label: 'Location & personal', requires: 'profile', fields: PERSONAL_FIELDS,
    recommended: ['GEO Location Name', 'GEO Country Name'],
  },
  {
    key: 'contact', label: 'Contact info', requires: 'contact', fields: CONTACT_FIELDS,
    recommended: ['LinkedIn Email', 'Phone', 'Websites'],
  },
  {
    key: 'hunter', label: 'Hunter email finder', requires: 'email', fields: EMAIL_FIELDS,
    recommended: ['Work Email', 'Verify Status'],
  },
];

/** Columns left out until the user ticks them. */
export const DEFAULT_HIDDEN = COLUMN_GROUPS.flatMap((g) =>
  g.fields.filter((f) => !g.recommended.includes(f))
);

/** Saved column choice → hidden column names (null/undefined = recommended set). */
export function resolveHidden(columnPrefs) {
  return Array.isArray(columnPrefs?.hidden) ? columnPrefs.hidden : DEFAULT_HIDDEN;
}

// Also checks the link, so exports saved before reply detection was fixed still work
const isReply = (r) => !!(r.isReply || /[?&]replyUrn=/.test(r.commentUrl || ''));

const personKey = (r) =>
  r.publicIdentifier || r.profileId || r.profileUrl || `${r.firstName} ${r.lastName}`.trim();

/**
 * Apply the row options before building the table.
 *  - skipAuthor: leave out the post author's comments
 *  - skipReplies: keep only top-level comments
 *  - onePerPerson: one row per commenter; their comments are combined into Comment Text,
 *    and the other comment fields come from their first top-level comment (or first reply)
 * Every record gets `personCommentCount` = comments by that person left after filtering.
 */
export function applyRowOptions(records, { onePerPerson = false, skipAuthor = false, skipReplies = false } = {}) {
  const kept = records.filter((r) => !(skipAuthor && r.isAuthor) && !(skipReplies && isReply(r)));
  const byPerson = new Map();
  for (const r of kept) {
    const k = personKey(r);
    if (!byPerson.has(k)) byPerson.set(k, []);
    byPerson.get(k).push(r);
  }
  if (!onePerPerson) {
    return kept.map((r) => ({ ...r, personCommentCount: byPerson.get(personKey(r)).length }));
  }
  return [...byPerson.values()].map((list) => {
    const main = list.find((r) => !isReply(r)) || list[0];
    const text =
      list.length === 1 ? main.text : list.map((r) => r.text).filter(Boolean).join('\n\n');
    return { ...main, text, personCommentCount: list.length };
  });
}

/** Groups an export job can fill, given its options. */
export function availableGroups({ withProfile, withContact, withEmail } = {}) {
  const has = {
    profile: !!withProfile,
    contact: !!withContact,
    email: !!withEmail,
    anyEmail: !!(withContact || withEmail),
  };
  return COLUMN_GROUPS.filter((g) => !g.requires || has[g.requires]);
}

const span = (a, b, current) => [a, current ? 'Present' : b].filter(Boolean).join(' – ');

/** "CTO @ Acme · Full-time · 2020-03 – Present · Berlin", one line per position */
function experienceText(positions = []) {
  return positions
    .map((p) =>
      [
        [p.title, p.companyName && `@ ${p.companyName}`].filter(Boolean).join(' '),
        p.employmentType,
        span(p.startDate, p.endDate, p.current),
        p.location,
      ]
        .filter(Boolean)
        .join(' · ')
    )
    .join('\n');
}

function previousCompanies(positions = [], currentName = '') {
  const names = positions.filter((p) => !p.current).map((p) => p.companyName).filter(Boolean);
  return [...new Set(names)].filter((n) => n !== currentName).join(', ');
}

function educationText(educations = []) {
  return educations
    .map((e) =>
      [
        e.schoolName,
        [e.degreeName, e.fieldOfStudy].filter(Boolean).join(', '),
        span(e.startDate, e.endDate),
      ]
        .filter(Boolean)
        .join(' · ')
    )
    .join('\n');
}

const yesNo = (v) => (v ? 'YES' : 'NO');
const range = (a, b) => [a, b].filter((x) => x !== '' && x != null).join(' - ');

function fullName(first = '', last = '') {
  // CJK names are written without a space
  return /[一-鿿぀-ヿ]/.test(first) ? `${first}${last}` : `${first} ${last}`.trim();
}

/**
 * @param {object[]} records comment records (optionally with .user, .contact and .email)
 * @param {{hidden?: string[], rows?: object}} options columns to leave out; row options (see applyRowOptions)
 * @returns {{fields: string[], data: object[]}}
 */
export function toTable(input, { hidden = [], rows: rowOptions } = {}) {
  const records = rowOptions ? applyRowOptions(input, rowOptions) : input;
  const withProfile = records.some((r) => r.user || r.profileError);
  const withEmail = records.some((r) => r.email);
  const withContact = records.some((r) => r.contact || r.contactError);

  const data = records.map((r) => {
    const u = r.user;
    const publicId = u?.publicIdentifier || r.publicIdentifier;
    const isMember = r.commenterType !== 'company';
    const row = {
      'Public Identifier': publicId,
      'Profile Link': isMember && publicId ? `https://www.linkedin.com/in/${publicId}/` : r.profileUrl,
      'Profile ID': r.profileId,
      'Sales Nav Link':
        isMember && r.profileId ? `https://www.linkedin.com/sales/lead/${r.profileId},NAME_SEARCH` : '',
      'Commenter Type': isMember ? 'Member' : 'Company',
      'First Name': r.firstName,
      'Last Name': r.lastName,
      'Full Name': fullName(r.firstName, r.lastName),
      Subtitle: r.subtitle,
      'Picture URL': r.pictureUrl,
      'Open To Work': yesNo(r.openToWork),
      Degree: r.connectionDegree,
      'Comment Url': r.commentUrl,
      'Comment Text': r.text,
      'Comment Count': r.personCommentCount ?? 1,
      'Like Count': r.numLikes,
      'Reply Count': r.numComments,
      'Is Reply': yesNo(isReply(r)),
      'Is Author': yesNo(r.isAuthor),
      'Is Pinned': yesNo(r.pinned),
      'Comment Time': r.createdAt ? new Date(r.createdAt).toISOString() : '',
    };

    if (withProfile) {
      const c = u?.company || {};
      const s = u?.school || {};
      Object.assign(row, {
        Headline: u?.headline || '',
        'Company Name': c.companyName || '',
        'Job Title': c.jobTitle || '',
        'Employment Type': c.employmentType || '',
        'Company Industry': c.companyIndustry || '',
        'Company Location': c.companyLocation || '',
        'Job Date Range': range(c.startDate, c.endDate),
        'Years Of Experience': u?.yearsOfExperience ?? '',
        'Company Employee Count': range(c.employeeCountStart, c.employeeCountEnd),
        'Company ID': c.companyId || '',
        'Company Universal Name': c.companyUniversalName || '',
        'Company URL': c.companyUrl || '',
        'School Name': s.schoolName || '',
        'Degree Name': s.degreeName || '',
        'Field Of Study': s.fieldOfStudy || '',
        'Education Date': range(s.startDate, s.endDate),
        Experience: experienceText(u?.positions),
        'Previous Companies': previousCompanies(u?.positions, c.companyName),
        'All Education': educationText(u?.educations),
        'Industry Name': u?.industryName || '',
        Summary: u?.summary || '',
        Skills: u?.skills || '',
        Certifications: u?.certifications || '',
        Projects: u?.projects || '',
        Languages: u?.languages || '',
        'Honors & Awards': u?.honors || '',
        'Volunteer Experience': u?.volunteer || '',
        Publications: u?.publications || '',
        'GEO Location Name': u?.geoLocationName || '',
        'GEO Country Name': u?.geoCountryName || '',
        'Prefer Country Code': u?.country || '',
        'Prefer Language Code': u?.language || '',
        'Birth Date': u?.birthDate || '',
        'Is Creator': u ? yesNo(u.creator) : '',
        'Is Influencer': u ? yesNo(u.influencer) : '',
        'Is Premium': u ? yesNo(u.premium) : '',
        'Profile Error': r.profileError || '',
      });
    }

    if (withContact || withEmail) {
      const liEmail = r.contact?.email || '';
      const hunterEmail = r.email?.email || '';
      Object.assign(row, {
        'Best Email': liEmail || hunterEmail,
        'Email Source': liEmail ? 'LinkedIn' : hunterEmail ? 'Hunter' : '',
      });
    }

    if (withContact) {
      const ct = r.contact || {};
      Object.assign(row, {
        'LinkedIn Email': ct.email || '',
        Phone: ct.phones || '',
        Websites: ct.websites || '',
        Twitter: ct.twitter || '',
        Address: ct.address || '',
        'Connected On': ct.connectedAt || '',
        'Contact Error': r.contactError || '',
      });
      // Birth date is sometimes only in contact info
      if (withProfile && !row['Birth Date'] && ct.birthDate) row['Birth Date'] = ct.birthDate;
    }

    if (withEmail) {
      const e = r.email || {};
      Object.assign(row, {
        'Email Found': r.email ? yesNo(!!e.email) : '',
        'Work Email': e.email || '',
        'Email Score': e.score ?? '',
        'Verify Status': e.verifyStatus || (e.error ? `error: ${e.error}` : ''),
        'Company Domain': e.domain || '',
      });
    }
    return row;
  });

  const all = [...BASE_FIELDS];
  if (withContact || withEmail) all.push(...BEST_EMAIL_FIELDS);
  if (withProfile) all.push(...PROFILE_FIELDS);
  if (withContact) all.push(...CONTACT_FIELDS);
  if (withEmail) all.push(...EMAIL_FIELDS);

  const skip = new Set(hidden);
  const fields = all.filter((f) => !skip.has(f));
  if (!skip.size) return { fields, data };
  // Also drop hidden keys from the row objects, so JSON output matches
  const picked = data.map((row) => Object.fromEntries(fields.map((f) => [f, row[f]])));
  return { fields, data: picked };
}

function csvCell(v) {
  let s = v == null ? '' : String(v);
  // Neutralise spreadsheet formula injection (=, +, @, tab, CR at start)
  if (/^[=+@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv({ fields, data }) {
  const lines = [fields.map(csvCell).join(',')];
  for (const row of data) lines.push(fields.map((f) => csvCell(row[f])).join(','));
  return '﻿' + lines.join('\r\n'); // BOM so Excel opens UTF-8 correctly
}

export function toJson({ data }) {
  return JSON.stringify(data, null, 2);
}

// ---------- browser-only helpers ----------

export function saveBlob(content, filename, mime) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Download records in the chosen format.
 * @param {'csv'|'excel'|'json'} type
 * @param {{hidden?: string[], rows?: object}} options column names to leave out, row options
 */
export function downloadRecords(records, baseName, type = 'csv', { hidden = [], rows } = {}) {
  const table = toTable(records, { hidden, rows });
  if (!table.fields.length) throw new Error('No columns selected. Pick at least one column to export.');
  const name = baseName.replace(/[^\w.-]+/g, '_');
  switch (type) {
    case 'json':
      saveBlob(toJson(table), `${name}.json`, 'application/json');
      break;
    case 'excel': {
      const XLSX = globalThis.XLSX;
      if (!XLSX) throw new Error('Excel library not loaded');
      const clipped = table.data.map((row) => {
        const out = {};
        for (const f of table.fields) {
          const v = row[f];
          out[f] = typeof v === 'string' && v.length > 32000 ? v.slice(0, 32000) : v;
        }
        return out;
      });
      const ws = XLSX.utils.json_to_sheet(clipped, { header: table.fields });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Comments');
      XLSX.writeFile(wb, `${name}.xlsx`);
      break;
    }
    case 'csv':
    default:
      saveBlob(toCsv(table), `${name}.csv`, 'text/csv;charset=utf-8');
  }
}
