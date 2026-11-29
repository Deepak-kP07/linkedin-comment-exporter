import { ExportJob, STATUS } from './job.js';
import { getJob, getSettings, saveSettings } from '../lib/storage.js';
import { isLoggedIn } from '../lib/linkedin.js';
import {
  downloadRecords,
  availableGroups,
  resolveHidden,
  toTable,
  applyRowOptions,
  DEFAULT_HIDDEN,
} from '../lib/export.js';
import { el } from '../lib/utils.js';
import { SPLIT_EVERY } from '../lib/constants.js';

const $ = (id) => document.getElementById(id);
const PREVIEW_ROWS = 50;

// Column picker state: names that are unticked (saved in settings.columnPrefs)
let hiddenColumns = new Set();
let pickerFields = [];
const selectedCount = () => pickerFields.filter((f) => !hiddenColumns.has(f)).length;

// Row options (one row per person / leave out author / leave out replies)
const ROW_OPTIONS = ['onePerPerson', 'skipAuthor', 'skipReplies'];
let rowPrefs = {};

function fatal(msg) {
  $('fatal').textContent = msg;
  $('fatal').classList.remove('hidden');
}

const fileBase = (job, rows, part) =>
  `LI_COMMENTS_${job.meta.post?.id || job.meta.id}_${part ? `part${part}_` : ''}${rows.length}`;

async function main() {
  const jobId = new URLSearchParams(location.search).get('job');
  const meta = jobId && (await getJob(jobId));
  if (!meta) return fatal('Export not found. Start a new export from the extension popup.');

  const settings = await getSettings();
  $('format').value = settings.exportType;

  const job = new ExportJob(meta);
  await job.load();

  $('post-link').href = meta.post?.url || `https://www.linkedin.com/feed/update/urn:li:${meta.post.kind}:${meta.post.id}/`;
  $('post-link').textContent = meta.input;
  $('stat-profiles-box').classList.toggle('hidden', !meta.withProfile);
  $('stat-emails-box').classList.toggle('hidden', !(meta.withEmail || meta.withContact));
  $('stat-phones-box').classList.toggle('hidden', !meta.withContact);
  $('job').classList.remove('hidden');
  $('preview').classList.remove('hidden');
  const refresh = () => {
    render(job);
    renderPreview(job);
  };
  setupColumnPicker(meta, resolveHidden(settings.columnPrefs), refresh);
  rowPrefs = { ...settings.rowPrefs };
  for (const key of ROW_OPTIONS) {
    const box = $(`opt-${key}`);
    box.checked = !!rowPrefs[key];
    box.addEventListener('change', () => {
      rowPrefs[key] = box.checked;
      saveSettings({ rowPrefs: { ...rowPrefs } }).catch((e) => console.error(e));
      refresh();
    });
  }

  const download = (rows, part) => {
    if (!rows.length) return;
    try {
      const count = applyRowOptions(rows, rowPrefs).length;
      if (!count) return alert('No rows left to download with the current row options.');
      downloadRecords(rows, fileBase(job, { length: count }, part), $('format').value, {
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
  job.addEventListener('finished', async () => {
    const s = await getSettings();
    if (s.autoDownload && job.readyRows.length) {
      // With split download on, only the leftover rows after the last full chunk remain
      const rows = s.splitDownload ? job.readyRows.slice((job.meta.chunksDone || 0) * SPLIT_EVERY) : job.readyRows;
      if (s.splitDownload && job.meta.chunksDone) download(rows, job.meta.chunksDone + 1);
      else download(rows);
    }
  });
  job.addEventListener('chunk', async ({ detail }) => {
    const s = await getSettings();
    if (s.autoDownload && s.splitDownload) download(detail.rows, detail.part);
  });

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
  $('stat-target').textContent = job.meta.postTotal
    ? `${target.toLocaleString()}`
    : job.meta.limit.toLocaleString();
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
  document.title = `${status === STATUS.FINISHED ? '✓' : `${Math.round(pct)}%`} Exporting comments`;

  // Preview table (only re-render when something changed)
  const sig = job.rows.length * 1000 + ready.length;
  if (sig !== lastPreviewCount) {
    lastPreviewCount = sig;
    renderPreview(job);
  }
}

/** Latest rows with every selected column, built the same way as the export. */
function renderPreview(job) {
  // Row options first (over all rows, so merging sees every comment), then the latest N
  const filtered = applyRowOptions(job.rows, rowPrefs);
  const latest = filtered.slice(-PREVIEW_ROWS).reverse();
  const { fields, data } = toTable(latest, { hidden: [...hiddenColumns] });
  const noColumns = fields.length === 0;
  $('preview-empty').classList.toggle('hidden', !noColumns);
  $('preview-count').textContent = filtered.length
    ? `latest ${latest.length} of ${filtered.length.toLocaleString()} rows · ${fields.length} columns`
    : '';

  $('preview-head-row').replaceChildren(...fields.map((f) => el('th', {}, f)));
  $('rows').replaceChildren(
    ...(noColumns ? [] : data).map((row, i) =>
      el(
        'tr',
        { class: latest[i].enriched === false ? 'pending' : null },
        fields.map((f) => el('td', {}, cell(row[f])))
      )
    )
  );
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
  const changed = () => {
    sync();
    // Keep names from other jobs' groups too, so they aren't reset
    saveSettings({ columnPrefs: { hidden: [...hiddenColumns] } }).catch((e) => console.error(e));
    onChange();
  };
  const setFields = (fields, on) =>
    fields.forEach((f) => (on ? hiddenColumns.delete(f) : hiddenColumns.add(f)));

  $('column-groups').replaceChildren(
    ...groups.map((g) => {
      const count = el('span', { class: 'muted' });
      const groupBox = el('input', {
        type: 'checkbox',
        onchange: (e) => (setFields(g.fields, e.target.checked), changed()),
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
              onchange: (e) => (setFields([f], e.target.checked), changed()),
            });
            fieldBoxes.set(f, box);
            return el('label', { class: 'check' }, box, el('span', {}, f));
          })
        )
      );
    })
  );
  $('columns-recommended').onclick = () => {
    setFields(pickerFields, true);
    setFields(DEFAULT_HIDDEN, false);
    changed();
  };
  $('columns-all').onclick = () => (setFields(pickerFields, true), changed());
  $('columns-none').onclick = () => (setFields(pickerFields, false), changed());
  $('columns').classList.remove('hidden');
  sync();
}

main().catch((e) => {
  console.error(e);
  fatal(e.message);
});
