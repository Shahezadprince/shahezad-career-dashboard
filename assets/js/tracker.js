/**
 * Application tracker store.
 *
 * Records live in the browser's localStorage on this device only. The public
 * feed never carries application data. The store is created with an injected
 * storage object so it can be tested without a browser.
 */

import { PIPELINE, STORAGE_KEYS, SUBMITTED_STATUSES } from './config.js';
import { canonicalUrl, hashId, safeHttpsUrl, toIso } from './utils.js';

export const STATUS_IDS = PIPELINE.map((status) => status.id);

export const STATUS_LABELS = Object.freeze(
  Object.fromEntries(PIPELINE.map((status) => [status.id, status.label])),
);

export function statusLabel(id) {
  return STATUS_LABELS[id] || 'Saved';
}

function clean(value, max = 500) {
  return String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
}

function normalizeStatus(value) {
  return STATUS_IDS.includes(value) ? value : 'saved';
}

export function normalizeApplication(input = {}) {
  const now = new Date().toISOString();
  const role = clean(input.role, 200);
  const company = clean(input.company, 200);
  const url = safeHttpsUrl(input.url);
  const jobId = clean(input.jobId, 64);
  const companyNorm = company.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const roleNorm = role.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return {
    id: clean(input.id, 64) || hashId(`${jobId}|${canonicalUrl(url)}|${companyNorm}|${roleNorm}|${now}`),
    jobId,
    company,
    role,
    url,
    location: clean(input.location, 160),
    source: clean(input.source, 120),
    dateFound: toIso(input.dateFound) || '',
    dateApplied: toIso(input.dateApplied) || '',
    salary: clean(input.salary, 160),
    contactName: clean(input.contactName, 120),
    contactEmail: clean(input.contactEmail, 160),
    contactPhone: clean(input.contactPhone, 60),
    followUpDate: toIso(input.followUpDate) || '',
    notes: clean(input.notes, 4000),
    nextAction: clean(input.nextAction, 300),
    status: normalizeStatus(input.status),
    createdAt: toIso(input.createdAt) || now,
    updatedAt: toIso(input.updatedAt) || now,
  };
}

export function applicationIdentity(record) {
  const url = canonicalUrl(record.url);
  if (url) return `url:${url}`;
  if (record.jobId) return `job:${record.jobId}`;
  return `text:${clean(record.company, 200).toLowerCase()}|${clean(record.role, 200).toLowerCase()}`;
}

export function createTracker(storage, options = {}) {
  const key = options.key || STORAGE_KEYS.tracker;
  let writeFailing = false;

  function read() {
    const raw = storage.getItem(key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item) => item && (item.role || item.company))
        .map((item) => normalizeApplication(item));
    } catch {
      return [];
    }
  }

  function write(list) {
    try {
      storage.setItem(key, JSON.stringify(list));
      writeFailing = storage.persistent === false;
    } catch {
      writeFailing = true;
    }
    return !writeFailing;
  }

  const api = {
    get persistent() {
      return !writeFailing && storage.persistent !== false;
    },
    all() {
      return read().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    },
    get(id) {
      return read().find((item) => item.id === id) || null;
    },
    byJobId(jobId) {
      if (!jobId) return null;
      return read().find((item) => item.jobId === jobId) || null;
    },
    findByUrl(url) {
      const target = canonicalUrl(url);
      if (!target) return null;
      return read().find((item) => canonicalUrl(item.url) === target) || null;
    },
    findDuplicate(record) {
      const identity = applicationIdentity(record);
      const byId = read();
      if (record.jobId) {
        const hit = byId.find((item) => item.jobId === record.jobId);
        if (hit) return hit;
      }
      if (record.url) {
        const hit = api.findByUrl(record.url);
        if (hit) return hit;
      }
      return (
        byId.find((item) => applicationIdentity(item) === identity) ||
        byId.find(
          (item) =>
            item.company.toLowerCase() === clean(record.company, 200).toLowerCase() &&
            item.role.toLowerCase() === clean(record.role, 200).toLowerCase(),
        ) ||
        null
      );
    },
    save(input) {
      const record = normalizeApplication(input);
      if (SUBMITTED_STATUSES.includes(record.status) && !record.dateApplied) {
        record.dateApplied = new Date().toISOString();
      }
      if (!record.role && !record.company) {
        return { ok: false, error: 'Add a role or company before saving.' };
      }
      const existing = record.id ? api.get(record.id) : null;
      const duplicate = existing ? null : api.findDuplicate(record);
      if (duplicate) {
        return { ok: false, duplicate, error: 'This vacancy is already in your tracker.' };
      }
      const list = read();
      if (existing) {
        const index = list.findIndex((item) => item.id === existing.id);
        list[index] = { ...existing, ...record, createdAt: existing.createdAt, updatedAt: new Date().toISOString() };
        write(list);
        return { ok: true, application: list[index] };
      }
      const created = { ...record, updatedAt: new Date().toISOString() };
      list.push(created);
      write(list);
      return { ok: true, application: created };
    },
    addFromJob(job, overrides = {}) {
      const existing =
        (job.id && api.byJobId(job.id)) || api.findByUrl(job.url) || null;
      if (existing) {
        return { ok: false, duplicate: existing, error: 'This vacancy is already in your tracker.' };
      }
      return api.save({
        jobId: job.id,
        company: job.company,
        role: job.title,
        url: job.url,
        location: job.location,
        source: job.source,
        dateFound: new Date().toISOString(),
        salary: job.salary.disclosed ? job.salaryText : 'Not disclosed',
        status: overrides.status || 'saved',
        nextAction: overrides.nextAction || '',
        ...overrides,
      });
    },
    setStatus(id, status, patch = {}) {
      const list = read();
      const index = list.findIndex((item) => item.id === id);
      if (index === -1) return { ok: false, error: 'Application not found.' };
      const next = normalizeApplication({
        ...list[index],
        ...patch,
        status,
        id: list[index].id,
        createdAt: list[index].createdAt,
        updatedAt: new Date().toISOString(),
      });
      if (SUBMITTED_STATUSES.includes(next.status) && !next.dateApplied) {
        next.dateApplied = new Date().toISOString();
      }
      list[index] = next;
      write(list);
      return { ok: true, application: next };
    },
    remove(id) {
      const list = read();
      const next = list.filter((item) => item.id !== id);
      if (next.length === list.length) return { ok: false, error: 'Application not found.' };
      write(next);
      return { ok: true };
    },
    counts() {
      const list = read();
      const byStatus = Object.fromEntries(STATUS_IDS.map((id) => [id, 0]));
      for (const item of list) byStatus[item.status] = (byStatus[item.status] || 0) + 1;
      return {
        total: list.length,
        byStatus,
        saved: byStatus.saved,
        submitted: list.filter((item) => SUBMITTED_STATUSES.includes(item.status)).length,
        responses: list.filter((item) =>
          ['recruiter_contacted', 'interview', 'offer'].includes(item.status),
        ).length,
        interviews: list.filter((item) => ['interview', 'offer'].includes(item.status)).length,
        offers: byStatus.offer,
        followUps: list.filter(
          (item) =>
            item.followUpDate &&
            !['rejected', 'closed'].includes(item.status) &&
            new Date(item.followUpDate).getTime() <= Date.now(),
        ).length,
      };
    },
    statusMap() {
      return new Map(read().map((item) => [item.jobId || item.id, item.status]));
    },
    exportJson() {
      return JSON.stringify(
        { schema: 2, exportedAt: new Date().toISOString(), applications: read() },
        null,
        2,
      );
    },
    importJson(textValue, { merge = true } = {}) {
      let parsed;
      try {
        parsed = JSON.parse(textValue);
      } catch {
        return { ok: false, error: 'That file is not valid JSON.' };
      }
      const incoming = Array.isArray(parsed) ? parsed : parsed?.applications;
      if (!Array.isArray(incoming)) {
        return { ok: false, error: 'No applications array found in that file.' };
      }
      const current = merge ? read() : [];
      const existing = new Set(current.map((item) => applicationIdentity(item)));
      let imported = 0;
      let skipped = 0;
      let invalid = 0;
      for (const item of incoming) {
        const record = normalizeApplication(item || {});
        if (!record.role && !record.company) {
          invalid += 1;
          continue;
        }
        const identity = applicationIdentity(record);
        if (existing.has(identity)) {
          skipped += 1;
          continue;
        }
        existing.add(identity);
        current.push(record);
        imported += 1;
      }
      write(current);
      return { ok: true, imported, skipped, invalid, total: current.length };
    },
  };
  return api;
}
