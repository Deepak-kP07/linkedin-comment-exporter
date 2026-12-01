// chrome.storage.local wrappers: settings, email-finder config and export history.
//
// Layout:
//   settings          → DEFAULT_SETTINGS shape
//   emailFinder       → DEFAULT_EMAIL_FINDER shape
//   jobs              → [job meta, newest first]   (max HISTORY_LIMIT)
//   rows:<jobId>      → [records]

import { DEFAULT_SETTINGS, DEFAULT_EMAIL_FINDER, HISTORY_LIMIT } from './constants.js';

const local = chrome.storage.local;

// ---------- settings ----------

export async function getSettings() {
  const { settings } = await local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

export async function saveSettings(patch) {
  const next = { ...(await getSettings()), ...patch };
  await local.set({ settings: next });
  return next;
}

export async function getEmailFinder() {
  const { emailFinder } = await local.get('emailFinder');
  return { ...DEFAULT_EMAIL_FINDER, ...(emailFinder || {}) };
}

export async function saveEmailFinder(patch) {
  const next = { ...(await getEmailFinder()), ...patch };
  await local.set({ emailFinder: next });
  return next;
}

// ---------- history ----------

const rowsKey = (id) => `rows:${id}`;
const rawKey = (id) => `raw:${id}`; // first raw LinkedIn response of a posts export, for troubleshooting

export async function saveRaw(id, json) {
  await local.set({ [rawKey(id)]: json });
}

export async function getRaw(id) {
  const key = rawKey(id);
  return (await local.get(key))[key] || null;
}

export async function listJobs() {
  const { jobs } = await local.get('jobs');
  return jobs || [];
}

export async function getJob(id) {
  return (await listJobs()).find((j) => j.id === id) || null;
}

/** Create a job and trim old ones beyond HISTORY_LIMIT. */
export async function createJob(meta) {
  const jobs = await listJobs();
  const job = {
    createdAt: new Date().toISOString(),
    total: 0,
    finished: false,
    start: 0,
    ...meta,
  };
  jobs.unshift(job);
  const removed = jobs.splice(HISTORY_LIMIT);
  await local.set({ jobs, [rowsKey(job.id)]: [] });
  if (removed.length) await local.remove(removed.flatMap((j) => [rowsKey(j.id), rawKey(j.id)]));
  return job;
}

export async function updateJob(id, patch) {
  const jobs = await listJobs();
  const i = jobs.findIndex((j) => j.id === id);
  if (i === -1) return null;
  jobs[i] = { ...jobs[i], ...patch };
  await local.set({ jobs });
  return jobs[i];
}

export async function getRows(id) {
  const key = rowsKey(id);
  return (await local.get(key))[key] || [];
}

/** Save the full row list and job progress in one write. */
export async function saveProgress(id, rows, patch = {}) {
  const jobs = await listJobs();
  const i = jobs.findIndex((j) => j.id === id);
  if (i !== -1) jobs[i] = { ...jobs[i], ...patch, total: rows.length };
  await local.set({ jobs, [rowsKey(id)]: rows });
}

export async function deleteJob(id) {
  const jobs = (await listJobs()).filter((j) => j.id !== id);
  await local.set({ jobs });
  await local.remove([rowsKey(id), rawKey(id)]);
}

export async function clearJobs() {
  const jobs = await listJobs();
  await local.remove(['jobs', ...jobs.flatMap((j) => [rowsKey(j.id), rawKey(j.id)])]);
}
