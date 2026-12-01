// Runs one export job inside the dashboard tab.
//
// Two kinds of job share the same plumbing (status, pause/resume, delays, saving):
//
//  - Comments job (ExportJob): for each post in `meta.sources` (one post normally, or every
//    post of a Posts export), fetch comments page by page; enrich any row that still needs
//    it (profile / contact / email) before fetching more. One post after another.
//  - Posts job (PostsJob): resolve the profile, then fetch its posts page by page.
//
// Every request is followed by a random delay; progress is saved so jobs can resume.

import { PAGE_SIZE, POSTS_PAGE_SIZE, SPLIT_EVERY } from '../lib/constants.js';
import {
  resolveSocialDetailUrn,
  fetchCommentsPage,
  fetchProfile,
  fetchCompany,
  fetchContactInfo,
  resolveProfile,
  fetchProfilePostsPage,
  LinkedInError,
} from '../lib/linkedin.js';
import { findEmail, EmailFinderError } from '../lib/emailFinder.js';
import { domainFromUrl } from '../lib/parse.js';
import { getSettings, getEmailFinder, getRows, saveProgress } from '../lib/storage.js';
import { randomInt, sleep } from '../lib/utils.js';

export const STATUS = {
  IDLE: 'idle',
  RUNNING: 'running',
  PAUSED: 'paused',
  FINISHED: 'finished',
};

/** The right job class for a saved job. */
export function jobRunner(meta) {
  return meta.type === 'posts' ? new PostsJob(meta) : new ExportJob(meta);
}

class BaseJob extends EventTarget {
  constructor(meta) {
    super();
    this.meta = { ...meta };
    this.rows = [];
    this.seen = new Set();
    this.status = STATUS.IDLE;
    this.message = '';
    this.error = '';
    this.waitUntil = 0;
    this.actions = 0;
    this.abort = null;
    this.saveTimer = null;
    this.needsEnrichment = false;
  }

  // ---------- public API ----------

  async load() {
    this.rows = await getRows(this.meta.id);
    this.rows.forEach((r) => this.seen.add(r.id));
    this.afterLoad();
    if (this.meta.finished) this.setStatus(STATUS.FINISHED);
    this.emit('update');
  }

  afterLoad() {}

  start() {
    if (this.status === STATUS.RUNNING || this.status === STATUS.FINISHED) return;
    this.error = '';
    this.abort = new AbortController();
    this.setStatus(STATUS.RUNNING);
    const { signal } = this.abort;
    this.run(signal).catch((e) => {
      console.error(e);
      if (!signal.aborted) this.pause(e.message || String(e));
    });
  }

  pause(reason = '') {
    if (this.status !== STATUS.RUNNING) return;
    this.abort?.abort();
    this.error = reason;
    this.waitUntil = 0;
    this.setStatus(STATUS.PAUSED);
    this.persist(true);
  }

  /** Rows that are complete (enriched if enrichment was requested). */
  get readyRows() {
    return this.needsEnrichment ? this.rows.filter((r) => r.enriched) : this.rows;
  }

  // ---------- shared loop helpers ----------

  /** Random delay, plus a long break every N requests. Returns false if paused meanwhile. */
  async wait(settings, signal, extraMs = 0) {
    let ms = randomInt(settings.delayMin * 1000, settings.delayMax * 1000) + extraMs;
    let label = 'Waiting';
    if (settings.pauseEvery > 0 && this.actions > 0 && this.actions % settings.pauseEvery === 0) {
      ms = settings.pauseMinutes * 60000;
      label = 'Taking a break';
      this.actions++; // don't trigger the same break twice
    }
    this.waitUntil = Date.now() + ms;
    this.setMessage(label);
    const ok = await sleep(ms, signal);
    this.waitUntil = 0;
    return ok && !signal.aborted;
  }

  finish(message = 'Done') {
    this.meta.finished = true;
    this.waitUntil = 0;
    this.message = message;
    this.setStatus(STATUS.FINISHED);
    this.persist(true);
    this.emit('finished');
  }

  checkChunks() {
    const ready = this.readyRows.length;
    const done = this.meta.chunksDone || 0;
    if (Math.floor(ready / SPLIT_EVERY) > done) {
      const from = done * SPLIT_EVERY;
      this.meta.chunksDone = done + 1;
      this.emit('chunk', { part: done + 1, rows: this.readyRows.slice(from, from + SPLIT_EVERY) });
      this.persist();
    }
  }

  // ---------- plumbing ----------

  setStatus(s) {
    this.status = s;
    this.emit('update');
  }

  setMessage(m) {
    this.message = m;
    this.emit('update');
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  /** Job fields saved alongside the rows. */
  progress() {
    return { finished: !!this.meta.finished, chunksDone: this.meta.chunksDone || 0 };
  }

  /** Debounced save (immediate when `now`). */
  persist(now = false) {
    clearTimeout(this.saveTimer);
    const save = () =>
      saveProgress(this.meta.id, this.rows, this.progress()).catch((e) => console.error('save failed', e));
    if (now) return save();
    this.saveTimer = setTimeout(save, 2000);
  }
}

// =====================================================================
// Comments
// =====================================================================

export class ExportJob extends BaseJob {
  constructor(meta) {
    super(meta);
    this.needsEnrichment = !!(meta.withProfile || meta.withEmail || meta.withContact);
    // Jobs saved before multi-post support describe a single post with top-level fields
    if (!Array.isArray(this.meta.sources)) {
      this.meta.sources = [
        {
          post: meta.post,
          socialDetailUrn: meta.socialDetailUrn || '',
          start: meta.start || 0,
          total: meta.postTotal ?? null,
          done: !!meta.reachedEnd,
          count: null,
        },
      ];
    }
  }

  afterLoad() {
    const [only] = this.meta.sources;
    if (this.meta.sources.length === 1 && only.count == null) only.count = this.rows.length;
  }

  /** Max comments per post (for a single-post export, the whole export). */
  get limit() {
    return this.meta.limit;
  }

  get target() {
    return this.meta.sources.reduce(
      (sum, s) => sum + (s.total != null ? Math.min(this.limit, s.total) : this.limit),
      0
    );
  }

  get currentSource() {
    return this.meta.sources.find((s) => !s.done) || null;
  }

  get sourcesDone() {
    return this.meta.sources.filter((s) => s.done).length;
  }

  async run(signal) {
    while (!signal.aborted) {
      const settings = await getSettings();

      const pending = this.needsEnrichment && this.rows.find((r) => !r.enriched);
      if (pending) {
        await this.enrich(pending, settings);
        this.checkChunks();
        const extra = this.meta.withEmail ? (await getEmailFinder()).delaySeconds * 1000 : 0;
        if (!(await this.wait(settings, signal, extra))) return;
        continue;
      }

      const source = this.currentSource;
      if (!source) {
        this.finish();
        return;
      }

      if (!source.socialDetailUrn) {
        this.setMessage('Finding post…');
        source.socialDetailUrn = await resolveSocialDetailUrn(source.post);
        this.persist(true);
      }

      await this.fetchNextPage(source, settings);
      this.checkChunks();
      if (!this.currentSource && !(this.needsEnrichment && this.rows.some((r) => !r.enriched))) {
        this.finish();
        return;
      }
      if (!(await this.wait(settings, signal))) return;
    }
  }

  async fetchNextPage(source, settings) {
    const many = this.meta.sources.length > 1;
    const index = this.meta.sources.indexOf(source) + 1;
    this.setMessage(many ? `Loading comments (post ${index} of ${this.meta.sources.length})…` : 'Loading comments…');
    const { total, comments } = await fetchCommentsPage({
      socialDetailUrn: source.socialDetailUrn,
      sortOrder: this.meta.sortOrder,
      start: source.start || 0,
      queryId: settings.commentsQueryId,
    });
    this.actions++;
    source.total = total;
    source.start = (source.start || 0) + PAGE_SIZE;
    source.count = source.count || 0;

    let added = 0;
    for (const c of comments) {
      if (this.seen.has(c.id) || source.count >= this.limit) continue;
      this.seen.add(c.id);
      const row = { ...c, enriched: !this.needsEnrichment };
      if (source.postUrl) {
        Object.assign(row, { postUrl: source.postUrl, postText: source.postText || '', postedAt: source.postedAt ?? null });
      }
      this.rows.push(row);
      source.count++;
      added++;
    }

    if (
      added === 0 ||
      comments.length === 0 ||
      source.count >= this.limit ||
      (total && source.start >= total)
    ) {
      source.done = true;
    }
    this.persist();
    this.emit('update');
  }

  async enrich(row, settings) {
    const name = `${row.firstName} ${row.lastName}`.trim();
    if (row.commenterType === 'company' || !row.publicIdentifier) {
      row.enriched = true;
      return;
    }

    if (this.meta.withProfile && !row.user) {
      this.setMessage(`Loading profile: ${name}`);
      try {
        row.user = await fetchProfile(row.publicIdentifier, settings.profileDecoration);
        row.profileError = '';
      } catch (e) {
        if (e instanceof LinkedInError && e.isFatal) throw e;
        row.profileError = e.message;
      }
      this.actions++;
    }

    if (this.meta.withContact && !row.contact) {
      this.setMessage(`Loading contact info: ${name}`);
      try {
        row.contact = await fetchContactInfo(row.publicIdentifier);
        row.contactError = '';
      } catch (e) {
        // 403 here usually means "not shared with you", not a block; a real block
        // will hit the next profile/comments request and pause the job there.
        if (e instanceof LinkedInError && e.isFatal && e.status !== 403) throw e;
        row.contactError = e.message;
      }
      this.actions++;
    }

    if (this.meta.withEmail && !row.email) {
      this.setMessage(`Finding email: ${name}`);
      row.email = await this.lookupEmail(row);
    }

    row.enriched = true;
    this.persist();
    this.emit('update');
  }

  async lookupEmail(row) {
    const { apiKey } = await getEmailFinder();
    if (!apiKey) return { error: 'No email finder API key' };
    const company = row.user?.company || {};
    let domain = '';
    try {
      if (company.companyUniversalName) {
        const info = await fetchCompany(company.companyUniversalName);
        domain = domainFromUrl(info?.website);
        this.actions++;
      }
    } catch (e) {
      if (e instanceof LinkedInError && e.isFatal) throw e;
    }
    if (!domain && !company.companyName) return { error: 'No company on profile' };

    try {
      return await findEmail(apiKey, {
        firstName: row.user?.firstName || row.firstName,
        lastName: row.user?.lastName || row.lastName,
        domain,
        company: company.companyName,
        linkedinHandle: row.publicIdentifier,
      });
    } catch (e) {
      if (e instanceof EmailFinderError && e.isFatal) throw e;
      return { error: e.message, domain };
    }
  }

  finish() {
    const noComments = this.rows.length === 0 && this.meta.sources.every((s) => s.total === 0);
    if (noComments) this.meta.noComments = true;
    super.finish(
      noComments ? (this.meta.sources.length > 1 ? 'These posts have no comments.' : 'This post has no comments.') : 'Done'
    );
  }

  progress() {
    const [first] = this.meta.sources;
    return {
      ...super.progress(),
      sources: this.meta.sources,
      noComments: !!this.meta.noComments,
      // single-post fields, kept so older code paths and History still read them
      socialDetailUrn: first?.socialDetailUrn,
      postTotal: this.meta.sources.length === 1 ? first?.total : undefined,
    };
  }
}

// =====================================================================
// Posts
// =====================================================================

export class PostsJob extends BaseJob {
  get target() {
    return this.meta.reachedEnd ? this.rows.length : this.meta.limit;
  }

  async run(signal) {
    if (!this.meta.author?.profileUrn) {
      this.setMessage('Finding profile…');
      const settings = await getSettings();
      this.meta.author = await resolveProfile(this.meta.profile, settings.profileDecoration);
      this.actions++;
      this.persist(true);
      this.emit('update');
      if (!(await this.wait(settings, signal))) return;
    }

    while (!signal.aborted) {
      const settings = await getSettings();
      if (this.rows.length >= this.meta.limit || this.meta.reachedEnd) {
        this.finish();
        return;
      }
      await this.fetchNextPage();
      if (this.rows.length >= this.meta.limit || this.meta.reachedEnd) {
        this.finish();
        return;
      }
      if (!(await this.wait(settings, signal))) return;
    }
  }

  async fetchNextPage() {
    this.setMessage('Loading posts…');
    const a = this.meta.author;
    const start = this.meta.start || 0;
    const { posts, paginationToken, count } = await fetchProfilePostsPage({
      profileUrn: a.profileUrn,
      start,
      paginationToken: this.meta.paginationToken || '',
      owner: { publicIdentifier: a.publicIdentifier, name: a.name, headline: a.headline, url: a.url },
    });
    this.actions++;
    this.meta.start = start + count;
    this.meta.paginationToken = paginationToken;

    let added = 0;
    for (const p of posts) {
      if (this.seen.has(p.id) || this.rows.length >= this.meta.limit) continue;
      this.seen.add(p.id);
      this.rows.push(p);
      added++;
    }
    // No token on a short page = last page (a full page without a token is retried with `start`)
    if (count === 0 || added === 0 || (!paginationToken && count < POSTS_PAGE_SIZE)) this.meta.reachedEnd = true;
    this.checkChunks();
    this.persist();
    this.emit('update');
  }

  finish() {
    super.finish(this.rows.length ? 'Done' : 'No posts found on this profile.');
  }

  progress() {
    return {
      ...super.progress(),
      author: this.meta.author,
      start: this.meta.start || 0,
      paginationToken: this.meta.paginationToken || '',
      reachedEnd: !!this.meta.reachedEnd,
    };
  }
}
