// Runs one export job inside the dashboard tab.
//
// Loop: enrich any row that still needs it (profile / email) → otherwise fetch the
// next page of comments → wait a random delay → repeat, until the limit is hit or
// the post runs out of comments. Progress is saved to storage so jobs can resume.

import { PAGE_SIZE, SPLIT_EVERY } from '../lib/constants.js';
import {
  resolveSocialDetailUrn,
  fetchCommentsPage,
  fetchProfile,
  fetchCompany,
  fetchContactInfo,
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

export class ExportJob extends EventTarget {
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
    this.needsEnrichment = !!(meta.withProfile || meta.withEmail || meta.withContact);
  }

  // ---------- public API ----------

  async load() {
    this.rows = await getRows(this.meta.id);
    this.rows.forEach((r) => this.seen.add(r.id));
    if (this.meta.finished) this.setStatus(STATUS.FINISHED);
    this.emit('update');
  }

  start() {
    if (this.status === STATUS.RUNNING || this.status === STATUS.FINISHED) return;
    this.error = '';
    this.abort = new AbortController();
    this.setStatus(STATUS.RUNNING);
    this.run(this.abort.signal);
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

  get target() {
    const total = this.meta.postTotal;
    return total ? Math.min(this.meta.limit, total) : this.meta.limit;
  }

  // ---------- loop ----------

  async run(signal) {
    try {
      if (!this.meta.socialDetailUrn) {
        this.setMessage('Finding post…');
        this.meta.socialDetailUrn = await resolveSocialDetailUrn(this.meta.post);
        this.persist(true);
      }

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

        if (this.rows.length >= this.meta.limit || this.meta.reachedEnd) {
          this.finish();
          return;
        }

        await this.fetchNextPage(settings);
        this.checkChunks();
        if (this.meta.reachedEnd && !this.rows.some((r) => !r.enriched && this.needsEnrichment)) {
          this.finish();
          return;
        }
        if (!(await this.wait(settings, signal))) return;
      }
    } catch (e) {
      console.error(e);
      if (signal.aborted) return;
      this.pause(e.message || String(e));
    }
  }

  async fetchNextPage(settings) {
    this.setMessage('Loading comments…');
    const { total, comments } = await fetchCommentsPage({
      socialDetailUrn: this.meta.socialDetailUrn,
      sortOrder: this.meta.sortOrder,
      start: this.meta.start || 0,
      queryId: settings.commentsQueryId,
    });
    this.actions++;
    this.meta.postTotal = total;
    this.meta.start = (this.meta.start || 0) + PAGE_SIZE;

    let added = 0;
    for (const c of comments) {
      if (this.seen.has(c.id) || this.rows.length >= this.meta.limit) continue;
      this.seen.add(c.id);
      this.rows.push({ ...c, enriched: !this.needsEnrichment });
      added++;
    }

    if (total === 0 && this.rows.length === 0) this.meta.noComments = true;
    if (added === 0 || comments.length === 0 || (total && this.meta.start >= total)) {
      this.meta.reachedEnd = true;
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

  finish() {
    if (this.rows.length > this.meta.limit) this.rows = this.rows.slice(0, this.meta.limit);
    this.meta.finished = true;
    this.waitUntil = 0;
    this.message = this.meta.noComments ? 'This post has no comments.' : 'Done';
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

  /** Debounced save (immediate when `now`). */
  persist(now = false) {
    clearTimeout(this.saveTimer);
    const save = () =>
      saveProgress(this.meta.id, this.rows, {
        socialDetailUrn: this.meta.socialDetailUrn,
        start: this.meta.start,
        postTotal: this.meta.postTotal,
        reachedEnd: !!this.meta.reachedEnd,
        finished: !!this.meta.finished,
        chunksDone: this.meta.chunksDone || 0,
      }).catch((e) => console.error('save failed', e));
    if (now) return save();
    this.saveTimer = setTimeout(save, 2000);
  }
}
