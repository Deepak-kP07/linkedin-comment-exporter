import { DEFAULT_SETTINGS, MAX_EXPORT, MAX_POSTS } from '../lib/constants.js';
import { parsePostInput } from '../lib/postUrl.js';
import { parseProfileInput, isProfilePage } from '../lib/profileUrl.js';
import { isLoggedIn } from '../lib/linkedin.js';
import { testHunterKey } from '../lib/emailFinder.js';
import { downloadRecords, resolveHidden, applyRowOptions, exportFileBase } from '../lib/export.js';
import {
  getSettings,
  saveSettings,
  getEmailFinder,
  saveEmailFinder,
  createJob,
  listJobs,
  getRows,
  deleteJob,
  clearJobs,
} from '../lib/storage.js';
import { el, newId, formatDate } from '../lib/utils.js';

const $ = (id) => document.getElementById(id);
const dashboardUrl = (jobId) => chrome.runtime.getURL(`src/dashboard/dashboard.html?job=${jobId}`);

// ---------- tabs ----------

document.querySelectorAll('.tabs button').forEach((btn) =>
  btn.addEventListener('click', () => showTab(btn.dataset.tab))
);

function showTab(name) {
  document.querySelectorAll('.tabs button').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === name)
  );
  document.querySelectorAll('.tab').forEach((s) =>
    s.classList.toggle('hidden', s.id !== `tab-${name}`)
  );
  if (name === 'history') renderHistory();
}

// ---------- export tab ----------

const urlInput = $('post-url');
const limitInput = $('limit');
const limitRange = $('limit-range');

function validate() {
  const value = urlInput.value.trim();
  const parsed = parsePostInput(value);
  $('url-error').textContent = value && !parsed.ok ? parsed.error : '';
  $('url-error').classList.toggle('hidden', !value || parsed.ok);
  $('start').disabled = !parsed.ok || !(Number(limitInput.value) > 0);
  return parsed;
}

urlInput.addEventListener('input', validate);
limitRange.addEventListener('input', () => {
  limitInput.value = limitRange.value;
  validate();
});
limitInput.addEventListener('input', () => {
  limitRange.value = limitInput.value;
  validate();
});

// Email lookup and contact info both build on profile details
['with-email', 'with-contact'].forEach((id) =>
  $(id).addEventListener('change', (e) => {
    if (e.target.checked) $('with-profile').checked = true;
  })
);
$('with-profile').addEventListener('change', (e) => {
  if (!e.target.checked) $('with-email').checked = $('with-contact').checked = false;
});

// ---------- comments / posts switch ----------

const modeOf = () => document.querySelector('input[name="mode"]:checked').value;

function setMode(mode) {
  document.querySelector(`input[name="mode"][value="${mode}"]`).checked = true;
  $('comments-fields').classList.toggle('hidden', mode !== 'comments');
  $('posts-fields').classList.toggle('hidden', mode !== 'posts');
}

document.querySelectorAll('input[name="mode"]').forEach((r) =>
  r.addEventListener('change', () => {
    setMode(modeOf());
    chrome.storage.local.get('lastForm').then(({ lastForm }) =>
      chrome.storage.local.set({ lastForm: { ...(lastForm || {}), mode: modeOf() } })
    );
  })
);

// ---------- posts mode ----------

const profileInput = $('profile-url');
const postsLimitInput = $('posts-limit');
const postsLimitRange = $('posts-limit-range');

function validateProfile() {
  const value = profileInput.value.trim();
  const parsed = parseProfileInput(value);
  $('profile-error').textContent = value && !parsed.ok ? parsed.error : '';
  $('profile-error').classList.toggle('hidden', !value || parsed.ok);
  $('start-posts').disabled = !parsed.ok || !(Number(postsLimitInput.value) > 0);
  return parsed;
}

profileInput.addEventListener('input', validateProfile);
postsLimitRange.addEventListener('input', () => {
  postsLimitInput.value = postsLimitRange.value;
  validateProfile();
});
postsLimitInput.addEventListener('input', () => {
  postsLimitRange.value = postsLimitInput.value;
  validateProfile();
});

$('start-posts').addEventListener('click', async () => {
  const profile = validateProfile();
  if (!profile.ok) return;
  const limit = Math.min(MAX_POSTS, Math.max(1, parseInt(postsLimitInput.value, 10) || 1));
  const job = await createJob({
    id: newId(),
    type: 'posts',
    input: profileInput.value.trim(),
    profile,
    limit,
  });
  const { lastForm } = await chrome.storage.local.get('lastForm');
  await chrome.storage.local.set({ lastForm: { ...(lastForm || {}), mode: 'posts', postsLimit: limit } });
  chrome.tabs.create({ url: dashboardUrl(job.id) });
  window.close();
});

// ---------- comments mode ----------

$('start').addEventListener('click', async () => {
  const post = validate();
  if (!post.ok) return;
  const limit = Math.min(MAX_EXPORT, Math.max(1, parseInt(limitInput.value, 10) || 1));
  const withEmail = $('with-email').checked;
  const withContact = $('with-contact').checked;
  const job = await createJob({
    id: newId(),
    input: urlInput.value.trim(),
    post,
    sortOrder: document.querySelector('input[name="sort"]:checked').value,
    limit,
    withProfile: $('with-profile').checked || withEmail || withContact,
    withEmail,
    withContact,
  });
  const { lastForm } = await chrome.storage.local.get('lastForm');
  await chrome.storage.local.set({
    lastForm: { ...(lastForm || {}), mode: 'comments', withProfile: $('with-profile').checked, withEmail, withContact, limit },
  });
  chrome.tabs.create({ url: dashboardUrl(job.id) });
  window.close();
});

async function initExportTab() {
  const [loggedIn, finder, { lastForm }, [tab]] = await Promise.all([
    isLoggedIn(),
    getEmailFinder(),
    chrome.storage.local.get('lastForm'),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  $('login-warning').classList.toggle('hidden', loggedIn);

  // Pre-fill from the active tab: a post → Comments mode, a profile → Posts mode
  const onPost = tab?.url && parsePostInput(tab.url).ok && /\/(posts|feed\/update)\//.test(tab.url);
  const onProfile = tab?.url && isProfilePage(tab.url) && parseProfileInput(tab.url).ok;
  if (onPost) urlInput.value = tab.url.split('?')[0];
  if (onProfile) profileInput.value = parseProfileInput(tab.url).url;
  setMode(onPost ? 'comments' : onProfile ? 'posts' : lastForm?.mode === 'posts' ? 'posts' : 'comments');

  if (lastForm) {
    $('with-profile').checked = !!lastForm.withProfile;
    $('with-contact').checked = !!lastForm.withContact;
    limitInput.value = limitRange.value = lastForm.limit || 2500;
    postsLimitInput.value = postsLimitRange.value = lastForm.postsLimit || 50;
  }

  const hasKey = !!finder.apiKey;
  $('with-email').disabled = !hasKey;
  $('with-email-label').classList.toggle('disabled', !hasKey);
  $('with-email').checked = hasKey && !!lastForm?.withEmail;
  $('email-hint').replaceChildren(
    hasKey
      ? '(uses 1 Hunter credit per person)'
      : el('span', {}, '(', el('a', { href: '#', onclick: (e) => (e.preventDefault(), showTab('email')) }, 'add an API key'), ' first)')
  );
  validate();
  validateProfile();
}

// ---------- history tab ----------

async function renderHistory() {
  const jobs = await listJobs();
  $('history-empty').classList.toggle('hidden', jobs.length > 0);
  $('clear-history').classList.toggle('hidden', jobs.length === 0);
  $('history-list').replaceChildren(
    ...jobs.map((job) => {
      const status = job.finished
        ? el('span', { class: 'pill done' }, 'Done')
        : el('span', { class: 'pill' }, 'Unfinished');
      const extras = [job.withProfile && 'profiles', job.withContact && 'contacts', job.withEmail && 'emails'].filter(Boolean);
      const kind = job.type === 'posts' ? 'posts' : job.fromPosts ? `comments on ${job.sources?.length || 0} posts` : 'comments';
      return el(
        'div',
        { class: 'job' },
        el('div', { class: 'job-title', title: job.input }, job.input),
        el(
          'div',
          { class: 'job-meta' },
          `${formatDate(job.createdAt)} · ${kind} · ${job.total} rows`,
          extras.length ? ` · with ${extras.join(' & ')}` : '',
          ' ',
          status
        ),
        el(
          'div',
          { class: 'job-actions' },
          el('button', { class: 'small', disabled: !job.total, onclick: () => downloadJob(job) }, 'Download'),
          el(
            'button',
            { class: 'small', onclick: () => chrome.tabs.create({ url: dashboardUrl(job.id) }) },
            job.finished ? 'Open' : 'Resume'
          ),
          el('span', { class: 'grow' }),
          el(
            'button',
            {
              class: 'link danger',
              onclick: async () => {
                if (confirm('Delete this export?')) {
                  await deleteJob(job.id);
                  renderHistory();
                }
              },
            },
            'Delete'
          )
        )
      );
    })
  );
}

async function downloadJob(job) {
  const [rows, settings] = await Promise.all([getRows(job.id), getSettings()]);
  const ready = job.withProfile || job.withEmail || job.withContact ? rows.filter((r) => r.enriched) : rows;
  if (!ready.length) return alert('No completed rows to download yet.');
  const count = applyRowOptions(ready, settings.rowPrefs).length;
  if (!count) return alert('No rows left to download with the current row options.');
  try {
    downloadRecords(ready, exportFileBase(job, count), settings.exportType, {
      hidden: resolveHidden(settings.columnPrefs),
      rows: settings.rowPrefs,
    });
  } catch (e) {
    alert(e.message);
  }
}

$('clear-history').addEventListener('click', async () => {
  if (confirm('Delete all export history?')) {
    await clearJobs();
    renderHistory();
  }
});

// ---------- settings tab ----------

const NUM_FIELDS = ['delayMin', 'delayMax', 'pauseEvery', 'pauseMinutes'];
const TEXT_FIELDS = ['commentsQueryId', 'profileDecoration'];
const BOOL_FIELDS = ['autoDownload', 'splitDownload'];

async function initSettingsTab() {
  const s = await getSettings();
  document.querySelector(`input[name="exportType"][value="${s.exportType}"]`).checked = true;
  NUM_FIELDS.forEach((k) => ($(k).value = s[k]));
  TEXT_FIELDS.forEach((k) => ($(k).value = s[k]));
  BOOL_FIELDS.forEach((k) => ($(k).checked = s[k]));
  $('splitDownload').disabled = !s.autoDownload;
}

let savedTimer;
async function persistSettings() {
  let delayMin = Math.max(1, Number($('delayMin').value) || 1);
  let delayMax = Math.max(1, Number($('delayMax').value) || 1);
  if (delayMax < delayMin) [delayMin, delayMax] = [delayMax, delayMin];
  const patch = {
    exportType: document.querySelector('input[name="exportType"]:checked')?.value || 'csv',
    delayMin,
    delayMax,
    pauseEvery: Math.max(0, parseInt($('pauseEvery').value, 10) || 0),
    pauseMinutes: Math.max(0, Number($('pauseMinutes').value) || 0),
    commentsQueryId: $('commentsQueryId').value.trim() || DEFAULT_SETTINGS.commentsQueryId,
    profileDecoration: $('profileDecoration').value.trim() || DEFAULT_SETTINGS.profileDecoration,
    autoDownload: $('autoDownload').checked,
    splitDownload: $('autoDownload').checked && $('splitDownload').checked,
  };
  await saveSettings(patch);
  $('splitDownload').disabled = !patch.autoDownload;
  $('settings-saved').classList.remove('hidden');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => $('settings-saved').classList.add('hidden'), 1200);
}

$('tab-settings').addEventListener('change', persistSettings);
$('reset-advanced').addEventListener('click', async () => {
  $('commentsQueryId').value = DEFAULT_SETTINGS.commentsQueryId;
  $('profileDecoration').value = DEFAULT_SETTINGS.profileDecoration;
  await persistSettings();
});

// ---------- email finder tab ----------

async function initEmailTab() {
  const f = await getEmailFinder();
  $('hunter-key').value = f.apiKey;
  $('email-delay').value = f.delaySeconds;
  $('hunter-remove').classList.toggle('hidden', !f.apiKey);
  $('hunter-status').textContent = f.apiKey ? 'API key saved.' : 'No API key saved.';
}

$('hunter-save').addEventListener('click', async () => {
  const key = $('hunter-key').value.trim();
  const status = $('hunter-status');
  if (!key) return (status.textContent = 'Enter an API key first.');
  status.textContent = 'Checking…';
  try {
    const info = await testHunterKey(key);
    await saveEmailFinder({ apiKey: key });
    status.textContent = `✓ Saved — ${info}`;
    $('hunter-remove').classList.remove('hidden');
    initExportTab();
  } catch (e) {
    status.textContent = `✗ ${e.message}`;
  }
});

$('email-delay').addEventListener('change', async (e) => {
  await saveEmailFinder({ delaySeconds: Math.max(0, Number(e.target.value) || 0) });
});

$('hunter-remove').addEventListener('click', async () => {
  await saveEmailFinder({ apiKey: '' });
  await initEmailTab();
  initExportTab();
});

// ---------- boot ----------

initExportTab();
initSettingsTab();
initEmailTab();
