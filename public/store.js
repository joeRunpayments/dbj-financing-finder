// Saves an applicant's progress on their own phone, so a half-filled form is
// still there when they come back. Ruled 2026-12-02: no account before an
// application is submitted.
//
// 1. Kept in this browser's own storage (IndexedDB). Nothing is sent anywhere.
// 2. Deleted once older than KEEP_DAYS days: the page checks every time it
//    opens and deletes anything expired (a web page cannot act while closed).
// 3. Cleared by "Clear from this phone" and by "Start again".
// 4. Checked again on the way back in, like a case file from outside.
//
// Every storage call can fail (a private window, storage turned off, a full
// disk). The page then works exactly as before, just without saving.

import { attachmentProblem } from './case.js';

export const KEEP_DAYS = 30;
const DB = 'financing-finder';
const STORE = 'progress';
const KEY = 'current';

// ---------- pure parts (tested in Node) ----------

export function isExpired(savedAt, now = new Date(), days = KEEP_DAYS) {
  const t = Date.parse(savedAt);
  return !Number.isFinite(t) || now.getTime() - t > days * 24 * 60 * 60 * 1000;
}

export function snapshot(state, now = new Date()) {
  return {
    v: 1,
    savedAt: now.toISOString(),
    step: state.step,
    answers: state.answers,
    attachments: state.attachments,
    lastCaseCode: state.lastCaseCode || null,
    sentSignature: state.sentSignature || null,
    provenance: state.provenance || {},
  };
}

// What comes back from storage, checked and trimmed to what the page uses;
// null when there is nothing worth resuming.
export function restore(saved, rules, now = new Date()) {
  if (!saved || saved.v !== 1 || isExpired(saved.savedAt, now)) return null;
  const questionIds = new Set(rules.questions.map((q) => q.id));
  const answers = {};
  for (const [k, v] of Object.entries(saved.answers || {})) {
    const q = rules.questions.find((x) => x.id === k);
    if (!questionIds.has(k)) continue;
    const allowed = new Set(q.options.map((o) => o.value));
    if (q.type === 'multi') answers[k] = (Array.isArray(v) ? v : []).filter((x) => allowed.has(x));
    else if (allowed.has(v)) answers[k] = v;
  }
  const attachments = (Array.isArray(saved.attachments) ? saved.attachments : [])
    .filter((a) => !attachmentProblem(a, rules));
  if (!Object.keys(answers).length && !attachments.length) return null;
  const max = rules.questions.length;
  const step = Number.isInteger(saved.step) ? Math.min(Math.max(saved.step, 0), max) : 0;
  const code = typeof saved.lastCaseCode === 'string' && /^FF-[A-Z2-9]{6}$/.test(saved.lastCaseCode) ? saved.lastCaseCode : null;
  const provenance = {};
  for (const [k, v] of Object.entries(saved.provenance || {})) if (answers[k] !== undefined && (v === 'ai-kept' || v === 'ai-changed')) provenance[k] = v;
  return { savedAt: saved.savedAt, step, answers, attachments, provenance, lastCaseCode: code, sentSignature: code && typeof saved.sentSignature === 'string' ? saved.sentSignature : null };
}

export function savedAgo(savedAt, now = new Date()) {
  const mins = Math.round((now.getTime() - Date.parse(savedAt)) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

// ---------- browser storage ----------

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function load() {
  try { return await run('readonly', (s) => s.get(KEY)); } catch { return null; }
}

export async function save(data) {
  try { await run('readwrite', (s) => s.put(data, KEY)); return true; } catch { return false; }
}

// Removes everything this page kept on the phone.
export async function clear() {
  try { await run('readwrite', (s) => s.delete(KEY)); } catch { /* nothing kept */ }
  try { indexedDB.deleteDatabase(DB); } catch { /* storage unavailable */ }
}
