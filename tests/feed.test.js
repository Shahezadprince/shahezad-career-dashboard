import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyTrack,
  looksLikeVacancy,
  normalizeFeed,
  normalizeRecord,
} from '../assets/js/feed.js';

const NOW = new Date('2026-12-02T12:00:00Z');

function rawJob(overrides = {}) {
  return {
    title: 'Service Desk Analyst',
    company: 'Acme Technologies',
    location: 'Pune',
    url: 'https://jobs.example.com/vacancy/1',
    source_job_url: 'https://jobs.example.com/vacancy/1',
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
    vacancy_classification: 'Job-posting-like search result',
    ...overrides,
  };
}

function payload(overrides = {}) {
  return {
    generated_at: '2026-12-02T06:00:00Z',
    jobs_count: 1,
    observations_count: 0,
    jobs: [rawJob()],
    observations: [],
    privacy: 'Public job listing fields only.',
    ...overrides,
  };
}

test('classifyTrack separates Indian cities, India remote and international remote', () => {
  assert.equal(classifyTrack('Pune'), 'india');
  assert.equal(classifyTrack('Bengaluru, Karnataka, India'), 'india');
  assert.equal(classifyTrack('Remote India'), 'india');
  assert.equal(classifyTrack('Remote (India)'), 'india');
  assert.equal(
    classifyTrack('Remote — international employer unverified (India eligibility checked)'),
    'international',
  );
  assert.equal(
    classifyTrack('Remote — international (Anywhere; India eligibility unverified)'),
    'international',
  );
  assert.equal(classifyTrack('Location not published'), 'unclassified');
});

test('international remote jobs are never labelled as India onsite', () => {
  const feed = normalizeFeed(
    payload({
      jobs: [
        rawJob({
          location: 'Remote — international employer unverified (India eligibility checked)',
          work_mode: 'Remote',
          url: 'https://himalayas.app/companies/acme/jobs/service-desk-analyst',
        }),
        rawJob({ url: 'https://jobs.example.com/vacancy/2' }),
      ],
    }),
    { now: NOW },
  );
  assert.equal(feed.jobs.find((job) => job.url.includes('himalayas')).track, 'international');
  assert.equal(feed.jobs.find((job) => job.url.includes('example.com')).track, 'india');
});

test('a verified salary is parsed and the below-target flag is not raised', () => {
  const record = normalizeRecord(rawJob(), { now: NOW });
  assert.equal(record.salary.disclosed, true);
  assert.equal(record.salary.min, 9);
  assert.equal(record.salary.max, 12);
  assert.equal(record.salaryText, '₹9–12 LPA');
  assert.equal(record.flags.includes('salaryUndisclosed'), false);
  assert.equal(record.flags.includes('belowTarget'), false);
  assert.equal(record.postingStatus, 'verified');
  assert.equal(record.fit, 'strong');
});

test('undisclosed salary and aggregator dates are labelled, not discarded', () => {
  const record = normalizeRecord(
    rawJob({
      salary_evidence: 'Not disclosed / unverified',
      posting_date_evidence: 'Aggregator updated 2026-11-19T17:24:52+00:00; original employer posting date unverified',
      published_utc: '2026-11-19T17:24:52+00:00',
      fit_status: 'Outside current role preferences',
      fit_score: 20,
    }),
    { now: NOW },
  );
  assert.equal(record.salary.disclosed, false);
  assert.ok(record.flags.includes('salaryUndisclosed'));
  assert.ok(record.flags.includes('dateUnverified'));
  assert.ok(record.flags.includes('outside'));
  assert.equal(record.postingStatus, 'aggregator');
});

test('duplicate vacancies are collapsed and counted', () => {
  const feed = normalizeFeed(
    payload({
      jobs: [
        rawJob(),
        rawJob({ source: 'Indeed India', source_job_url: 'https://other.example.com/1' }),
      ],
    }),
    { now: NOW },
  );
  assert.equal(feed.jobs.length, 1);
  assert.equal(feed.counts.duplicateJobs, 1);
  assert.equal(feed.stats.duplicatesRemoved, 1);
});

test('non-vacancy search results stay out of the vacancy list', () => {
  const review = {
    title: 'Paris Prime v.s. Dread Bow : r/Warframe',
    company: 'Employer not identified',
    location: 'Nagpur',
    url: 'https://www.reddit.com/r/Warframe/comments/5n35kc/paris_prime/',
    source: 'Bing RSS',
    fit_score: 0,
    fit_status: 'Vacancy status unclear — retained for manual review',
  };
  const feed = normalizeFeed(payload({ observations: [review], observations_count: 1 }), { now: NOW });
  assert.equal(feed.jobs.length, 1);
  assert.equal(feed.review.length, 1);
  assert.equal(feed.review[0].jobLike, false);
  assert.equal(feed.stats.reviewLowSignal, 1);
  assert.equal(feed.stats.reviewHighSignal, 0);
});

test('a job-like search result is kept for manual review', () => {
  const result = {
    title: 'Desktop Support Engineer L2',
    company: 'Example IT Services',
    location: 'Pune',
    url: 'https://www.naukri.com/job-listings-desktop-support-engineer',
    source: 'Bing RSS',
    fit_score: 0,
  };
  assert.equal(looksLikeVacancy(result), true);
  const feed = normalizeFeed(payload({ observations: [result], observations_count: 1 }), { now: NOW });
  assert.equal(feed.stats.reviewHighSignal, 1);
  assert.equal(feed.review[0].jobLike, true);
});

test('feed statistics come from the records', () => {
  const feed = normalizeFeed(
    payload({
      jobs: [
        rawJob({ url: 'https://jobs.example.com/a', published_utc: '2026-12-02T05:00:00Z' }),
        rawJob({
          url: 'https://jobs.example.com/b',
          fit_status: 'Possible match',
          fit_score: 60,
          salary_evidence: 'Not disclosed',
          location: 'Hyderabad',
        }),
        rawJob({
          url: 'https://jobs.example.com/c',
          published_utc: '2026-09-01T00:00:00Z',
          source_updated_utc: '2026-09-01T00:00:00Z',
          posting_date_evidence: 'Aggregator updated 2026-09-01',
          location: 'Remote — international employer unverified (India eligibility checked)',
          work_mode: 'Remote',
          fit_status: 'Outside current role preferences',
          fit_score: 25,
          salary_evidence: 'Not disclosed / unverified',
        }),
      ],
    }),
    { now: NOW },
  );
  assert.equal(feed.stats.total, 3);
  assert.equal(feed.stats.strong, 1);
  assert.equal(feed.stats.possible, 1);
  assert.equal(feed.stats.outside, 1);
  assert.equal(feed.stats.newToday, 1);
  assert.equal(feed.stats.last7, 2);
  assert.equal(feed.stats.older, 1);
  assert.equal(feed.stats.salaryUndisclosed, 2);
  assert.equal(feed.stats.indiaTrack, 2);
  assert.equal(feed.stats.intlTrack, 1);
});

test('invalid records are counted instead of throwing', () => {
  const feed = normalizeFeed(
    payload({ jobs: [rawJob(), { title: 'No company', url: 'https://x.example.com' }, null] }),
    { now: NOW },
  );
  assert.equal(feed.jobs.length, 1);
  assert.equal(feed.counts.invalidJobs, 2);
});

test('an empty feed raises a readable error', () => {
  assert.throws(() => normalizeFeed({ jobs: [], observations: [] }), /no job records/i);
});
