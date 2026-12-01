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

// Which post a comment belongs to (comments exported from a Posts export)
const ON_POST_FIELDS = ['Post Url', 'Post Text', 'Posted At'];

// ---- Posts export ----
const POST_FIELDS = ['Post Url', 'Posted At', 'Post Text', 'Hashtags', 'Mentions', 'Post ID', 'Share Url'];
const POST_TYPE_FIELDS = [
  'Post Type',
  'Media Type',
  'Media Url',
  'Link Url',
  'Link Title',
  'Original Author',
  'Original Author Link',
  'Original Post Url',
];
const REACTION_FIELDS = ['Likes', 'Celebrates', 'Supports', 'Loves', 'Insightfuls', 'Funnies'];
const ENGAGEMENT_FIELDS = [
  'Total Engagement',
  'Reactions',
  'Comments',
  'Reposts',
  ...REACTION_FIELDS,
  'Video Views',
  'Impressions',
];
const POST_AUTHOR_FIELDS = ['Author Name', 'Author Headline', 'Author Profile Link'];
const ALL_POST_FIELDS = [...POST_FIELDS, ...POST_TYPE_FIELDS, ...ENGAGEMENT_FIELDS, ...POST_AUTHOR_FIELDS];

/**
 * Column groups in export order. `recommended` columns are ticked by default in the
 * dashboard's column picker; the rest are available but start unticked.
 */
export const COLUMN_GROUPS = [
  {
    key: 'onPost', label: 'Post', requires: 'fromPosts', fields: ON_POST_FIELDS,
    recommended: ON_POST_FIELDS,
  },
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

/** Column groups of a Posts export. */
export const POST_COLUMN_GROUPS = [
  {
    key: 'post', label: 'Post', fields: POST_FIELDS,
    recommended: ['Post Url', 'Posted At', 'Post Text', 'Hashtags'],
  },
  {
    key: 'postType', label: 'Type & media', fields: POST_TYPE_FIELDS,
    recommended: ['Post Type', 'Media Type', 'Original Author'],
  },
  {
    key: 'engagement', label: 'Engagement', fields: ENGAGEMENT_FIELDS,
    recommended: ['Total Engagement', 'Reactions', 'Comments', 'Reposts'],
  },
  {
    key: 'postAuthor', label: 'Author', fields: POST_AUTHOR_FIELDS,
    recommended: ['Author Name'],
  },
];

/** Columns left out until the user ticks them. */
export const DEFAULT_HIDDEN = [...COLUMN_GROUPS, ...POST_COLUMN_GROUPS].flatMap((g) =>
  g.fields.filter((f) => !g.recommended.includes(f))
);

export const isOwnPost = (p) => p.postType === 'Original' || p.postType === 'Quote repost';
export const isPostRecords = (records) => records.length > 0 && records[0].recordType === 'post';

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
export function applyRowOptions(records, { onePerPerson = false, skipAuthor = false, skipReplies = false, skipReposts = false } = {}) {
  // (skipReposts keeps only their own posts: originals and quote reposts)
  if (isPostRecords(records)) return skipReposts ? records.filter((r) => isOwnPost(r)) : records;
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
export function availableGroups({ type, withProfile, withContact, withEmail, fromPosts } = {}) {
  if (type === 'posts') return POST_COLUMN_GROUPS;
  const has = {
    fromPosts: !!fromPosts,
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
  if (isPostRecords(records)) return pickColumns(ALL_POST_FIELDS, records.map(postRow), hidden);
  const withPost = records.some((r) => r.postUrl);
  const withProfile = records.some((r) => r.user || r.profileError);
  const withEmail = records.some((r) => r.email);
  const withContact = records.some((r) => r.contact || r.contactError);

  const data = records.map((r) => {
    const u = r.user;
    const publicId = u?.publicIdentifier || r.publicIdentifier;
    const isMember = r.commenterType !== 'company';
    const row = {
      'Post Url': r.postUrl || '',
      'Post Text': r.postText || '',
      'Posted At': formatTime(r.postedAt),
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
      'Comment Time': formatTime(r.createdAt),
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

  const all = withPost ? [...ON_POST_FIELDS, ...BASE_FIELDS] : [...BASE_FIELDS];
  if (withContact || withEmail) all.push(...BEST_EMAIL_FIELDS);
  if (withProfile) all.push(...PROFILE_FIELDS);
  if (withContact) all.push(...CONTACT_FIELDS);
  if (withEmail) all.push(...EMAIL_FIELDS);
  return pickColumns(all, data, hidden);
}

/** Keep the columns that aren't hidden, also in the row objects so JSON output matches. */
function pickColumns(all, data, hidden) {
  const skip = new Set(hidden);
  const fields = all.filter((f) => !skip.has(f));
  return { fields, data: data.map((row) => Object.fromEntries(fields.map((f) => [f, row[f]]))) };
}

const pad = (n) => String(n).padStart(2, '0');

/** "2026-11-28 09:45" in the browser's time zone (Excel and Sheets read it as a date and time). */
export function formatTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const REACTION_KEYS = {
  Likes: 'LIKE',
  Celebrates: 'PRAISE',
  Supports: 'APPRECIATION',
  Loves: 'EMPATHY',
  Insightfuls: 'INTEREST',
  Funnies: 'ENTERTAINMENT',
};

/** One post record → one spreadsheet row. */
function postRow(p) {
  const row = {
    'Post Url': p.postUrl,
    'Posted At': formatTime(p.postedAt),
    'Post Text': p.text,
    Hashtags: p.hashtags,
    Mentions: p.mentions,
    'Post ID': p.postId,
    'Share Url': p.shareUrl,
    'Post Type': p.postType,
    'Media Type': p.mediaType || (p.text ? 'Text' : ''),
    'Media Url': p.mediaUrl,
    'Link Url': p.linkUrl,
    'Link Title': p.linkTitle,
    'Original Author': p.originalAuthor,
    'Original Author Link': p.originalAuthorUrl,
    'Original Post Url': p.originalPostUrl,
    'Total Engagement': (p.reactions || 0) + (p.comments || 0) + (p.reposts || 0),
    Reactions: p.reactions,
    Comments: p.comments,
    Reposts: p.reposts,
    'Video Views': p.videoViews ?? '',
    Impressions: p.impressions ?? '',
    'Author Name': p.authorName,
    'Author Headline': p.authorHeadline,
    'Author Profile Link': p.authorUrl,
  };
  for (const [col, key] of Object.entries(REACTION_KEYS)) row[col] = p.reactionCounts?.[key] ?? 0;
  return row;
}

/** File name (without extension) for a job's download. */
export function exportFileBase(meta, count) {
  if (meta.type === 'posts') {
    const who = meta.author?.publicIdentifier || meta.profile?.publicIdentifier || meta.profile?.profileId || meta.id;
    return `LI_POSTS_${who}_${count}`;
  }
  if (meta.fromPosts) {
    return `LI_COMMENTS_${meta.fromPosts.who || meta.id}_${meta.sources?.length || 0}posts_${count}`;
  }
  return `LI_COMMENTS_${meta.post?.id || meta.id}_${count}`;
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
      XLSX.utils.book_append_sheet(wb, ws, isPostRecords(records) ? 'Posts' : 'Comments');
      XLSX.writeFile(wb, `${name}.xlsx`);
      break;
    }
    case 'csv':
    default:
      saveBlob(toCsv(table), `${name}.csv`, 'text/csv;charset=utf-8');
  }
}
