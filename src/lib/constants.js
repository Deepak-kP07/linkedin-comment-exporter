export const LINKEDIN_ORIGIN = 'https://www.linkedin.com';

// LinkedIn's internal GraphQL query id for loading a post's comments.
// LinkedIn rotates these occasionally; it can be overridden in Settings → Advanced.
export const DEFAULT_COMMENTS_QUERY_ID =
  'voyagerSocialDashComments.ab14f2ce64dad1a2f997789277bed62f';

// Decoration used to load a full profile (company, school, skills, ...).
export const DEFAULT_PROFILE_DECORATION =
  'com.linkedin.voyager.dash.deco.identity.profile.FullProfileWithEntities-91';

export const PAGE_SIZE = 10; // comments per request (same as linkedin.com)
export const POSTS_PAGE_SIZE = 20; // profile posts per request
export const MAX_POSTS = 1000;
export const SPLIT_EVERY = 1000; // rows per file when "split download" is on
export const HISTORY_LIMIT = 100; // keep at most this many export jobs
export const MAX_EXPORT = 50000;

export const SORT = {
  RELEVANCE: 'RELEVANCE',
  RECENT: 'REVERSE_CHRONOLOGICAL',
};

export const DEFAULT_SETTINGS = {
  exportType: 'csv', // csv | excel | json
  autoDownload: true, // download automatically when a job finishes
  splitDownload: false, // also download every SPLIT_EVERY rows
  delayMin: 5, // seconds between LinkedIn requests (random in range)
  delayMax: 12,
  pauseEvery: 20, // take a long break after this many requests...
  pauseMinutes: 2, // ...for this many minutes
  commentsQueryId: DEFAULT_COMMENTS_QUERY_ID,
  profileDecoration: DEFAULT_PROFILE_DECORATION,
  columnPrefs: null, // null = recommended columns; else { hidden: [column names] }
  rowPrefs: { onePerPerson: true, skipAuthor: false, skipReplies: false, skipReposts: false },
};

export const DEFAULT_EMAIL_FINDER = {
  provider: 'hunter',
  apiKey: '',
  delaySeconds: 2, // wait between email lookups
};
