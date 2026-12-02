/**
 * Filter state and matching. Filters are applied only when the user presses
 * "Apply filters"; while editing, the draft state is kept separate so results
 * never change underneath a half-finished selection.
 */

import { PAGE_SIZE } from './config.js';
import { toNumber } from './utils.js';

export const DATE_OPTIONS = Object.freeze([
  { value: 'all', label: 'All dates' },
  { value: '1', label: 'Last 24 hours' },
  { value: '7', label: 'Last 7 days' },
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom date range' },
]);

export const DEFAULT_FILTERS = Object.freeze({
  q: '',
  track: 'all',
  company: '',
  location: '',
  source: '',
  workMode: '',
  employmentType: '',
  level: '',
  fit: 'all',
  eligibility: 'all',
  status: 'all',
  dateRange: '30',
  dateFrom: '',
  dateTo: '',
  salaryMin: '',
  salaryMax: '',
  includeUndisclosedSalary: true,
  includeUndated: true,
  includeDismissed: false,
  sort: 'newest',
});

const BOOLEAN_KEYS = ['includeUndisclosedSalary', 'includeUndated', 'includeDismissed'];
const ENUM_FIELDS = {
  track: ['all', 'india', 'international', 'unclassified'],
  fit: ['all', 'strong', 'possible', 'outside', 'unscored'],
  eligibility: ['all', 'eligible', 'india-based', 'unverified', 'ineligible'],
  sort: ['newest', 'oldest', 'fit', 'company'],
};
const DATE_VALUES = DATE_OPTIONS.map((option) => option.value);

export function normalizeFilters(input = {}) {
  const filters = { ...DEFAULT_FILTERS };
  for (const key of Object.keys(DEFAULT_FILTERS)) {
    if (!(key in input)) continue;
    const value = input[key];
    if (BOOLEAN_KEYS.includes(key)) {
      filters[key] = value === true || value === 'true';
      continue;
    }
    filters[key] = value === null || value === undefined ? '' : String(value);
  }
  if (!ENUM_FIELDS.track.includes(filters.track)) filters.track = 'all';
  if (!ENUM_FIELDS.fit.includes(filters.fit)) filters.fit = 'all';
  if (!ENUM_FIELDS.eligibility.includes(filters.eligibility)) filters.eligibility = 'all';
  if (!ENUM_FIELDS.sort.includes(filters.sort)) filters.sort = 'newest';
  if (!DATE_VALUES.includes(filters.dateRange)) filters.dateRange = '30';
  for (const key of ['salaryMin', 'salaryMax']) {
    const number = toNumber(filters[key]);
    filters[key] = number === null ? '' : String(number);
  }
  return filters;
}

export function isDateRangeActive(filters) {
  const normalized = normalizeFilters(filters);
  if (normalized.dateRange === 'all') return false;
  if (normalized.dateRange === 'custom') return Boolean(normalized.dateFrom || normalized.dateTo);
  return true;
}

export function dateWindow(filters, now = new Date()) {
  const normalized = normalizeFilters(filters);
  const { dateRange } = normalized;
  if (dateRange === 'all') return { from: null, to: null };
  if (dateRange === 'custom') {
    const from = normalized.dateFrom ? new Date(`${normalized.dateFrom}T00:00:00`) : null;
    const to = normalized.dateTo ? new Date(`${normalized.dateTo}T23:59:59.999`) : null;
    if (from && Number.isNaN(from.getTime())) return { from: null, to: null };
    if (to && Number.isNaN(to.getTime())) return { from: null, to: null };
    return { from, to };
  }
  const days = Number(dateRange);
  if (!Number.isFinite(days) || days <= 0) return { from: null, to: null };
  return { from: new Date(now.getTime() - days * 86_400_000), to: now };
}

function searchBlob(job) {
  return [job.title, job.company, job.location, job.source, job.workMode, job.employmentType, job.level]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

function salaryMatches(job, filters) {
  const min = toNumber(filters.salaryMin);
  const max = toNumber(filters.salaryMax);
  if (min === null && max === null) return { ok: true };
  if (!job.salary.disclosed || job.salary.min === null) {
    return { ok: filters.includeUndisclosedSalary, stage: filters.includeUndisclosedSalary ? null : 'salary' };
  }
  const low = min ?? 0;
  const high = max ?? Number.MAX_SAFE_INTEGER;
  const overlaps = job.salary.max >= low && job.salary.min <= high;
  return { ok: overlaps, stage: overlaps ? null : 'salary' };
}

/**
 * Evaluate one vacancy. Returns null when it passes, or the name of the first
 * stage that rejected it. Stage names feed the "records hidden by X" notices so
 * a filter never silently hides records.
 */
export function matchStages(job, filters, context = {}) {
  const f = normalizeFilters(filters);
  const statusOf = context.statusOf || (() => null);
  const dismissed = context.dismissed || new Set();
  const now = context.now instanceof Date ? context.now : new Date();

  if (!f.includeDismissed && dismissed.has(job.id)) return 'dismissed';
  if (f.track !== 'all' && job.track !== f.track) return 'track';
  if (f.q) {
    const needle = f.q.toLowerCase().trim();
    const haystack = searchBlob(job);
    if (needle && !haystack.includes(needle)) {
      // Allow all words to match in any order.
      const words = needle.split(/\s+/).filter(Boolean);
      if (!words.every((word) => haystack.includes(word))) return 'query';
    }
  }
  if (f.company && job.company !== f.company) return 'company';
  if (f.location && job.location !== f.location) return 'location';
  if (f.source && job.source !== f.source) return 'source';
  if (f.workMode && job.workMode !== f.workMode) return 'workMode';
  if (f.employmentType && job.employmentType !== f.employmentType) return 'employmentType';
  if (f.level && job.level !== f.level) return 'level';
  if (f.fit !== 'all' && job.fit !== f.fit) return 'fit';
  if (f.eligibility !== 'all' && job.eligibility !== f.eligibility) return 'eligibility';

  const salary = salaryMatches(job, f);
  if (!salary.ok) return salary.stage || 'salary';

  if (f.status !== 'all') {
    const status = statusOf(job) || 'untracked';
    if (f.status === 'untracked' ? status !== 'untracked' : status !== f.status) return 'status';
  }

  if (isDateRangeActive(f)) {
    const { from, to } = dateWindow(f, now);
    if (from || to) {
      if (!job.postedAt) {
        if (!f.includeUndated) return 'date';
      } else {
        const posted = new Date(job.postedAt).getTime();
        if ((from && posted < from.getTime()) || (to && posted > to.getTime())) return 'date';
      }
    }
  }
  return null;
}

export function sortJobs(items, sort) {
  const byNewest = (a, b) => {
    const aTime = a.postedAt ? Date.parse(a.postedAt) : 0;
    const bTime = b.postedAt ? Date.parse(b.postedAt) : 0;
    return bTime - aTime;
  };
  const sorted = [...items];
  switch (sort) {
    case 'oldest':
      sorted.sort((a, b) => {
        const aTime = a.postedAt ? Date.parse(a.postedAt) : Number.MAX_SAFE_INTEGER;
        const bTime = b.postedAt ? Date.parse(b.postedAt) : Number.MAX_SAFE_INTEGER;
        return aTime - bTime;
      });
      break;
    case 'fit':
      sorted.sort((a, b) => b.fitScore - a.fitScore || byNewest(a, b) || a.title.localeCompare(b.title));
      break;
    case 'company':
      sorted.sort((a, b) => a.company.localeCompare(b.company) || byNewest(a, b));
      break;
    default:
      sorted.sort((a, b) => byNewest(a, b) || a.title.localeCompare(b.title));
  }
  return sorted;
}

export function filterJobs(jobs, filters, context = {}) {
  const f = normalizeFilters(filters);
  const items = [];
  const hidden = {};
  for (const job of jobs) {
    const stage = matchStages(job, f, context);
    if (stage) {
      hidden[stage] = (hidden[stage] || 0) + 1;
      continue;
    }
    items.push(job);
  }
  return {
    items: sortJobs(items, f.sort),
    total: items.length,
    hidden,
    pageSize: PAGE_SIZE,
  };
}

export function filterReview(review, { q = '', source = '', includeLowSignal = false } = {}) {
  const needle = q.toLowerCase().trim();
  const words = needle.split(/\s+/).filter(Boolean);
  return review.filter((record) => {
    if (!includeLowSignal && !record.jobLike) return false;
    if (source && record.source !== source) return false;
    if (words.length) {
      const haystack = searchBlob(record);
      if (!words.every((word) => haystack.includes(word))) return false;
    }
    return true;
  });
}

export function activeFilterCount(filters) {
  const f = normalizeFilters(filters);
  let count = 0;
  const textKeys = ['q', 'company', 'location', 'source', 'workMode', 'employmentType', 'level', 'salaryMin', 'salaryMax', 'dateFrom', 'dateTo'];
  for (const key of textKeys) if (String(f[key]).trim()) count += 1;
  if (f.track !== DEFAULT_FILTERS.track) count += 1;
  if (f.fit !== DEFAULT_FILTERS.fit) count += 1;
  if (f.eligibility !== DEFAULT_FILTERS.eligibility) count += 1;
  if (f.status !== DEFAULT_FILTERS.status) count += 1;
  if (f.dateRange !== DEFAULT_FILTERS.dateRange) count += 1;
  if (!f.includeUndisclosedSalary) count += 1;
  if (!f.includeUndated) count += 1;
  if (f.includeDismissed) count += 1;
  return count;
}

export function filtersEqual(a, b) {
  const left = normalizeFilters(a);
  const right = normalizeFilters(b);
  return Object.keys(DEFAULT_FILTERS).every((key) => String(left[key]) === String(right[key]));
}

export function distinctValues(items, key) {
  return [...new Set(items.map((item) => item[key]).filter(Boolean))].sort((a, b) =>
    String(a).localeCompare(String(b)),
  );
}
