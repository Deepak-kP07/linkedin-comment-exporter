import { jobRunner, STATUS } from './job.js';
import { getJob, getSettings, saveSettings, getEmailFinder, createJob, getRaw } from '../lib/storage.js';
import { isLoggedIn } from '../lib/linkedin.js';
import {
  downloadRecords,
  saveBlob,
  availableGroups,
  resolveHidden,
  toTable,
  applyRowOptions,
  exportFileBase,
  DEFAULT_HIDDEN,
} from '../lib/export.js';
import { el, newId } from '../lib/utils.js';
import { MAX_EXPORT } from '../lib/constants.js';
import { parsePostInput } from '../lib/postUrl.js';

const $ = (id) => document.getElementById(id);
const PREVIEW_ROWS = 50;

// Column picker state: names that are unticked (saved in settings.columnPrefs)
let hiddenColumns = new Set();
let pickerFields = [];
const selectedCount = () => pickerFields.filter((f) => !hiddenColumns.has(f)).length;

// Row options (one row per person / leave out author / leave out replies; posts: leave out reposts)
const ROW_OPTIONS = ['onePerPerson', 'skipAuthor', 'skipReplies', 'skipReposts'];
let rowPrefs = {};

function fatal(msg) {
  $('fatal').textContent = msg;
  $('fatal').classList.remove('hidden');
}

async function main() {
  const jobId = new URLSearchParams(location.search).get('job');
  const meta = jobId && (await getJob(jobId));
  if (!meta) return fatal('Export not found. Start a new export from the extension popup.');

  const settings = await getSettings();
  $('format').value = settings.exportType;

  const job = jobRunner(meta);
  await job.load();
  const isPosts = meta.type === 'posts';

  if (isPosts) {
    $('link-label').textContent = 'Profile';
    $('post-link').href = meta.profile?.url || meta.input;
  } else if (meta.fromPosts) {
    $('link-label').textContent = 'Comments on';
    $('post-link').href = meta.fromPosts.url || '#';
  } else {
    $('post-link').href = meta.post?.url || `https://www.linkedin.com/feed/update/urn:li:${meta.post.kind}:${meta.post.id}/`;
  }
  $('post-link').textContent = meta.input;
  $('stat-rows-label').textContent = isPosts ? 'posts collected' : 'comments collected';
  $('stat-sources-box').classList.toggle('hidden', !meta.fromPosts);
  document.querySelectorAll('.comments-only').forEach((n) => n.classList.toggle('hidden', isPosts));
  document.querySelectorAll('.posts-only').forEach((n) => n.classList.toggle('hidden', !isPosts));
  $('stat-profiles-box').classList.toggle('hidden', !meta.withProfile);
  $('stat-emails-box').classList.toggle('hidden', !(meta.withEmail || meta.withContact));
  $('stat-phones-box').classList.toggle('hidden', !meta.withContact);
  $('job').classList.remove('hidden');
  $('preview').classList.remove('hidden');
  const refresh = () => {
    render(job);
    renderPreview(job);
  };
  // After a column change: brief "Updating preview…", then scroll to the first newly ticked column
  let previewTimer;
  const refreshColumns = (added = []) => {
    $('preview-loading').classList.remove('hidden');
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      render(job);
      renderPreview(job, added);
      $('preview-loading').classList.add('hidden');
      $('columns-status').textContent = added.length
        ? `Added to the preview: ${added.slice(0, 3).join(', ')}${added.length > 3 ? ` and ${added.length - 3} more` : ''}.`
        : 'Preview updated.';
    }, 250);
  };
  setupColumnPicker(meta, resolveHidden(settings.columnPrefs), refreshColumns);
  rowPrefs = { ...settings.rowPrefs };
  for (const key of ROW_OPTIONS) {
    const box = $(`opt-${key}`);
    box.checked = !!rowPrefs[key];
    box.addEventListener('change', () => {
      rowPrefs[key] = box.checked;
      saveSettings({ rowPrefs: { ...rowPrefs } }).catch((e) => console.error(e));
      refresh();
      if (isPosts) renderFromPosts(job);
    });
  }

  const download = (rows) => {
    if (!rows.length) return;
    try {
      const count = applyRowOptions(rows, rowPrefs).length;
      if (!count) return alert('No rows left to download with the current row options.');
      downloadRecords(rows, exportFileBase(job.meta, count), $('format').value, {
        hidden: [...hiddenColumns],
        rows: rowPrefs,
      });
    } catch (e) {
      alert(`Download failed: ${e.message}`);
    }
  };

  $('download').addEventListener('click', () => download(job.readyRows));
  $('pause').addEventListener('click', () => job.pause());
  $('resume').addEventListener('click', async () => {
    if (!(await isLoggedIn())) return alert('Please log in to LinkedIn first.');
    job.start();
  });

  job.addEventListener('update', () => render(job));
  if (isPosts) {
    await setupFromPosts(job);
    $('raw-download').addEventListener('click', async (e) => {
      e.preventDefault();
      const raw = await getRaw(job.meta.id);
      if (!raw) return alert('No raw response saved for this export yet.');
      const who = job.meta.author?.publicIdentifier || job.meta.id;
      saveBlob(JSON.stringify(raw, null, 2), `LI_POSTS_raw_${who}.json`, 'application/json');
    });
  }

  window.addEventListener('beforeunload', (e) => {
    if (job.status === STATUS.RUNNING) {
      job.persist(true);
      e.preventDefault();
    }
  });

  // Countdown display while waiting
  setInterval(() => job.waitUntil && render(job), 1000);

  render(job);
  if (job.status === STATUS.FINISHED) return;
  if (!(await isLoggedIn())) {
    job.error = 'You are not logged in to LinkedIn. Log in on linkedin.com, then click Resume.';
    job.setStatus(STATUS.PAUSED);
    return;
  }
  job.start();
}

let lastPreviewCount = -1;

function render(job) {
  const ready = job.readyRows;
  const { status } = job;
  const target = job.target;

  $('status').textContent = status;
  $('status').className = `status ${status}`;

  let msg = job.message;
  if (job.waitUntil) {
    const secs = Math.max(0, Math.ceil((job.waitUntil - Date.now()) / 1000));
    msg = `${job.message} ${secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`}…`;
  }
  if (status === STATUS.PAUSED && !job.error) msg = 'Paused';
  $('message').textContent = msg;

  $('error').textContent = job.error ? `${job.error}  You can click Resume to try again.` : '';
  $('error').classList.toggle('hidden', !job.error);

  const pct = status === STATUS.FINISHED ? 100 : target ? Math.min(100, (ready.length / target) * 100) : 0;
  $('bar-fill').style.width = `${pct}%`;

  $('stat-rows').textContent = job.rows.length.toLocaleString();
  $('stat-target').textContent = target.toLocaleString();
  if (job.meta.fromPosts) {
    $('stat-sources').textContent = `${job.sourcesDone} / ${job.meta.sources.length}`;
  }
  $('stat-profiles').textContent = job.rows.filter((r) => r.user).length.toLocaleString();
  $('stat-emails').textContent = job.rows
    .filter((r) => r.contact?.email || r.email?.email)
    .length.toLocaleString();
  $('stat-phones').textContent = job.rows.filter((r) => r.contact?.phones).length.toLocaleString();

  $('pause').classList.toggle('hidden', status !== STATUS.RUNNING);
  $('resume').classList.toggle('hidden', status !== STATUS.PAUSED);
  const cols = selectedCount();
  const rowCount = applyRowOptions(ready, rowPrefs).length;
  $('download').disabled = rowCount === 0 || cols === 0;
  $('download').textContent = `Download ${rowCount.toLocaleString()} rows · ${cols} columns`;
  document.title = `${status === STATUS.FINISHED ? '✓' : `${Math.round(pct)}%`} Exporting ${job.meta.type === 'posts' ? 'posts' : 'comments'}`;
  if (job.meta.type === 'posts') {
    renderFromPosts(job);
    $('raw-box').classList.toggle('hidden', !job.meta.rawSaved);
  }

  // Preview table (only re-render when something changed)
  const sig = job.rows.length * 1000 + ready.length;
  if (sig !== lastPreviewCount) {
    lastPreviewCount = sig;
    renderPreview(job);
  }
}

/** Latest rows with every selected column, built the same way as the export. */
function renderPreview(job, focus = []) {
  // Row options first (over all rows, so merging sees every comment), then the latest N
  const filtered = applyRowOptions(job.rows, rowPrefs);
  // Comments arrive oldest page first, so show the newest at the top; posts already arrive newest first
  const latest = job.meta.type === 'posts' ? filtered.slice(0, PREVIEW_ROWS) : filtered.slice(-PREVIEW_ROWS).reverse();
  const { fields, data } = toTable(latest, { hidden: [...hiddenColumns] });
  const noColumns = fields.length === 0;
  $('preview-empty').classList.toggle('hidden', !noColumns);
  $('preview-count').textContent = filtered.length
    ? `latest ${latest.length} of ${filtered.length.toLocaleString()} rows · ${fields.length} columns`
    : '';

  const flash = new Set(focus);
  const flashClass = (f) => (flash.has(f) ? 'flash' : null);
  $('preview-head-row').replaceChildren(...fields.map((f) => el('th', { class: flashClass(f) }, f)));
  $('rows').replaceChildren(
    ...(noColumns ? [] : data).map((row, i) =>
      el(
        'tr',
        { class: latest[i].enriched === false ? 'pending' : null },
        fields.map((f) => el('td', { class: flashClass(f) }, cell(row[f])))
      )
    )
  );

  // Scroll the table sideways so the first newly ticked column is in view
  const i = fields.findIndex((f) => flash.has(f));
  if (i >= 0) {
    const wrap = document.querySelector('.table-wrap');
    const th = $('preview-head-row').children[i];
    const sticky = $('preview-head-row').children[0]?.offsetWidth || 0;
    wrap.scrollTo({ left: Math.max(0, th.offsetLeft - sticky - 24), behavior: 'smooth' });
  }
}

function cell(value) {
  const text = value == null ? '' : String(value);
  if (/^https?:\/\/\S+$/.test(text)) {
    const short = text.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    return el('a', { href: text, target: '_blank', rel: 'noopener', title: text }, el('div', { class: 'clip' }, short));
  }
  return el('div', { class: 'clip', title: text.length > 40 ? text : null }, text);
}

/** Build the grouped checkbox list for the columns this job can produce. */
function setupColumnPicker(meta, savedHidden, onChange) {
  const groups = availableGroups(meta);
  hiddenColumns = new Set(savedHidden);
  pickerFields = groups.flatMap((g) => g.fields);
  const fieldBoxes = new Map();
  const groupBoxes = [];

  const sync = () => {
    for (const [f, box] of fieldBoxes) box.checked = !hiddenColumns.has(f);
    for (const { box, fields, count } of groupBoxes) {
      const on = fields.filter((f) => !hiddenColumns.has(f)).length;
      box.checked = on === fields.length;
      box.indeterminate = on > 0 && on < fields.length;
      count.textContent = `${on}/${fields.length}`;
    }
    $('columns-count').textContent = `${selectedCount()} of ${pickerFields.length} selected`;
  };
  const changed = (before) => {
    sync();
    // Keep names from other jobs' groups too, so they aren't reset
    saveSettings({ columnPrefs: { hidden: [...hiddenColumns] } }).catch((e) => console.error(e));
    // Columns that were just switched on, in table order
    onChange(before ? pickerFields.filter((f) => before.has(f) && !hiddenColumns.has(f)) : []);
  };
  const setFields = (fields, on) =>
    fields.forEach((f) => (on ? hiddenColumns.delete(f) : hiddenColumns.add(f)));

  $('column-groups').replaceChildren(
    ...groups.map((g) => {
      const count = el('span', { class: 'muted' });
      const groupBox = el('input', {
        type: 'checkbox',
        onchange: (e) => {
          const before = new Set(hiddenColumns);
          setFields(g.fields, e.target.checked);
          changed(before);
        },
      });
      groupBoxes.push({ box: groupBox, fields: g.fields, count });
      return el(
        'div',
        { class: 'col-group' },
        el('label', { class: 'check col-group-head' }, groupBox, el('span', {}, g.label, ' ', count)),
        el(
          'div',
          { class: 'col-grid' },
          g.fields.map((f) => {
            const box = el('input', {
              type: 'checkbox',
              onchange: (e) => {
                const before = new Set(hiddenColumns);
                setFields([f], e.target.checked);
                changed(before);
              },
            });
            fieldBoxes.set(f, box);
            return el('label', { class: 'check' }, box, el('span', {}, f));
          })
        )
      );
    })
  );
  $('columns-recommended').onclick = () => {
    const before = new Set(hiddenColumns);
    setFields(pickerFields, true);
    setFields(DEFAULT_HIDDEN, false);
    changed(before);
  };
  $('columns-all').onclick = () => {
    const before = new Set(hiddenColumns);
    setFields(pickerFields, true);
    changed(before);
  };
  $('columns-none').onclick = () => (setFields(pickerFields, false), changed());
  $('columns').classList.remove('hidden');
  sync();
}

// ---------- "Export comments from these posts" (Posts exports only) ----------

/** Posts that a comments export would cover: the row options apply, posts without comments are skipped. */
const postsForComments = (job) =>
  applyRowOptions(job.readyRows, rowPrefs).filter((p) => p.comments > 0 && p.socialDetailUrn);

async function setupFromPosts(job) {
  const [finder, { lastForm }] = await Promise.all([getEmailFinder(), chrome.storage.local.get('lastForm')]);
  const hasKey = !!finder.apiKey;
  $('fp-profile').checked = !!lastForm?.withProfile;
  $('fp-contact').checked = !!lastForm?.withContact;
  $('fp-email').disabled = !hasKey;
  $('fp-email').checked = hasKey && !!lastForm?.withEmail;
  $('fp-email-label').classList.toggle('disabled', !hasKey);
  $('fp-email-hint').textContent = hasKey
    ? '(uses 1 Hunter credit per person)'
    : '(add an API key in the extension popup → Email finder first)';
  // Email lookup and contact info both build on profile details
  ['fp-email', 'fp-contact'].forEach((id) =>
    $(id).addEventListener('change', (e) => e.target.checked && ($('fp-profile').checked = true))
  );
  $('fp-profile').addEventListener('change', (e) => {
    if (!e.target.checked) $('fp-email').checked = $('fp-contact').checked = false;
  });

  $('fp-start').addEventListener('click', async () => {
    const posts = postsForComments(job);
    if (!posts.length) return;
    const limit = Math.min(MAX_EXPORT, Math.max(1, parseInt($('fp-limit').value, 10) || 1));
    const withEmail = $('fp-email').checked;
    const withContact = $('fp-contact').checked;
    const withProfile = $('fp-profile').checked || withEmail || withContact;
    const author = job.meta.author || {};
    const who = author.name || author.publicIdentifier || job.meta.input;
    const created = await createJob({
      id: newId(),
      type: 'comments',
      input: `${posts.length} posts by ${who}`,
      fromPosts: {
        jobId: job.meta.id,
        who: author.publicIdentifier || job.meta.profile?.publicIdentifier || '',
        url: author.url || job.meta.profile?.url || '',
      },
      sources: posts.map((p) => ({
        post: parsePostInput(p.postUrl),
        postUrl: p.postUrl,
        postText: p.text.length > 300 ? `${p.text.slice(0, 300)}…` : p.text,
        postedAt: p.postedAt,
        socialDetailUrn: p.socialDetailUrn,
        start: 0,
        total: p.comments,
        done: false,
        count: 0,
      })),
      sortOrder: $('fp-sort').value,
      limit,
      withProfile,
      withEmail,
      withContact,
    });
    chrome.tabs.create({ url: chrome.runtime.getURL(`src/dashboard/dashboard.html?job=${created.id}`) });
  });
  renderFromPosts(job);
}

function renderFromPosts(job) {
  $('from-posts').classList.toggle('hidden', job.readyRows.length === 0);
  const posts = postsForComments(job);
  const comments = posts.reduce((sum, p) => sum + p.comments, 0);
  const running = job.status === STATUS.RUNNING;
  $('fp-start').disabled = running || posts.length === 0;
  $('fp-start').textContent = posts.length
    ? `Export comments from ${posts.length} post${posts.length === 1 ? '' : 's'}`
    : 'Export comments';
  $('fp-note').textContent = running
    ? 'Available when the posts export finishes or is paused, so the two don\'t run at the same time.'
    : posts.length
      ? `About ${comments.toLocaleString()} comments in total (before the per-post limit).`
      : 'None of these posts have comments.';
}

main().catch((e) => {
  console.error(e);
  fatal(e.message);
});
