/**
 * Browser-level smoke test.
 *
 * Loads index.html in jsdom, runs the real app module against the real
 * published feed and drives the UI: overview counts, filter application,
 * track separation, tracker persistence and copilot drafting.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const root = new URL('..', import.meta.url);
const html = await readFile(new URL('index.html', root), 'utf8');
const feed = JSON.parse(await readFile(new URL('data/feed.json', root), 'utf8'));

const dom = new JSDOM(html, { url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
window.scrollTo = () => {};
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

globalThis.window = window;
globalThis.document = window.document;
globalThis.location = window.location;
globalThis.localStorage = window.localStorage;
try {
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
} catch {
  /* the existing navigator global is fine: the app only reads clipboard on demand */
}
globalThis.fetch = async (input) => {
  const url = String(input);
  if (url.includes('data/feed.json') || url.includes('data/jobs.json')) {
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => feed };
  }
  return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
};

await import(pathToFileURL(new URL('assets/js/app.js', root).pathname).href);

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function go(route) {
  window.location.hash = `#/${route}`;
  window.dispatchEvent(new window.HashChangeEvent('hashchange'));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('the dashboard renders the published feed counts', async () => {
  await waitFor(() => document.querySelectorAll('#view .metric').length >= 12, 'overview metrics');
  const values = [...document.querySelectorAll('#view .metric .value')].map((element) => element.textContent);
  assert.equal(values[0], String(feed.jobs.length));
  assert.equal(values[3], String(feed.stats?.strong ?? values[3]));
  assert.ok(document.querySelector('#sidebarNav').textContent.includes('Job inbox'));
  assert.equal(document.querySelector('.error-card'), null);
});

test('the job inbox result count matches the rendered cards', async () => {
  await go('jobs/all');
  await waitFor(() => document.querySelector('#joblist .jobcard'), 'job list');
  assert.equal(document.querySelectorAll('#joblist .jobcard').length, 20);

  const form = document.querySelector('#filtersForm');
  const keyword = document.querySelector('#fQ');
  keyword.value = 'service desk';
  keyword.dispatchEvent(new window.Event('input', { bubbles: true }));
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(() => {
    const line = document.querySelector('.results-line');
    return line && /of/.test(line.textContent);
  }, 'filtered results line');

  const line = document.querySelector('.results-line').textContent;
  const total = Number(line.match(/of\s+(\d+)/)[1]);
  const cards = document.querySelectorAll('#joblist .jobcard').length;
  assert.ok(total > 0 && total < feed.jobs.length);
  assert.equal(cards, Math.min(total, 20));
});

test('the international track never shows India onsite vacancies', async () => {
  await go('jobs/international');
  await waitFor(() => document.querySelector('#joblist .jobcard'), 'international list');
  const pills = [...document.querySelectorAll('#joblist .pill')].map((element) => element.textContent);
  assert.ok(pills.some((text) => text.includes('International remote')));
  assert.ok(!pills.some((text) => text.includes('India onsite')));
});

test('saving a vacancy stores exactly one application record', async () => {
  await go('jobs/all');
  const button = await waitFor(() => document.querySelector('#joblist [data-action="save-job"]'), 'save button');
  button.click();
  await waitFor(() => window.localStorage.getItem('career-os.applications.v2'), 'stored application');
  const first = JSON.parse(window.localStorage.getItem('career-os.applications.v2'));
  assert.equal(first.length, 1);

  const again = document.querySelector('#joblist [data-action="save-job"]');
  assert.ok(again);
  again.click();
  await new Promise((resolve) => setTimeout(resolve, 30));
  const second = JSON.parse(window.localStorage.getItem('career-os.applications.v2'));
  assert.equal(second.length, 1);
  assert.equal(second[0].status, 'saved');
});

test('an application record can be created and reloaded from the tracker', async () => {
  await go('tracker');
  const open = await waitFor(() => document.querySelector('[data-action="new-application"]'), 'add application');
  open.click();
  const form = await waitFor(() => document.querySelector('#applicationForm'), 'application form');
  form.querySelector('#apRole').value = 'L2 Support Engineer';
  form.querySelector('#apCompany').value = 'Example IT Services';
  form.querySelector('#apStatus').value = 'applied';
  form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));

  await waitFor(
    () => [...document.querySelectorAll('.kcard')].some((card) => card.textContent.includes('L2 Support Engineer')),
    'kanban card',
  );
  const stored = JSON.parse(window.localStorage.getItem('career-os.applications.v2'));
  const added = stored.find((application) => application.role === 'L2 Support Engineer');
  assert.ok(added);
  assert.equal(added.status, 'applied');
  assert.ok(added.dateApplied);
  assert.equal(stored.filter((application) => application.role === 'L2 Support Engineer').length, 1);
});

test('the copilot drafts a grounded letter without invented credentials', async () => {
  await go('copilot');
  await waitFor(() => document.querySelector('#cpJd'), 'copilot form');
  document.querySelector('#cpTitle').value = 'Service Desk Analyst';
  document.querySelector('#cpCompany').value = 'Example Technologies';
  document.querySelector('#cpJd').value =
    'Service Desk Analyst. Active Directory, Microsoft 365, Intune. Night shift. 3+ years of support experience.';
  document.querySelector('[data-action="generate-pack"]').click();
  const draft = await waitFor(() => document.querySelector('#draft-cover'), 'cover letter draft');
  const text = draft.textContent;
  assert.ok(text.includes('Example Technologies'));
  assert.ok(text.includes('Active Directory'));
  assert.ok(text.includes('8+ years'));
  assert.equal(/certified|Certified|B\.?Sc|MBA/i.test(text), false);
});
