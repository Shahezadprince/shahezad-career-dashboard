#!/usr/bin/env node
/**
 * Build data/feed.json from the published data/jobs.json.
 *
 * This is a derivative, not a second discovery engine: every record is copied
 * from the published feed. The only transformations are de-duplication of the
 * thousands of repeated search-result URLs and removal of empty fields, which
 * keeps the mobile download small. Nothing is dropped except exact duplicates.
 */

import { readFile, writeFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { canonicalUrl } from '../assets/js/utils.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SOURCE = path.join(ROOT, 'data', 'jobs.json');
const TARGET = path.join(ROOT, 'data', 'feed.json');

const PUBLIC_FIELDS = [
  'title',
  'company',
  'location',
  'url',
  'source_job_url',
  'source',
  'posting_date_evidence',
  'published_utc',
  'source_updated_utc',
  'fit_score',
  'salary_evidence',
  'employment_type',
  'job_level',
  'work_mode',
  'employer_verification_status',
  'discovery_status',
  'fit_status',
  'date_status',
  'location_status',
  'vacancy_classification',
];

function compact(record) {
  const output = {};
  for (const field of PUBLIC_FIELDS) {
    const value = record[field];
    if (value === undefined || value === null || value === '') continue;
    output[field] = value;
  }
  return output;
}

function identity(record) {
  return (
    canonicalUrl(record.url || record.source_job_url) ||
    `${String(record.title || '').toLowerCase()}|${String(record.company || '').toLowerCase()}|${String(
      record.location || '',
    ).toLowerCase()}`
  );
}

async function main() {
  const sourceText = await readFile(SOURCE, 'utf8');
  const source = JSON.parse(sourceText);
  if (!source || !Array.isArray(source.jobs) || !Array.isArray(source.observations)) {
    throw new Error('data/jobs.json does not contain jobs[] and observations[] arrays.');
  }

  const seen = new Set();
  const observations = [];
  let duplicates = 0;
  let invalid = 0;

  for (const row of source.observations) {
    if (!row || typeof row !== 'object') {
      invalid += 1;
      continue;
    }
    const key = identity(row);
    if (seen.has(key)) {
      duplicates += 1;
      continue;
    }
    seen.add(key);
    observations.push(compact(row));
  }

  const jobs = source.jobs.filter((row) => row && typeof row === 'object').map(compact);

  const payload = {
    schema: 2,
    generated_at: source.generated_at || null,
    built_at: new Date().toISOString(),
    jobs_count: jobs.length,
    observations_count: observations.length,
    source_observations_count: source.observations.length,
    source_jobs_count: typeof source.jobs_count === 'number' ? source.jobs_count : source.jobs.length,
    source: 'compact derivative of data/jobs.json',
    build: {
      duplicate_observations_removed: duplicates,
      invalid_rows_skipped: invalid,
      source_bytes: Buffer.byteLength(sourceText, 'utf8'),
    },
    privacy: source.privacy || '',
    jobs,
    observations,
  };

  await writeFile(TARGET, JSON.stringify(payload), 'utf8');
  const info = await stat(TARGET);
  const saved = ((1 - info.size / payload.build.source_bytes) * 100).toFixed(1);
  console.log(
    `data/feed.json written: ${jobs.length} jobs, ${observations.length} review records ` +
      `(${duplicates} duplicate URLs removed), ${(info.size / 1_048_576).toFixed(2)} MB ` +
      `vs ${(payload.build.source_bytes / 1_048_576).toFixed(2)} MB source (${saved}% smaller).`,
  );
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
