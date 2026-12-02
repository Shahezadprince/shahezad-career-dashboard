import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeFeed } from '../assets/js/feed.js';
import {
  DEFAULT_FILTERS,
  activeFilterCount,
  dateWindow,
  filterJobs,
  filterReview,
  filtersEqual,
  normalizeFilters,
} from '../assets/js/filters.js';

const NOW = new Date('2026-12-02T12:00:00Z');

function rawJob(overrides = {}) {
  return {
    title: 'IT Support Engineer',
    company: 'Acme',
    location: 'Pune',
    url: 'https://jobs.example.com/1',
    source_job_url: 'https://jobs.example.com/1',
    source: 'Naukri',
    published_utc: '2026-11-28T00:00:00Z',
    source_updated_utc: '2026-11-28T00:00:00Z',
    posting_date_evidence: 'Employer posted 2026-11-28',
    fit_score: 85,
    salary_evidence: '₹9–12 LPA',
    employment_type: 'Full Time',
    job_level: 'Mid-level',
    work_mode: 'On-site',
    fit_status: 'Strong match',
    ...overrides,
  };
}

function buildJobs() {
  const feed = normalizeFeed(
    {
      generated_at: '2026-12-02T06:00:00Z',
      jobs: [
        rawJob({ url: 'https://jobs.example.com/recent' }),
        rawJob({
          url: 'https://jobs.example.com/old',
          title: 'Desktop Support Engineer',
          published_utc: '2026-09-01T00:00:00Z',
          source_updated_utc: '2026-09-01T00:00:00Z',
          posting_date_evidence: 'Aggregator updated 2026-09-01',
          fit_status: 'Possible match',
          fit_score: 62,
        }),
        rawJob({
          url: 'https://jobs.example.com/undated',
          title: 'Service Desk Analyst',
          company: 'Globex',
          published_utc: '',
          source_updated_utc: '',
          posting_date_evidence: '',
          salary_evidence: 'Not disclosed / unverified',
          location: 'Remote — international employer unverified (India eligibility checked)',
          work_mode: 'Remote',
          fit_status: 'Outside current role preferences',
          fit_score: 25,
        }),
      ],
      observations: [],
    },
    { now: NOW },
  );
  return feed.jobs;
}

const ctx = (extra = {}) => ({ statusOf: () => null, dismissed: new Set(), now: NOW, ...extra });

test('default 30-day window excludes older records but keeps undated ones', () => {
  const jobs = buildJobs();
  const result = filterJobs(jobs, DEFAULT_FILTERS, ctx());
  assert.equal(result.total, 2);
  assert.equal(result.hidden.date, 1);
  assert.deepEqual(
    result.items.map((job) => job.title).sort(),
    ['IT Support Engineer', 'Service Desk Analyst'],
  );
});

test('undated records can be excluded explicitly and are counted', () => {
  const jobs = buildJobs();
  const result = filterJobs(jobs, { ...DEFAULT_FILTERS, includeUndated: false }, ctx());
  assert.equal(result.total, 1);
  assert.equal(result.hidden.date, 2);
});

test('all-dates filter shows every record', () => {
  const jobs = buildJobs();
  const result = filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all' }, ctx());
  assert.equal(result.total, 3);
});

test('custom date range is inclusive of both ends', () => {
  const jobs = buildJobs();
  const result = filterJobs(
    jobs,
    { ...DEFAULT_FILTERS, dateRange: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-30' },
    ctx(),
  );
  // The undated record is kept unless the user excludes undated records.
  assert.equal(result.total, 2);
  assert.ok(result.items.some((job) => job.title === 'IT Support Engineer'));
  const excluded = filterJobs(
    jobs,
    { ...DEFAULT_FILTERS, dateRange: 'custom', dateFrom: '2026-11-01', dateTo: '2026-11-30', includeUndated: false },
    ctx(),
  );
  assert.equal(excluded.total, 1);
  assert.equal(excluded.items[0].title, 'IT Support Engineer');
  const { from, to } = dateWindow({ ...DEFAULT_FILTERS, dateRange: 'custom', dateFrom: '2026-11-01' }, NOW);
  assert.equal(from.getDate(), 1);
  assert.equal(to, null);
});

test('24-hour window uses the source timestamp', () => {
  const jobs = buildJobs();
  const result = filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: '1' }, ctx());
  assert.equal(result.total, 1);
  assert.equal(result.items[0].title, 'Service Desk Analyst');
});

test('filters combine instead of replacing each other', () => {
  const jobs = buildJobs();
  const result = filterJobs(
    jobs,
    {
      ...DEFAULT_FILTERS,
      dateRange: 'all',
      q: 'desktop',
      fit: 'possible',
      source: 'Naukri',
      location: 'Pune',
      workMode: 'On-site',
    },
    ctx(),
  );
  assert.equal(result.total, 1);
  assert.equal(result.items[0].title, 'Desktop Support Engineer');
});

test('query matches all words in any order', () => {
  const jobs = buildJobs();
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', q: 'acme support' }, ctx()).total, 2);
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', q: 'globex desk' }, ctx()).total, 1);
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, q: 'nonexistent' }, ctx()).total, 0);
});

test('track filter keeps the two tracks separate', () => {
  const jobs = buildJobs();
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', track: 'india' }, ctx()).total, 2);
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', track: 'international' }, ctx()).total, 1);
});

test('application status filter uses the tracker context', () => {
  const jobs = buildJobs();
  const tracked = new Map([[jobs[0].id, 'applied']]);
  const withStatus = ctx({ statusOf: (job) => tracked.get(job.id) || null });
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, status: 'applied' }, withStatus).total, 1);
  assert.equal(filterJobs(jobs, { ...DEFAULT_FILTERS, status: 'untracked' }, withStatus).total, 1);
});

test('salary filter keeps undisclosed records unless the user says otherwise', () => {
  const jobs = buildJobs();
  const inclusive = filterJobs(jobs, { ...DEFAULT_FILTERS, salaryMin: '10' }, ctx());
  assert.equal(inclusive.total, 2); // ₹9–12 overlaps 10; undisclosed included by default
  const strict = filterJobs(
    jobs,
    { ...DEFAULT_FILTERS, salaryMin: '10', includeUndisclosedSalary: false },
    ctx(),
  );
  assert.equal(strict.total, 1);
  assert.equal(strict.items[0].title, 'IT Support Engineer');
  assert.equal(strict.hidden.salary, 1);
});

test('salary range below the record does not match', () => {
  const jobs = buildJobs();
  const result = filterJobs(jobs, { ...DEFAULT_FILTERS, salaryMin: '20', includeUndisclosedSalary: false }, ctx());
  assert.equal(result.total, 0);
});

test('dismissed records are hidden and counted, and can be revealed', () => {
  const jobs = buildJobs();
  const dismissed = new Set([jobs[0].id]);
  const hidden = filterJobs(jobs, DEFAULT_FILTERS, ctx({ dismissed }));
  assert.equal(hidden.total, 1);
  assert.equal(hidden.hidden.dismissed, 1);
  const shown = filterJobs(jobs, { ...DEFAULT_FILTERS, includeDismissed: true }, ctx({ dismissed }));
  assert.equal(shown.total, 2);
});

test('sorting by fit and company is deterministic', () => {
  const jobs = buildJobs();
  const byFit = filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', sort: 'fit' }, ctx());
  assert.equal(byFit.items[0].fitScore, 85);
  const byCompany = filterJobs(jobs, { ...DEFAULT_FILTERS, dateRange: 'all', sort: 'company' }, ctx());
  assert.equal(byCompany.items[0].company, 'Acme');
});

test('review filtering hides low-signal records and honours search and source', () => {
  const review = [
    { jobLike: true, source: 'Bing RSS', title: 'Desktop Support Engineer', company: 'X', location: 'Pune' },
    { jobLike: false, source: 'Bing RSS', title: 'Warframe wallpaper', company: 'Y', location: 'Pune' },
  ];
  assert.equal(filterReview(review, {}).length, 1);
  assert.equal(filterReview(review, { includeLowSignal: true }).length, 2);
  assert.equal(filterReview(review, { includeLowSignal: true, q: 'warframe' }).length, 1);
  assert.equal(filterReview(review, { source: 'Other' }).length, 0);
});

test('filter normalisation rejects unknown values and counts only real filters', () => {
  const normalized = normalizeFilters({ track: 'nope', dateRange: '999', includeUndated: 'false', fit: 'strong' });
  assert.equal(normalized.track, 'all');
  assert.equal(normalized.dateRange, '30');
  assert.equal(normalized.includeUndated, false);
  assert.equal(normalized.fit, 'strong');
  assert.equal(activeFilterCount(normalized), 2);
  assert.equal(filtersEqual(DEFAULT_FILTERS, { ...DEFAULT_FILTERS }), true);
  assert.equal(filtersEqual(DEFAULT_FILTERS, { ...DEFAULT_FILTERS, q: 'x' }), false);
});
