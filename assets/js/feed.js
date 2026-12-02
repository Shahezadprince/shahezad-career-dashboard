/**
 * Feed normalisation and classification.
 *
 * The dashboard consumes the sanitized public feed published by the private
 * discovery engine. Nothing here invents fields the feed does not contain; each
 * derived value is a label over the evidence that was published, so uncertain
 * records stay visible instead of being discarded.
 */

import {
  CANDIDATE,
  INDIA_CITY,
  INTERNATIONAL_HINTS,
  JOB_HOSTS,
  MEDIA_HOSTS,
  NOISE_KEYWORDS,
  REQUESTED_SOURCES,
  ROLE_KEYWORDS,
  SALARY_UNKNOWN,
  SKILL_ALIASES,
} from './config.js';
import {
  canonicalUrl,
  daysBetween,
  hashId,
  hostMatches,
  hostOf,
  parseDate,
  parseSalaryLpa,
  safeHttpsUrl,
} from './utils.js';

export class FeedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FeedError';
  }
}

export const FIT_LABELS = Object.freeze({
  strong: 'Strong Match',
  possible: 'Possible Match',
  outside: 'Outside Current Preferences',
  unscored: 'Not Scored',
});

export const TRACK_LABELS = Object.freeze({
  india: 'India onsite / hybrid',
  international: 'International remote',
  unclassified: 'Track unverified',
});

export const FLAG_LABELS = Object.freeze({
  older: 'Older Vacancy',
  dateUnverified: 'Posting Date Unverified',
  salaryUndisclosed: 'Salary Undisclosed',
  eligibilityUnverified: 'Eligibility Unverified',
  vacancyUnclear: 'Vacancy Status Unclear',
  outside: 'Outside Current Preferences',
  belowTarget: 'Below Salary Target',
  locationOutside: 'Outside Preferred Cities',
  workModeUnverified: 'Work Mode Unverified',
  employmentUnverified: 'Employment Type Unclear',
  levelMismatch: 'Experience Level Differs',
});

function text(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function normalizeWorkMode(raw) {
  const haystack = [raw.work_mode, raw.work_arrangement, raw.remote_status, raw.location]
    .filter(Boolean)
    .join(' ');
  if (/hybrid/i.test(haystack)) return 'Hybrid';
  if (/\bon-?site\b|\bin office\b|\bwfo\b|\boffice based\b/i.test(haystack)) return 'On-site';
  if (/\bremote\b|work from home|\bwfh\b|telecommut|anywhere/i.test(haystack)) return 'Remote';
  return 'Unverified';
}

export function normalizeEmploymentType(value) {
  const raw = text(value).toLowerCase();
  if (!raw) return 'Unverified';
  if (/full[\s-]?time|permanent/.test(raw)) return 'Full-time';
  if (/part[\s-]?time/.test(raw)) return 'Part-time';
  if (/contract|contractor|freelance|consultant/.test(raw)) return 'Contract';
  if (/intern/.test(raw)) return 'Internship';
  if (/temporar|seasonal/.test(raw)) return 'Temporary';
  if (/unverified|undisclosed|not disclosed|unknown|n\/a/.test(raw)) return 'Unverified';
  return text(value);
}

/**
 * Track A is any vacancy located in India (onsite, hybrid or India-remote).
 * Track B is remote work offered by an employer outside India. A parenthetical
 * such as "(India eligibility checked)" describes the candidate, not the job
 * location, so it is removed before location matching.
 */
export function classifyTrack(location, extra = '') {
  const rawLocation = text(location);
  const bare = rawLocation.replace(/\([^)]*\)/g, ' ');
  if (INDIA_CITY.test(bare) || INDIA_CITY.test(rawLocation)) return 'india';
  if (INTERNATIONAL_HINTS.test(bare)) return 'international';
  if (/\bindia\b/i.test(rawLocation) || /\bindia\b/i.test(extra)) return 'india';
  if (INTERNATIONAL_HINTS.test(rawLocation)) return 'international';
  return 'unclassified';
}

function normalizeEligibility(raw, track) {
  const haystack = [raw.location, raw.eligibility, raw.location_status, raw.work_location]
    .filter(Boolean)
    .join(' ');
  if (
    /\b(not eligible|ineligible|must be (based|located|resident)|authori[sz]ed to work|work authori[sz]ation|right to work|no visa|visa sponsorship is not|us citizen|must reside in)\b/i.test(
      haystack,
    ) ||
    /\bmust be (based|located) in the (us|uk|eu|united states|united kingdom)\b/i.test(haystack)
  ) {
    return 'ineligible';
  }
  if (
    /\b(india eligib(le|ility) (confirmed|verified|open)|open to india|india candidates (welcome|eligible)|can be based in india|hiring in india)\b/i.test(
      haystack,
    )
  ) {
    return 'eligible';
  }
  if (track === 'india') return 'india-based';
  return 'unverified';
}

function postingDateInfo(raw) {
  const evidence = text(raw.posting_date_evidence);
  const published = parseDate(raw.published_utc);
  const updated = parseDate(raw.source_updated_utc);
  const reference = published || updated || null;
  if (!reference) {
    return { postedAt: null, postingStatus: 'missing', postingEvidence: evidence };
  }
  if (/aggregator updated/i.test(evidence)) {
    return {
      postedAt: reference.toISOString(),
      postingStatus: 'aggregator',
      postingEvidence: evidence || 'Aggregator update date only',
    };
  }
  if (/unverified/i.test(evidence) || !evidence) {
    return {
      postedAt: reference.toISOString(),
      postingStatus: 'unverified',
      postingEvidence: evidence || 'Source date only; employer posting date unverified',
    };
  }
  return {
    postedAt: reference.toISOString(),
    postingStatus: 'verified',
    postingEvidence: evidence,
  };
}

function fitInfo(raw) {
  const rawStatus = text(raw.fit_status);
  const score = Number(raw.fit_score);
  const safeScore = Number.isFinite(score) ? score : 0;
  if (/strong/i.test(rawStatus)) return { fit: 'strong', fitScore: safeScore };
  if (/possible/i.test(rawStatus)) return { fit: 'possible', fitScore: safeScore };
  if (/outside/i.test(rawStatus)) return { fit: 'outside', fitScore: safeScore };
  if (safeScore >= 80) return { fit: 'strong', fitScore: safeScore };
  if (safeScore >= 55) return { fit: 'possible', fitScore: safeScore };
  if (safeScore > 0) return { fit: 'outside', fitScore: safeScore };
  return { fit: 'unscored', fitScore: safeScore };
}

/** True when a search result looks like a vacancy worth reviewing by hand. */
export function looksLikeVacancy(record) {
  const host = record.host || hostOf(record.url);
  const title = text(record.title);
  if (hostMatches(host, MEDIA_HOSTS)) return false;
  if (NOISE_KEYWORDS.test(title)) return false;
  if (hostMatches(host, JOB_HOSTS)) return true;
  if (ROLE_KEYWORDS.test(title)) return true;
  if (ROLE_KEYWORDS.test(text(record.company))) return true;
  if (/(himalayas|jobicy|greenhouse|lever|ashby|remotive|workable|smartrecruiters|linkedin|naukri|indeed|foundit|glassdoor|ambitionbox)/i.test(text(record.source))) {
    return true;
  }
  return false;
}

function slug(value) {
  return text(value).toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/**
 * Convert one raw feed row into the dashboard record. Returns null when the row
 * cannot be displayed safely (missing title/employer or a non-https URL).
 */
export function normalizeRecord(raw, options = {}) {
  if (!raw || typeof raw !== 'object') return null;
  const title = text(raw.title);
  const company = text(raw.company);
  const url = safeHttpsUrl(raw.url || raw.source_job_url) || safeHttpsUrl(raw.source_job_url || raw.url);
  if (!title || !company || !url) return null;

  const location = text(raw.location) || 'Location not published';
  const source = text(raw.source) || 'Source not published';
  const host = hostOf(url);
  const { postedAt, postingStatus, postingEvidence } = postingDateInfo(raw);
  const fit = fitInfo(raw);
  const workMode = normalizeWorkMode(raw);
  const employmentType = normalizeEmploymentType(raw.employment_type);
  const track = classifyTrack(location, text(raw.location_status));
  const eligibility = normalizeEligibility(raw, track);
  const salary = parseSalaryLpa(raw.salary_evidence);
  const level = text(raw.job_level) || 'Unverified';
  const now = options.now instanceof Date ? options.now : new Date();
  const ageDays = postedAt ? daysBetween(now, postedAt) : null;
  const key = canonicalUrl(url) || `t:${slug(title)}|${slug(company)}`;

  const flags = [];
  if (postingStatus !== 'verified') flags.push('dateUnverified');
  if (!salary.disclosed) flags.push('salaryUndisclosed');
  if (eligibility === 'unverified') flags.push('eligibilityUnverified');
  if (fit.fit === 'outside') flags.push('outside');
  if (ageDays !== null && ageDays > 30) flags.push('older');
  if (salary.disclosed && salary.max !== null && salary.max < CANDIDATE.expectedCtcLpa.min) {
    flags.push('belowTarget');
  }
  if (workMode === 'Unverified') flags.push('workModeUnverified');
  if (employmentType === 'Unverified') flags.push('employmentUnverified');
  if (track === 'india' && !CANDIDATE.preferredLocations.some((place) => location.toLowerCase().includes(place.toLowerCase()))) {
    if (!/remote/i.test(location)) flags.push('locationOutside');
  }

  return {
    id: hashId(key),
    key,
    title,
    company,
    location,
    source,
    sourceUrl: safeHttpsUrl(raw.source_job_url) || url,
    url,
    host,
    postedAt,
    postingStatus,
    postingEvidence,
    ageDays,
    fit: fit.fit,
    fitScore: fit.fitScore,
    fitRaw: text(raw.fit_status),
    track,
    workMode,
    employmentType,
    level,
    eligibility,
    salary,
    salaryText: text(raw.salary_evidence) || 'Not disclosed / unverified',
    employerStatus: text(raw.employer_verification_status),
    discoveryStatus: text(raw.discovery_status),
    dateStatus: text(raw.date_status),
    vacancyClassification: text(raw.vacancy_classification),
    flags,
    jobLike: true,
    isReview: false,
  };
}

function dedupe(records) {
  const byUrl = new Map();
  const byTitleCompany = new Map();
  const unique = [];
  let duplicates = 0;
  for (const record of records) {
    // Same title at the same employer in two cities can be two vacancies, so
    // the location is part of the title identity.
    const titleKey = `${slug(record.title)}|${slug(record.company)}|${slug(record.location)}`;
    if (byUrl.has(record.key) || byTitleCompany.has(titleKey)) {
      duplicates += 1;
      continue;
    }
    byUrl.set(record.key, record);
    byTitleCompany.set(titleKey, record);
    unique.push(record);
  }
  return { unique, duplicates };
}

/**
 * Normalise a published payload. Accepts both the full `data/jobs.json` feed and
 * the compact derivative produced by scripts/build-feed.mjs.
 */
export function normalizeFeed(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new FeedError('Feed is not a JSON object.');
  }
  const rawJobs = Array.isArray(payload.jobs) ? payload.jobs : [];
  const rawReview = Array.isArray(payload.observations) ? payload.observations : [];
  if (!rawJobs.length && !rawReview.length) {
    throw new FeedError('Feed contains no job records.');
  }
  const now = options.now instanceof Date ? options.now : new Date();

  let invalidJobs = 0;
  const jobs = [];
  for (const raw of rawJobs) {
    const record = normalizeRecord(raw, { now });
    if (!record) {
      invalidJobs += 1;
      continue;
    }
    jobs.push(record);
  }

  let invalidReview = 0;
  const reviewRecords = [];
  for (const raw of rawReview) {
    const record = normalizeRecord(raw, { now });
    if (!record) {
      invalidReview += 1;
      continue;
    }
    record.isReview = true;
    record.jobLike = looksLikeVacancy(record);
    const existsInJobs = jobs.some((job) => job.key === record.key);
    if (existsInJobs) {
      invalidReview += 1;
      continue;
    }
    if (!record.jobLike) record.flags = [...new Set([...record.flags, 'vacancyUnclear'])];
    reviewRecords.push(record);
  }

  const dedupedJobs = dedupe(jobs);
  const dedupedReview = dedupe(reviewRecords);

  const feed = {
    meta: {
      generatedAt: parseDate(payload.generated_at || payload.generatedAt)?.toISOString() || null,
      privacy: text(payload.privacy),
      declaredJobs: Number(payload.jobs_count) || rawJobs.length,
      declaredObservations: Number(payload.observations_count) || rawReview.length,
      builtAt: parseDate(payload.built_at)?.toISOString() || null,
      source: text(payload.source) || '',
    },
    jobs: dedupedJobs.unique,
    review: dedupedReview.unique,
    counts: {
      duplicateJobs: dedupedJobs.duplicates,
      duplicateReview: dedupedReview.duplicates,
      invalidJobs,
      invalidReview,
    },
  };
  feed.stats = computeFeedStats(feed, now);
  return feed;
}

export function sourceName(record) {
  return record.source || 'Unknown source';
}

export function sourceCoverage(feed) {
  const all = [...feed.jobs, ...feed.review];
  return REQUESTED_SOURCES.map((portal) => {
    const matches = all.filter(
      (record) => hostMatches(record.host, portal.hosts) || portal.label.toLowerCase() === record.source.toLowerCase(),
    );
    const jobMatches = feed.jobs.filter(
      (record) => hostMatches(record.host, portal.hosts) || portal.label.toLowerCase() === record.source.toLowerCase(),
    );
    return { ...portal, count: matches.length, jobs: jobMatches.length };
  });
}

export function computeFeedStats(feed, now = new Date()) {
  const jobs = feed.jobs;
  const review = feed.review;
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const monthAgo = new Date(now.getTime() - 30 * 86_400_000);

  const posted = jobs.filter((job) => job.postedAt);
  const count = (list, predicate) => list.filter(predicate).length;
  const sources = new Map();
  for (const record of jobs) {
    const name = sourceName(record);
    const entry = sources.get(name) || { name, jobs: 0, review: 0, latest: null };
    entry.jobs += 1;
    if (record.postedAt && (!entry.latest || record.postedAt > entry.latest)) entry.latest = record.postedAt;
    sources.set(name, entry);
  }
  for (const record of review) {
    const name = sourceName(record);
    const entry = sources.get(name) || { name, jobs: 0, review: 0, latest: null };
    entry.review += 1;
    sources.set(name, entry);
  }

  return {
    total: jobs.length,
    newToday: count(posted, (job) => new Date(job.postedAt) >= dayStart),
    last7: count(posted, (job) => new Date(job.postedAt) >= weekAgo),
    last30: count(posted, (job) => new Date(job.postedAt) >= monthAgo),
    strong: count(jobs, (job) => job.fit === 'strong'),
    possible: count(jobs, (job) => job.fit === 'possible'),
    outside: count(jobs, (job) => job.fit === 'outside'),
    unscored: count(jobs, (job) => job.fit === 'unscored'),
    older: count(jobs, (job) => job.ageDays !== null && job.ageDays > 30),
    dateUnverified: count(jobs, (job) => job.postingStatus !== 'verified'),
    salaryUndisclosed: count(jobs, (job) => !job.salary.disclosed),
    indiaTrack: count(jobs, (job) => job.track === 'india'),
    intlTrack: count(jobs, (job) => job.track === 'international'),
    unclassified: count(jobs, (job) => job.track === 'unclassified'),
    reviewTotal: review.length,
    reviewHighSignal: count(review, (record) => record.jobLike),
    reviewLowSignal: count(review, (record) => !record.jobLike),
    duplicatesRemoved: (feed.counts?.duplicateJobs || 0) + (feed.counts?.duplicateReview || 0),
    invalidRemoved: (feed.counts?.invalidJobs || 0) + (feed.counts?.invalidReview || 0),
    sources: [...sources.values()].sort((a, b) => b.jobs + b.review - (a.jobs + a.review)),
    coverage: sourceCoverage(feed),
  };
}

/** Skills from the candidate profile that a vacancy text mentions. */
export function matchedSkills(textValue) {
  const haystack = String(textValue ?? '').toLowerCase();
  return Object.entries(SKILL_ALIASES)
    .filter(([, aliases]) => aliases.some((alias) => haystack.includes(alias)))
    .map(([skill]) => skill);
}
