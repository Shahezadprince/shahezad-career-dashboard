/**
 * Career Command Center — application shell.
 *
 * Reads the published vacancy feed, renders the dashboard views, and keeps the
 * application tracker in localStorage on this device. No secrets, no network
 * calls beyond the feed itself, and no automatic application submission.
 */

import {
  ACTIONS_REPO_URL,
  CANDIDATE,
  FEED_PATHS,
  PAGE_SIZE,
  PIPELINE,
  REPO_URL,
  REVIEW_PAGE_SIZE,
  STORAGE_KEYS,
} from './config.js';
import {
  FIT_LABELS,
  FLAG_LABELS,
  TRACK_LABELS,
  normalizeFeed,
} from './feed.js';
import {
  DATE_OPTIONS,
  DEFAULT_FILTERS,
  activeFilterCount,
  distinctValues,
  filterJobs,
  filterReview,
  filtersEqual,
  normalizeFilters,
  sortJobs,
} from './filters.js';
import { createTracker, statusLabel } from './tracker.js';
import { buildApplicationPack } from './copilot.js';
import {
  clamp,
  createSafeStorage,
  debounce,
  downloadFile,
  esc,
  formatDate,
  formatDateTime,
  relativeTime,
  safeHttpsUrl,
} from './utils.js';

const storage = createSafeStorage();
const tracker = createTracker(storage);
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const ROUTES = ['overview', 'jobs', 'review', 'tracker', 'copilot', 'automation'];
const TRACKS = ['all', 'india', 'international'];
const ICONS = {
  overview: '▦',
  jobs: '▤',
  review: '◍',
  tracker: '▥',
  copilot: '✦',
  automation: '◔',
};

const FLAG_TONES = {
  older: 'amber',
  dateUnverified: 'amber',
  salaryUndisclosed: '',
  eligibilityUnverified: 'violet',
  vacancyUnclear: 'red',
  outside: 'amber',
  belowTarget: 'amber',
  locationOutside: '',
  workModeUnverified: '',
  employmentUnverified: '',
  levelMismatch: '',
};

const state = {
  route: parseRoute(),
  feed: null,
  loading: true,
  error: null,
  feedPath: '',
  filters: loadFilters(),
  appliedFilters: loadFilters(),
  page: 1,
  reviewPage: 1,
  reviewQ: '',
  reviewSource: '',
  includeLowSignal: false,
  dismissed: loadDismissed(),
  theme: loadTheme(),
  copilot: { title: '', company: '', location: '', workMode: '', jd: '', jobId: '', result: null },
  trackerQuery: '',
  refreshing: false,
  drawerOpen: false,
};

/* ------------------------------------------------------------------ */
/* boot                                                               */
/* ------------------------------------------------------------------ */

document.documentElement.dataset.theme = state.theme;
bindGlobalEvents();
render();
loadFeed();

/* ------------------------------------------------------------------ */
/* routing & persistence                                              */
/* ------------------------------------------------------------------ */

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [name, param] = raw.split('/').filter(Boolean);
  return {
    name: ROUTES.includes(name) ? name : 'overview',
    track: TRACKS.includes(param) ? param : 'all',
  };
}

function navigate(path) {
  const next = `#/${String(path).replace(/^#?\/?/, '')}`;
  if (location.hash === next) {
    state.route = parseRoute();
    render();
  } else {
    location.hash = next;
  }
}

function loadFilters() {
  try {
    const raw = storage.getItem(STORAGE_KEYS.filters);
    return normalizeFilters(raw ? JSON.parse(raw) : {});
  } catch {
    return { ...DEFAULT_FILTERS };
  }
}

function persistFilters() {
  storage.setItem(STORAGE_KEYS.filters, JSON.stringify(state.appliedFilters));
}

function loadDismissed() {
  try {
    const raw = storage.getItem(STORAGE_KEYS.dismissed);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveDismissed() {
  storage.setItem(STORAGE_KEYS.dismissed, JSON.stringify([...state.dismissed]));
}

function loadTheme() {
  const stored = storage.getItem(STORAGE_KEYS.theme);
  if (stored === 'dark' || stored === 'light') return stored;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/* ------------------------------------------------------------------ */
/* feed loading                                                       */
/* ------------------------------------------------------------------ */

async function fetchFeed(force) {
  const bust = force ? `?v=${Date.now()}` : '';
  let lastError = null;
  for (const path of FEED_PATHS) {
    try {
      const response = await fetch(`${path}${bust}`, { cache: force ? 'no-store' : 'default' });
      if (!response.ok) {
        lastError = new Error(`Feed ${path} returned HTTP ${response.status}.`);
        continue;
      }
      const payload = await response.json();
      const result = {
        payload,
        path,
        lastModified: response.headers.get('last-modified') || '',
      };
      // The compact derivative is generated from data/jobs.json. If the full
      // feed has been republished since, prefer the authoritative file.
      if (path.endsWith('feed.json')) {
        try {
          const head = await fetch('data/jobs.json', { method: 'HEAD', cache: 'no-store' });
          const fullModified = head.ok ? head.headers.get('last-modified') : '';
          if (fullModified && result.lastModified) {
            const newer = Date.parse(fullModified) > Date.parse(result.lastModified) + 120_000;
            if (newer) {
              const fresh = await fetch(`data/jobs.json${bust}`, { cache: force ? 'no-store' : 'default' });
              if (fresh.ok) {
                return {
                  payload: await fresh.json(),
                  path: 'data/jobs.json',
                  lastModified: fresh.headers.get('last-modified') || '',
                };
              }
            }
          }
        } catch {
          /* freshness probe is best-effort */
        }
      }
      return result;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('The published vacancy feed could not be loaded.');
}

async function loadFeed(force = false) {
  if (!state.feed) state.loading = true;
  state.refreshing = true;
  state.error = null;
  render();
  try {
    const result = await fetchFeed(force);
    const feed = normalizeFeed(result.payload);
    state.feed = feed;
    state.feedPath = result.path;
    state.loading = false;
    render();
    toast(`Feed loaded · ${feed.jobs.length} vacancies`);
  } catch (error) {
    state.loading = false;
    state.error = error?.message || 'The vacancy feed could not be loaded.';
    render();
  } finally {
    state.refreshing = false;
    updateChrome();
  }
}

/* ------------------------------------------------------------------ */
/* shared helpers                                                     */
/* ------------------------------------------------------------------ */

let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function stats() {
  return state.feed?.stats || null;
}

function allJobs() {
  return state.feed?.jobs || [];
}

function allReview() {
  return state.feed?.review || [];
}

function jobById(id) {
  return allJobs().find((job) => job.id === id) || null;
}

function applicationById(id) {
  return tracker.get(id);
}

function statusOfJob(job) {
  const application = tracker.byJobId(job.id);
  return application ? application.status : null;
}

function context() {
  return { statusOf: statusOfJob, dismissed: state.dismissed, now: new Date() };
}

function metric(label, value, sub = '', tone = '') {
  return `<div class="metric ${tone}">
    <div class="label">${esc(label)}</div>
    <div class="value">${esc(value)}</div>
    ${sub ? `<div class="delta">${esc(sub)}</div>` : ''}
  </div>`;
}

function flagPill(flag) {
  const label = FLAG_LABELS[flag] || flag;
  const tone = FLAG_TONES[flag] ?? '';
  return `<span class="tag ${tone ? `tag-${tone}` : ''}" title="${esc(label)}">${esc(label)}</span>`;
}

function fitTone(fit) {
  return fit === 'strong' ? 'green' : fit === 'possible' ? 'blue' : fit === 'outside' ? 'amber' : '';
}

function trackPill(job) {
  return `<span class="pill ${job.track === 'india' ? 'blue' : job.track === 'international' ? 'violet' : ''}">${esc(
    TRACK_LABELS[job.track] || 'Track unverified',
  )}</span>`;
}

function postingPill(job) {
  if (job.postingStatus === 'verified') {
    return `<span class="pill green"><span class="dot"></span>Posting date verified</span>`;
  }
  if (job.postingStatus === 'aggregator') {
    return `<span class="pill amber"><span class="dot"></span>Aggregator date only</span>`;
  }
  if (job.postingStatus === 'missing') {
    return `<span class="pill amber"><span class="dot"></span>No posting date</span>`;
  }
  return `<span class="pill amber"><span class="dot"></span>Posting date unverified</span>`;
}

function eligibilityPill(job) {
  if (job.eligibility === 'eligible') return `<span class="pill green">India eligible</span>`;
  if (job.eligibility === 'ineligible') return `<span class="pill red">India eligibility unlikely</span>`;
  if (job.eligibility === 'india-based') return `<span class="pill green">India-based role</span>`;
  return `<span class="pill violet">India eligibility unverified</span>`;
}

function salaryPill(job) {
  if (job.salary.disclosed && job.salary.min !== null) {
    const range =
      job.salary.min === job.salary.max
        ? `₹${job.salary.min} LPA`
        : `₹${job.salary.min}–${job.salary.max} LPA`;
    return `<span class="pill green">${esc(range)}</span>`;
  }
  return `<span class="pill">Salary not disclosed</span>`;
}

function pager(total, page, pageSize, actionName) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return '';
  const numbers = [];
  const push = (value) => {
    if (!numbers.includes(value)) numbers.push(value);
  };
  push(1);
  for (let index = page - 1; index <= page + 1; index += 1) if (index > 1 && index < pages) push(index);
  push(pages);
  numbers.sort((a, b) => a - b);
  const buttons = numbers
    .map((number, index) => {
      const previous = numbers[index - 1];
      const gap = previous && number - previous > 1 ? '<span class="small muted">…</span>' : '';
      return `${gap}<button class="page-btn" data-action="${actionName}" data-page="${number}" ${
        number === page ? 'aria-current="true"' : ''
      }>${number}</button>`;
    })
    .join('');
  return `<div class="pager">
    <button class="btn sm" data-action="${actionName}" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>Previous</button>
    <div class="pages">${buttons}</div>
    <span class="small muted">Page ${page} of ${pages}</span>
    <button class="btn sm" data-action="${actionName}" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next</button>
  </div>`;
}

function emptyState(title, body, actionHtml = '') {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(body)}</p>${actionHtml ? `<div style="margin-top:12px">${actionHtml}</div>` : ''}</div>`;
}

/* ------------------------------------------------------------------ */
/* chrome: navigation, feed pill, profile                             */
/* ------------------------------------------------------------------ */

function renderNav() {
  const s = stats();
  const counts = tracker.counts();
  const items = [
    { route: 'overview', label: 'Overview', short: 'Overview', count: null },
    { route: 'jobs', label: 'Job inbox', short: 'Jobs', count: s ? s.total : null },
    { route: 'review', label: 'Manual review', short: 'Review', count: s ? s.reviewHighSignal : null },
    { route: 'tracker', label: 'Application tracker', short: 'Tracker', count: counts.total || null },
    { route: 'copilot', label: 'AI application copilot', short: 'Copilot', count: null },
    { route: 'automation', label: 'Automation monitor', short: 'Monitor', count: null },
  ];
  const isActive = (item) => state.route.name === item.route;
  $('#sidebarNav').innerHTML =
    '<div class="nav-label">Workspace</div>' +
    items
      .map(
        (item) => `<a href="#/${item.route}${item.route === 'jobs' ? '/all' : ''}" data-action="nav" data-href="${
          item.route
        }${item.route === 'jobs' ? '/all' : ''}" ${isActive(item) ? 'aria-current="page"' : ''}>
        <span class="ico" aria-hidden="true">${ICONS[item.route]}</span>
        <span>${esc(item.label)}</span>
        ${item.count ? `<span class="badge-count">${item.count}</span>` : ''}
      </a>`,
      )
      .join('') +
    `<div class="nav-label">Tracks</div>
     <a href="#/jobs/india" data-action="nav" data-href="jobs/india" ${
       state.route.name === 'jobs' && state.route.track === 'india' ? 'aria-current="page"' : ''
     }><span class="ico" aria-hidden="true">◧</span><span>India onsite / hybrid</span></a>
     <a href="#/jobs/international" data-action="nav" data-href="jobs/international" ${
       state.route.name === 'jobs' && state.route.track === 'international' ? 'aria-current="page"' : ''
     }><span class="ico" aria-hidden="true">◨</span><span>International remote</span></a>`;

  $('#bottomNav').innerHTML = [
    { route: 'overview', label: 'Overview', short: 'Overview' },
    { route: 'jobs', label: 'Job inbox', short: 'Jobs' },
    { route: 'tracker', label: 'Tracker', short: 'Tracker' },
    { route: 'copilot', label: 'Copilot', short: 'Copilot' },
    { route: 'automation', label: 'Monitor', short: 'Monitor' },
  ]
    .map(
      (item) => `<a href="#/${item.route}${item.route === 'jobs' ? '/all' : ''}" data-action="nav" data-href="${
        item.route
      }${item.route === 'jobs' ? '/all' : ''}" ${isActive(item) ? 'aria-current="page"' : ''}>
        <span class="ico" aria-hidden="true">${ICONS[item.route]}</span><span>${esc(item.short)}</span></a>`,
    )
    .join('');
}

function updateChrome() {
  const s = stats();
  const meta = state.feed?.meta;
  const pill = $('#feedPill');
  if (pill) {
    if (state.refreshing) {
      pill.className = 'pill';
      pill.innerHTML = '<span class="dot"></span><span class="pill-text">Refreshing…</span>';
    } else if (state.error && !state.feed) {
      pill.className = 'pill red';
      pill.innerHTML = '<span class="dot"></span><span class="pill-text">Feed unavailable</span>';
    } else if (s) {
      const ageDays = meta?.generatedAt
        ? Math.floor((Date.now() - Date.parse(meta.generatedAt)) / 86_400_000)
        : null;
      const tone = ageDays === null ? '' : ageDays <= 2 ? 'green' : ageDays <= 7 ? 'amber' : 'red';
      pill.className = `pill ${tone}`;
      pill.innerHTML = `<span class="dot"></span><span class="pill-text">${s.total} vacancies${
        meta?.generatedAt ? ` · ${esc(relativeTime(meta.generatedAt))}` : ''
      }</span>`;
    }
  }
  const profile = $('#profileMini');
  if (profile) {
    profile.innerHTML = `<strong>${esc(CANDIDATE.name)}</strong>
      ${CANDIDATE.experienceYears}+ years · ${esc(CANDIDATE.employmentPreference)}<br>
      ₹${CANDIDATE.expectedCtcLpa.min}–${CANDIDATE.expectedCtcLpa.max} LPA · ${esc(CANDIDATE.noticePeriod)}`;
  }
  const feedState = $('#feedState');
  if (feedState) {
    feedState.innerHTML = state.feed
      ? `<span class="dot" style="color:var(--green)"></span> Feed ${esc(relativeTime(state.feed.meta.generatedAt))} · ${esc(
          state.feedPath.split('/').pop(),
        )}`
      : `<span class="dot" style="color:var(--amber)"></span> Waiting for feed`;
  }
}

/* ------------------------------------------------------------------ */
/* render root                                                        */
/* ------------------------------------------------------------------ */

function render() {
  renderNav();
  updateChrome();
  const view = $('#view');
  if (!view) return;

  if (state.loading) {
    view.innerHTML = `<div class="page-head"><div class="title"><h1>Loading dashboard</h1><div class="sub">Reading the published vacancy feed…</div></div></div>
      <div class="skeleton">${'<div class="sk"></div>'.repeat(6)}</div>`;
    return;
  }

  if (state.error && !state.feed) {
    view.innerHTML = `<div class="error-card">
      <h2>Vacancy feed unavailable</h2>
      <p>${esc(state.error)}</p>
      <p class="small">The dashboard loads <code>data/feed.json</code> (built from the published feed) and falls back to <code>data/jobs.json</code>. If the publishing step has not run yet, the files will be missing.</p>
      <div class="row">
        <button class="btn primary" data-action="refresh">Try again</button>
        <a class="btn" href="${ACTIONS_REPO_URL}" target="_blank" rel="noopener noreferrer">Open automation runs ↗</a>
        <a class="btn ghost" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Repository ↗</a>
      </div>
    </div>`;
    return;
  }

  const renderers = {
    overview: renderOverview,
    jobs: renderJobs,
    review: renderReview,
    tracker: renderTracker,
    copilot: renderCopilot,
    automation: renderAutomation,
  };
  (renderers[state.route.name] || renderOverview)();

  const globalQ = $('#globalQ');
  if (globalQ && document.activeElement !== globalQ) globalQ.value = state.appliedFilters.q || '';
}

/* ------------------------------------------------------------------ */
/* overview                                                           */
/* ------------------------------------------------------------------ */

function renderOverview() {
  const s = stats();
  const feed = state.feed;
  const counts = tracker.counts();
  const meta = feed.meta;
  const topJobs = sortJobs(
    allJobs().filter((job) => job.fit === 'strong' || job.fitScore >= 70),
    'fit',
  ).slice(0, 5);

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>Overview</h1>
        <div class="sub">${esc(CANDIDATE.name)} · ${CANDIDATE.experienceYears}+ years · ${esc(
          CANDIDATE.preferredShift,
        )} · ${esc(CANDIDATE.noticePeriod)} joiner · ₹${CANDIDATE.expectedCtcLpa.min}–${
          CANDIDATE.expectedCtcLpa.max
        } LPA expected</div>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-action="refresh" ${state.refreshing ? 'disabled' : ''}>${
          state.refreshing ? 'Refreshing…' : 'Refresh feed'
        }</button>
        <a class="btn" href="${ACTIONS_REPO_URL}" target="_blank" rel="noopener noreferrer">Automation runs ↗</a>
      </div>
    </div>

    <div class="metrics overview">
      ${metric('Discovered vacancies', s.total, `${s.indiaTrack} India · ${s.intlTrack} international`, 'is-accent')}
      ${metric('New today', s.newToday, 'by source date', '')}
      ${metric('Last 7 days', s.last7, 'by source date', '')}
      ${metric('Strong matches', s.strong, 'fit classification', 'is-green')}
      ${metric('Possible matches', s.possible, 'worth a manual look', '')}
      ${metric('Awaiting review', s.reviewHighSignal, `${s.reviewLowSignal} low-signal kept`, 'is-amber')}
      ${metric('Saved jobs', counts.saved ?? counts.byStatus.saved, 'in your tracker', '')}
      ${metric('Applications', counts.submitted, 'submitted by you', '')}
      ${metric('Recruiter responses', counts.responses, 'conversations', '')}
      ${metric('Interviews', counts.interviews, 'incl. offers', 'is-green')}
      ${metric('Offers', counts.offers, 'manual records', 'is-green')}
      ${metric('Feed generated', meta.generatedAt ? relativeTime(meta.generatedAt) : 'Unknown', formatDate(meta.generatedAt), '')}
    </div>

    <div class="grid-2" style="margin-bottom:14px">
      <section class="panel">
        <div class="panel-head">
          <h2>Track A · India onsite / hybrid</h2>
          <span class="pill blue">${s.indiaTrack} vacancies</span>
        </div>
        <div class="panel-body stack">
          <p class="small muted" style="margin:0">Indian city roles, including remote-India positions. Preferred cities: ${esc(
            CANDIDATE.preferredLocations.join(', '),
          )}.</p>
          <div class="row tight">
            <a class="btn primary" href="#/jobs/india" data-action="nav" data-href="jobs/india">Open India track</a>
            <span class="small muted">${allJobs().filter((job) => job.track === 'india' && job.fit === 'strong').length} strong matches</span>
          </div>
        </div>
      </section>
      <section class="panel">
        <div class="panel-head">
          <h2>Track B · International remote</h2>
          <span class="pill violet">${s.intlTrack} vacancies</span>
        </div>
        <div class="panel-body stack">
          <p class="small muted" style="margin:0">Remote roles from employers outside India. India eligibility stays labelled "unverified" until an employer confirms it.</p>
          <div class="row tight">
            <a class="btn primary" href="#/jobs/international" data-action="nav" data-href="jobs/international">Open international track</a>
            <span class="small muted">${allJobs().filter((job) => job.track === 'international' && job.eligibility === 'unverified').length} eligibility unverified</span>
          </div>
        </div>
      </section>
    </div>

    <div class="grid-2">
      <section class="panel">
        <div class="panel-head">
          <h2>Best opportunities in the feed</h2>
          <a class="small" href="#/jobs/all" data-action="nav" data-href="jobs/all">View all</a>
        </div>
        <div class="panel-body">
          ${
            topJobs.length
              ? `<div class="joblist">${topJobs
                  .map(
                    (job) => `<article class="jobcard">
                <div class="jobcard-top">
                  <div class="jobcard-title">
                    <h3><a href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">${esc(job.title)}</a></h3>
                    <div class="jobcard-sub"><span>${esc(job.company)}</span><span class="sep">·</span><span>${esc(
                      job.location,
                    )}</span></div>
                  </div>
                  <div class="scorebox"><div class="score">${job.fitScore || '—'}<span>fit</span></div></div>
                </div>
                <div class="row tight">
                  <span class="pill ${fitTone(job.fit)}">${esc(FIT_LABELS[job.fit])}</span>
                  ${trackPill(job)}
                  <button class="btn sm" data-action="view-job" data-id="${job.id}">Details</button>
                  <a class="btn sm primary" href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
                </div>
              </article>`,
                  )
                  .join('')}</div>`
              : emptyState(
                  'No scored matches yet',
                  'The feed has no vacancy scored as a match. Open the job inbox to review everything that was discovered, including outside-preference records.',
                  '<a class="btn primary" href="#/jobs/all" data-action="nav" data-href="jobs/all">Open job inbox</a>',
                )
          }
        </div>
      </section>

      <div class="stack">
        <section class="panel">
          <div class="panel-head"><h2>Pipeline</h2><a class="small" href="#/tracker" data-action="nav" data-href="tracker">Open tracker</a></div>
          <div class="panel-body">
            <div class="row tight">
              ${PIPELINE.map(
                (stage) =>
                  `<span class="pill ${stage.id === 'offer' ? 'green' : stage.id === 'rejected' ? 'red' : ''}">${esc(
                    stage.label,
                  )} <b>${counts.byStatus[stage.id] || 0}</b></span>`,
              ).join('')}
            </div>
            <p class="small muted" style="margin:10px 0 0">
              ${counts.followUps ? `<b>${counts.followUps}</b> follow-up(s) due. ` : ''}
              Application records stay in this browser on this device. Export them from the tracker to move to another device.
            </p>
          </div>
        </section>

        <section class="panel">
          <div class="panel-head"><h2>Data quality & limitations</h2></div>
          <div class="panel-body stack">
            <div class="notice">
              <strong>${s.dateUnverified}</strong> of ${s.total} vacancies have no verified employer posting date.
              Date filters use the source/aggregator timestamp and say so on every card.
            </div>
            <div class="notice">
              <strong>${s.salaryUndisclosed}</strong> vacancies publish no salary. They stay in the inbox with a
              "Salary Undisclosed" label instead of being hidden.
            </div>
            <div class="notice">
              <strong>${s.reviewHighSignal}</strong> manual-review results plus <strong>${s.reviewLowSignal}</strong>
              low-signal search results were kept out of confirmed vacancies.
            </div>
            <div class="notice warn">
              Discovery quality is owned by the private automation repository. Open the Automation monitor to see
              exactly which sources produced records and which requested portals produced none.
            </div>
          </div>
        </section>
      </div>
    </div>`;
}

/* ------------------------------------------------------------------ */
/* job inbox                                                          */
/* ------------------------------------------------------------------ */

function selectOptions(options, selected, allLabel, allValue = '') {
  return (
    `<option value="${esc(allValue)}">${esc(allLabel)}</option>` +
    options
      .map(
        (option) =>
          `<option value="${esc(option.value)}" ${option.value === selected ? 'selected' : ''}>${esc(
            option.label,
          )}</option>`,
      )
      .join('')
  );
}

function filterForm() {
  const jobs = allJobs();
  const f = state.filters;
  const pending = !filtersEqual(state.filters, state.appliedFilters);
  const activeCount = activeFilterCount(state.appliedFilters);
  const valueOptions = (key) => distinctValues(jobs, key).map((value) => ({ value, label: value }));
  const custom = f.dateRange === 'custom';

  return `<form id="filtersForm">
    <div class="filters">
      <div class="field span-2">
        <label for="fQ">Keyword</label>
        <input type="search" id="fQ" data-filter="q" value="${esc(f.q)}" placeholder="Title, employer, location, source…" autocomplete="off">
      </div>
      <div class="field">
        <label for="fCompany">Company</label>
        <select id="fCompany" data-filter="company">${selectOptions(valueOptions('company'), f.company, 'All companies')}</select>
      </div>
      <div class="field">
        <label for="fLocation">Location</label>
        <select id="fLocation" data-filter="location">${selectOptions(valueOptions('location'), f.location, 'All locations')}</select>
      </div>
      <div class="field">
        <label for="fSource">Source</label>
        <select id="fSource" data-filter="source">${selectOptions(valueOptions('source'), f.source, 'All sources')}</select>
      </div>
      <div class="field">
        <label for="fWorkMode">Work mode</label>
        <select id="fWorkMode" data-filter="workMode">${selectOptions(valueOptions('workMode'), f.workMode, 'Any work mode')}</select>
      </div>
      <div class="field">
        <label for="fEmployment">Employment type</label>
        <select id="fEmployment" data-filter="employmentType">${selectOptions(
          valueOptions('employmentType'),
          f.employmentType,
          'Any employment type',
        )}</select>
      </div>
      <div class="field">
        <label for="fLevel">Experience level</label>
        <select id="fLevel" data-filter="level">${selectOptions(valueOptions('level'), f.level, 'Any level')}</select>
      </div>
      <div class="field">
        <label for="fFit">Job fit</label>
        <select id="fFit" data-filter="fit">${selectOptions(
          [
            { value: 'strong', label: 'Strong Match' },
            { value: 'possible', label: 'Possible Match' },
            { value: 'outside', label: 'Outside Current Preferences' },
            { value: 'unscored', label: 'Not Scored' },
          ],
          f.fit,
          'All fit classifications',
          'all',
        )}</select>
      </div>
      <div class="field">
        <label for="fEligibility">India eligibility</label>
        <select id="fEligibility" data-filter="eligibility">${selectOptions(
          [
            { value: 'eligible', label: 'Eligible' },
            { value: 'india-based', label: 'India-based role' },
            { value: 'unverified', label: 'Unverified' },
            { value: 'ineligible', label: 'Unlikely / ineligible' },
          ],
          f.eligibility,
          'Any eligibility',
          'all',
        )}</select>
      </div>
      <div class="field">
        <label for="fStatus">Application status</label>
        <select id="fStatus" data-filter="status">${selectOptions(
          [
            { value: 'untracked', label: 'Not tracked' },
            ...PIPELINE.map((stage) => ({ value: stage.id, label: stage.label })),
          ],
          f.status,
          'Any status',
          'all',
        )}</select>
      </div>
      <div class="field">
        <label for="fDateRange">Posting date</label>
        <select id="fDateRange" data-filter="dateRange">${selectOptions(
          DATE_OPTIONS.map((option) => ({ value: option.value, label: option.label })),
          f.dateRange,
          'All dates',
          'all',
        )}</select>
      </div>
      <div class="field ${custom ? '' : 'hidden'}" id="customDates">
        <label for="fDateFrom">From</label>
        <input type="date" id="fDateFrom" data-filter="dateFrom" value="${esc(f.dateFrom)}">
      </div>
      <div class="field ${custom ? '' : 'hidden'}" id="customDatesTo">
        <label for="fDateTo">To</label>
        <input type="date" id="fDateTo" data-filter="dateTo" value="${esc(f.dateTo)}">
      </div>
      <div class="field">
        <label for="fSalaryMin">Salary min (LPA)</label>
        <input type="number" id="fSalaryMin" data-filter="salaryMin" min="0" step="0.5" value="${esc(f.salaryMin)}" placeholder="e.g. 8">
      </div>
      <div class="field">
        <label for="fSalaryMax">Salary max (LPA)</label>
        <input type="number" id="fSalaryMax" data-filter="salaryMax" min="0" step="0.5" value="${esc(f.salaryMax)}" placeholder="e.g. 14">
      </div>
      <div class="field">
        <label for="fSort">Sort</label>
        <select id="fSort" data-filter="sort">${selectOptions(
          [
            { value: 'newest', label: 'Newest first' },
            { value: 'oldest', label: 'Oldest first' },
            { value: 'fit', label: 'Best fit score' },
            { value: 'company', label: 'Company A–Z' },
          ],
          f.sort,
          'Newest first',
          'newest',
        )}</select>
      </div>
      <div class="field span-2" style="justify-content:flex-end">
        <label>Include in results</label>
        <div class="row tight">
          <label class="check"><input type="checkbox" data-filter="includeUndisclosedSalary" ${
            f.includeUndisclosedSalary ? 'checked' : ''
          }> Undisclosed salary</label>
          <label class="check"><input type="checkbox" data-filter="includeUndated" ${
            f.includeUndated ? 'checked' : ''
          }> Unverified / no posting date</label>
          <label class="check"><input type="checkbox" data-filter="includeDismissed" ${
            f.includeDismissed ? 'checked' : ''
          }> Dismissed records</label>
        </div>
      </div>
    </div>
    <div class="filter-foot">
      <button class="btn primary" type="submit" id="applyBtn">Apply filters</button>
      <button class="btn" type="button" data-action="reset-filters">Reset filters</button>
      <span id="pendingFlag" class="${pending ? 'pending' : 'small muted'}">${
        pending ? 'Unapplied changes — press Apply filters' : 'Filters applied'
      }</span>
      <span class="spacer"></span>
      <span class="filter-note">${activeCount ? `${activeCount} active filter(s)` : 'No filters set'}</span>
    </div>
  </form>`;
}

function renderJobs() {
  const track = state.route.track;
  const jobs = allJobs();
  const scoped = track === 'all' ? jobs : jobs.filter((job) => job.track === track);
  const applied = { ...state.appliedFilters, track: 'all' };
  const result = filterJobs(scoped, applied, context());
  const pages = Math.max(1, Math.ceil(result.total / PAGE_SIZE));
  state.page = clamp(state.page, 1, pages);
  const start = (state.page - 1) * PAGE_SIZE;
  const pageItems = result.items.slice(start, start + PAGE_SIZE);
  const hidden = result.hidden;
  const pending = !filtersEqual(state.filters, state.appliedFilters);
  const dismissedCount = state.dismissed.size;

  const tabs = [
    { id: 'india', label: 'India onsite / hybrid', total: jobs.filter((job) => job.track === 'india').length },
    { id: 'international', label: 'International remote', total: jobs.filter((job) => job.track === 'international').length },
    { id: 'all', label: 'All tracks', total: jobs.length },
  ];

  const notes = [];
  if (hidden.date) notes.push(`${hidden.date} hidden by the posting-date window${applied.includeUndated ? '' : ' (undated records excluded)'}`);
  if (hidden.salary) notes.push(`${hidden.salary} hidden because salary is undisclosed (enable "Undisclosed salary")`);
  if (hidden.dismissed) notes.push(`${hidden.dismissed} dismissed record(s) hidden (enable "Dismissed records")`);
  if (hidden.status) notes.push(`${hidden.status} hidden by the application-status filter`);
  if (hidden.query || hidden.company || hidden.location || hidden.source || hidden.workMode || hidden.employmentType || hidden.level || hidden.fit || hidden.eligibility || hidden.track) {
    notes.push('Other filters also removed records; Reset filters shows everything.');
  }

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>Job inbox</h1>
        <div class="sub">${scoped.length} vacancies in ${
          track === 'all' ? 'both tracks' : TRACK_LABELS[track]
        } · showing ${result.total} after filters</div>
      </div>
      <div class="page-actions">
        <button class="btn" data-action="refresh" ${state.refreshing ? 'disabled' : ''}>Refresh feed</button>
        <a class="btn" href="#/review" data-action="nav" data-href="review">Manual review (${stats().reviewHighSignal})</a>
      </div>
    </div>

    <section class="panel" style="margin-bottom:12px">
      <div class="tabs" role="tablist" aria-label="Job tracks">
        ${tabs
          .map(
            (tab) => `<a href="#/jobs/${tab.id}" role="tab" data-action="nav" data-href="jobs/${tab.id}" ${
              state.route.track === tab.id ? 'aria-current="page"' : ''
            }>${esc(tab.label)} <span class="count">${tab.total}</span></a>`,
          )
          .join('')}
      </div>
      ${filterForm()}
      <div class="toolbar">
        <span class="results-line"><strong>${result.total ? `${start + 1}–${Math.min(start + PAGE_SIZE, result.total)}` : '0'}</strong> of <strong>${
          result.total
        }</strong> matching · ${scoped.length} in this track · ${jobs.length} total</span>
        <span class="spacer"></span>
        ${pending ? '<span class="pending">Unapplied changes</span>' : ''}
        ${dismissedCount ? `<button class="btn sm ghost" data-action="clear-dismissed">Restore ${dismissedCount} dismissed</button>` : ''}
      </div>
      ${notes.length ? `<div class="filter-foot"><span class="filter-note warn">${esc(notes.join(' · '))}</span></div>` : ''}
    </section>

    ${
      pageItems.length
        ? `<div class="joblist" id="joblist">${pageItems.map(jobCard).join('')}</div>
           ${pager(result.total, state.page, PAGE_SIZE, 'goto-page')}`
        : emptyState(
            scoped.length ? 'No vacancies match these filters' : 'No vacancies in this track yet',
            scoped.length
              ? 'Relax the filters or reset them. Records are never deleted by filtering.'
              : 'The published feed contains no vacancies in this track. Discovery coverage is owned by the automation repository; see the Automation monitor.',
            `<button class="btn primary" data-action="reset-filters">Reset filters</button> <a class="btn" href="#/review" data-action="nav" data-href="review">Open manual review</a>`,
          )
    }`;
}

function jobCard(job) {
  const application = tracker.byJobId(job.id);
  const dismissed = state.dismissed.has(job.id);
  const flags = job.flags.filter((flag) => flag !== 'outside').slice(0, 4);
  return `<article class="jobcard ${dismissed ? 'dismissed' : ''}" data-job="${job.id}">
    <div class="jobcard-top">
      <div class="jobcard-title">
        <h3><a href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">${esc(job.title)}</a></h3>
        <div class="jobcard-sub">
          <span>${esc(job.company)}</span><span class="sep">·</span>
          <span>${esc(job.location)}</span><span class="sep">·</span>
          <span>${esc(job.workMode)}</span><span class="sep">·</span>
          <span>${esc(job.employmentType)}</span>
        </div>
      </div>
      <div class="scorebox">
        <div class="score">${job.fitScore || '—'}<span>fit</span></div>
      </div>
    </div>
    <div class="row tight">
      <span class="pill ${fitTone(job.fit)}">${esc(FIT_LABELS[job.fit])}</span>
      ${trackPill(job)}
      ${postingPill(job)}
      ${salaryPill(job)}
      ${application ? `<span class="pill green">Tracked · ${esc(statusLabel(application.status))}</span>` : ''}
      ${dismissed ? '<span class="pill">Dismissed</span>' : ''}
    </div>
    <div class="tags">
      <span class="tag">Posted <b>${esc(formatDate(job.postedAt))}</b></span>
      <span class="tag">Source <b>${esc(job.source)}</b></span>
      ${job.level && job.level !== 'Unverified' ? `<span class="tag">Level <b>${esc(job.level)}</b></span>` : ''}
      ${flags.map(flagPill).join('')}
    </div>
    <div class="evidence ${job.postingStatus === 'verified' ? '' : 'warn'}">${esc(job.postingEvidence || 'No posting-date evidence published.')}</div>
    <div class="jobcard-foot">
      <span class="meta">Discovered ${esc(relativeTime(job.postedAt))}</span>
      <div class="jobcard-actions">
        <button class="btn sm" data-action="view-job" data-id="${job.id}">View job</button>
        <a class="btn sm primary" href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
        <button class="btn sm" data-action="save-job" data-id="${job.id}">${application?.status === 'saved' ? 'Saved ✓' : 'Save'}</button>
        <button class="btn sm" data-action="track-job" data-id="${job.id}">+ Tracker</button>
        <button class="btn sm" data-action="copilot-job" data-id="${job.id}">Copilot</button>
        <button class="btn sm ghost" data-action="${dismissed ? 'undismiss-job' : 'dismiss-job'}" data-id="${job.id}">${
          dismissed ? 'Restore' : 'Dismiss'
        }</button>
      </div>
    </div>
  </article>`;
}

/* ------------------------------------------------------------------ */
/* manual review                                                      */
/* ------------------------------------------------------------------ */

function renderReview() {
  const review = allReview();
  const s = stats();
  const sourceOptions = distinctValues(review, 'source');

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>Manual review</h1>
        <div class="sub">${review.length} raw search results · ${s.reviewHighSignal} look like vacancies · ${s.reviewLowSignal} low-signal retained</div>
      </div>
      <div class="page-actions">
        <a class="btn" href="#/jobs/all" data-action="nav" data-href="jobs/all">Back to job inbox</a>
      </div>
    </div>

    <div class="notice warn" style="margin-bottom:12px">
      These results are <strong>not confirmed vacancies</strong>. The search engine retained them because it could not
      prove they are job postings, or because they duplicate nothing it has verified. Editorial pages, videos and forum
      threads stay here — never in the job inbox. Open a link and confirm on the employer's site before acting.
    </div>

    <section class="panel">
      <div class="filters" style="grid-template-columns:minmax(0,1fr) 200px auto">
        <div class="field">
          <label for="reviewQ">Search retained results</label>
          <input type="search" id="reviewQ" value="${esc(state.reviewQ)}" placeholder="Title, employer, location…" autocomplete="off">
        </div>
        <div class="field">
          <label for="reviewSource">Source</label>
          <select id="reviewSource">${selectOptions(
            sourceOptions.map((value) => ({ value, label: value })),
            state.reviewSource,
            'All sources',
          )}</select>
        </div>
        <div class="field" style="justify-content:flex-end">
          <label class="check"><input type="checkbox" id="reviewLowSignal" ${
            state.includeLowSignal ? 'checked' : ''
          }> Show low-signal results</label>
        </div>
      </div>
      <div id="reviewResults">${reviewResultsMarkup()}</div>
    </section>`;
}

function reviewResultsMarkup() {
  const review = allReview();
  const visible = filterReview(review, {
    q: state.reviewQ,
    source: state.reviewSource,
    includeLowSignal: state.includeLowSignal,
  });
  const pages = Math.max(1, Math.ceil(visible.length / REVIEW_PAGE_SIZE));
  state.reviewPage = clamp(state.reviewPage, 1, pages);
  const start = (state.reviewPage - 1) * REVIEW_PAGE_SIZE;
  const rows = visible.slice(start, start + REVIEW_PAGE_SIZE);
  return `<div class="toolbar">
      <span class="results-line"><strong>${
        visible.length ? `${start + 1}–${Math.min(start + REVIEW_PAGE_SIZE, visible.length)}` : '0'
      }</strong> of <strong>${visible.length}</strong> retained results</span>
      <span class="spacer"></span>
      <span class="small muted">${stats().reviewLowSignal} low-signal hidden by default</span>
    </div>
    <div class="panel-body">
      ${
        rows.length
          ? `<div class="joblist">${rows
              .map(
                (record) => `<article class="jobcard">
            <div class="jobcard-top">
              <div class="jobcard-title">
                <h3><a href="${esc(record.url)}" target="_blank" rel="noopener noreferrer">${esc(record.title)}</a></h3>
                <div class="jobcard-sub"><span>${esc(record.company)}</span><span class="sep">·</span><span>${esc(
                  record.location,
                )}</span><span class="sep">·</span><span>${esc(record.host || 'unknown host')}</span></div>
              </div>
            </div>
            <div class="row tight">
              <span class="pill amber">${esc(record.vacancyClassification || 'Vacancy status unclear')}</span>
              ${trackPill(record)}
              <span class="tag">Source <b>${esc(record.source)}</b></span>
              <button class="btn sm" data-action="prefill-from-review" data-id="${record.id}">Use in copilot</button>
            </div>
            <div class="evidence">${esc(record.discoveryStatus || record.postingEvidence || 'No further evidence published.')}</div>
            <div class="jobcard-foot">
              <span class="meta">${record.jobLike ? 'Looks job-related — verify manually' : 'Low signal — kept for completeness'}</span>
              <div class="jobcard-actions">
                <a class="btn sm" href="${esc(record.url)}" target="_blank" rel="noopener noreferrer">Open result ↗</a>
              </div>
            </div>
          </article>`,
              )
              .join('')}</div>`
          : emptyState(
              'Nothing to review',
              state.includeLowSignal
                ? 'The feed contains no additional search results.'
                : 'The feed contains no job-like search results outside confirmed vacancies. Enable "Show low-signal results" to see everything retained.',
            )
      }
    </div>
    ${pager(visible.length, state.reviewPage, REVIEW_PAGE_SIZE, 'goto-review-page')}`;
}

/* ------------------------------------------------------------------ */
/* application tracker                                                */
/* ------------------------------------------------------------------ */

function renderTracker() {
  const counts = tracker.counts();
  const persistent = tracker.persistent;

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>Application tracker</h1>
        <div class="sub">${counts.total} application record(s) stored in this browser on this device</div>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-action="new-application">Add application</button>
        <button class="btn" data-action="export-tracker">Export JSON</button>
        <button class="btn" data-action="import-tracker">Import JSON</button>
      </div>
    </div>

    ${
      persistent
        ? ''
        : `<div class="notice warn" style="margin-bottom:12px">This browser is not allowing local storage (private mode or blocked storage). Records will disappear when you close the tab. Use Export before leaving.</div>`
    }

    <div class="metrics" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:12px">
      ${metric('Tracked', counts.total, 'all statuses')}
      ${metric('Submitted', counts.submitted, 'applied or later')}
      ${metric('Responses', counts.responses, 'recruiter contact or later')}
      ${metric('Follow-ups due', counts.followUps, 'by follow-up date')}
    </div>

    <section class="panel" style="margin-bottom:12px">
      <div class="toolbar">
        <input type="search" id="trackerQ" value="${esc(state.trackerQuery)}" placeholder="Search role, company, notes…" style="max-width:320px" aria-label="Search applications">
        <span class="spacer"></span>
        <span class="small muted">Click a card to edit · duplicates are rejected by vacancy URL, job id and company + role</span>
      </div>
      <div class="panel-body">
        <div id="kanbanWrap">${kanbanMarkup()}</div>
      </div>
    </section>

    <div class="notice">
      <strong>Private to this device.</strong> Application status, notes and contact details are never written to the
      public feed and are never sent anywhere by this dashboard. Export the JSON file to move records to another device
      or to keep a backup.
    </div>`;
}

function kanbanMarkup() {
  const query = state.trackerQuery.toLowerCase().trim();
  const applications = tracker.all().filter((application) => {
    if (!query) return true;
    return [application.role, application.company, application.notes, application.nextAction, application.contactName]
      .join(' ')
      .toLowerCase()
      .includes(query);
  });

  return `<div class="kanban">${PIPELINE.map((stage) => {
    const items = applications.filter((application) => application.status === stage.id);
    return `<section class="kcol" aria-label="${esc(stage.label)}">
      <div class="kcol-head">
        <h3>${esc(stage.label)}</h3>
        <span class="count">${items.length}</span>
      </div>
      <div class="kcol-body">
        ${
          items.length
            ? items
                .map((application) => {
                  const followUp =
                    application.followUpDate &&
                    !['rejected', 'closed'].includes(application.status) &&
                    new Date(application.followUpDate).getTime() <= Date.now();
                  return `<button class="kcard" data-action="open-application" data-id="${application.id}">
                    <div class="role">${esc(application.role || 'Role not set')}</div>
                    <div class="co">${esc(application.company || 'Company not set')}</div>
                    <div class="kmeta">
                      ${followUp ? '<span class="pill amber">Follow-up due</span>' : ''}
                      ${application.dateApplied ? `<span class="tag">Applied ${esc(formatDate(application.dateApplied))}</span>` : ''}
                      ${application.nextAction ? `<span class="tag">${esc(application.nextAction.slice(0, 40))}</span>` : ''}
                    </div>
                  </button>`;
                })
                .join('')
            : `<div class="kempty">${query ? 'No match' : esc(stage.hint)}</div>`
        }
      </div>
    </section>`;
  }).join('')}</div>`;
}

/* ------------------------------------------------------------------ */
/* copilot                                                            */
/* ------------------------------------------------------------------ */

function renderCopilot() {
  const result = state.copilot.result;
  const jobOptions = sortJobs(allJobs().filter((job) => job.track !== 'unclassified'), 'fit').slice(0, 250);
  const analysis = result?.analysis;

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>AI application copilot</h1>
        <div class="sub">Runs entirely in this browser · no API key, no upload, no automatic submission</div>
      </div>
      <div class="page-actions">
        <a class="btn" href="${REPO_URL}/blob/main/assets/js/copilot.js" target="_blank" rel="noopener noreferrer">How it generates drafts ↗</a>
      </div>
    </div>

    <div class="notice blue" style="margin-bottom:12px">
      <strong>Human review is required.</strong> Drafts use only your stated profile (${esc(
        String(CANDIDATE.experienceYears),
      )}+ years, ${esc(CANDIDATE.skills.slice(0, 4).join(', '))}…) and the job description you paste. Certifications,
      degrees, employers, dates and achievements are <em>not</em> in the profile, so they appear as placeholders you must
      fill in yourself.
    </div>

    <div class="copilot-grid">
      <section class="panel">
        <div class="panel-head"><h2>Vacancy input</h2></div>
        <div class="panel-body stack">
          <div class="field">
            <label for="cpJob">Start from a vacancy in the feed</label>
            <select id="cpJob">
              <option value="">— Choose a vacancy —</option>
              ${jobOptions
                .map(
                  (job) =>
                    `<option value="${job.id}" ${state.copilot.jobId === job.id ? 'selected' : ''}>${esc(
                      `${job.title} — ${job.company}`,
                    )}</option>`,
                )
                .join('')}
            </select>
          </div>
          <div class="field"><label for="cpTitle">Job title</label><input type="text" id="cpTitle" value="${esc(
            state.copilot.title,
          )}" placeholder="e.g. Senior IT Support Engineer"></div>
          <div class="field"><label for="cpCompany">Company</label><input type="text" id="cpCompany" value="${esc(
            state.copilot.company,
          )}" placeholder="e.g. Example Technologies"></div>
          <div class="grid-2">
            <div class="field"><label for="cpLocation">Location</label><input type="text" id="cpLocation" value="${esc(
              state.copilot.location,
            )}" placeholder="e.g. Pune"></div>
            <div class="field"><label for="cpWorkMode">Work mode</label><input type="text" id="cpWorkMode" value="${esc(
              state.copilot.workMode,
            )}" placeholder="e.g. Hybrid"></div>
          </div>
          <div class="field">
            <label for="cpJd">Paste the job description</label>
            <textarea id="cpJd" rows="10" placeholder="Paste the responsibilities, required skills, shift and location from the posting…">${esc(
              state.copilot.jd,
            )}</textarea>
          </div>
          <div class="row">
            <button class="btn primary" data-action="generate-pack">Generate application pack</button>
            <button class="btn ghost" data-action="clear-copilot">Clear</button>
          </div>
          <p class="small muted" style="margin:0">Copy the description from the employer or portal page. Nothing is
          fetched or transmitted.</p>
        </div>
      </section>

      <div class="stack">
        ${
          result
            ? `<section class="panel">
                <div class="panel-head">
                  <h2>Match analysis</h2>
                  <span class="pill ${analysis.overlapScore >= 60 ? 'green' : analysis.overlapScore >= 35 ? 'amber' : 'red'}">
                    ${analysis.overlapScore}/100 profile overlap
                  </span>
                </div>
                <div class="panel-body stack">
                  <div class="meter" aria-hidden="true"><span style="width:${analysis.overlapScore}%"></span></div>
                  <div>
                    <p class="section-title">Skills matched in this description</p>
                    <div class="kv-chips">${
                      analysis.matched.length
                        ? analysis.matched.map((skill) => `<span class="pill green">${esc(skill)}</span>`).join('')
                        : '<span class="small muted">No profile skill was named in the text you pasted.</span>'
                    }</div>
                  </div>
                  ${
                    analysis.unlistedTools.length
                      ? `<div>
                          <p class="section-title">Mentioned but not in your profile</p>
                          <div class="kv-chips">${analysis.unlistedTools
                            .map((tool) => `<span class="pill amber">${esc(tool)}</span>`)
                            .join('')}</div>
                          <p class="small muted" style="margin:6px 0 0">Do not claim these unless you have used them.</p>
                        </div>`
                      : ''
                  }
                  <dl class="dl">
                    <dt>Experience asked</dt><dd>${analysis.yearsRequired ? `${analysis.yearsRequired}+ years` : 'Not stated in the text'}</dd>
                    <dt>Shift mentioned</dt><dd>${analysis.shiftMentions.length ? esc(analysis.shiftMentions.join(', ')) : 'Not stated'}</dd>
                    <dt>Work mode</dt><dd>${esc(analysis.workMode)}</dd>
                    <dt>Employment</dt><dd>${esc(analysis.employment)}</dd>
                    <dt>Salary in text</dt><dd>${esc(analysis.salaryMention || 'Not stated')}</dd>
                    <dt>Preferred city named</dt><dd>${analysis.locationHints.length ? esc(analysis.locationHints.join(', ')) : 'None of your preferred cities'}</dd>
                  </dl>
                  ${
                    analysis.redFlags.length
                      ? `<div class="notice warn"><strong>Check before applying</strong><ul style="margin:6px 0 0">${analysis.redFlags
                          .map((flag) => `<li>${esc(flag.label)} — ${esc(flag.note)}</li>`)
                          .join('')}</ul></div>`
                      : '<div class="notice">No standard red flags matched this text. That is not a guarantee — read the posting yourself.</div>'
                  }
                  <p class="small muted" style="margin:0">Overlap is a keyword heuristic over your stated skills, not an
                  employer score. The feed's own fit score is separate.</p>
                </div>
              </section>

              ${draftSection('Cover letter', 'cover', result.coverLetter)}
              ${draftSection('Recruiter email', 'email', `${result.messages.email.subject}\n\n${result.messages.email.body}`)}
              ${draftSection('LinkedIn / WhatsApp note', 'linkedin', result.messages.linkedin)}
              ${draftSection('Tailored résumé draft', 'resume', result.resume)}

              <section class="panel">
                <div class="panel-head"><h2>Interview preparation</h2><span class="pill">${result.questions.length} questions</span></div>
                <div class="panel-body stack">
                  ${result.questions
                    .map(
                      (question) => `<div class="qitem">
                        <h4>${esc(question.question)}</h4>
                        <div class="why">${esc(question.why)}</div>
                        <div class="skeleton-note">${esc(question.skeleton)}</div>
                      </div>`,
                    )
                    .join('')}
                </div>
              </section>

              <section class="panel">
                <div class="panel-head"><h2>Before you send</h2></div>
                <div class="panel-body stack">
                  <label class="check"><input type="checkbox" id="reviewedBox"> I have reviewed the generated text and
                    corrected anything that is not true.</label>
                  <ul class="small" style="margin:0">
                    ${result.guardrails.map((line) => `<li>${esc(line)}</li>`).join('')}
                    <li>Add your email and phone before sending; they are intentionally not stored in this public repository.</li>
                  </ul>
                  <p class="small muted" style="margin:0">Generated ${esc(formatDateTime(result.generatedAt))}.</p>
                </div>
              </section>`
            : emptyState(
                'No draft generated yet',
                'Choose a vacancy from the feed or type the role, then paste the job description. The copilot will analyse the fit and draft a cover letter, recruiter messages, a résumé outline grounded in your stated profile, and interview practice questions.',
              )
        }
      </div>
    </div>`;
}

function draftSection(title, key, content) {
  return `<section class="panel">
    <div class="panel-head">
      <h2>${esc(title)}</h2>
      <button class="btn sm" data-action="copy-draft" data-key="${key}">Copy</button>
    </div>
    <div class="panel-body"><pre class="draft" id="draft-${key}">${esc(content)}</pre></div>
  </section>`;
}

/* ------------------------------------------------------------------ */
/* automation monitor                                                 */
/* ------------------------------------------------------------------ */

function renderAutomation() {
  const s = stats();
  const meta = state.feed.meta;
  const counts = state.feed.counts;
  const ageHours = meta.generatedAt
    ? Math.floor((Date.now() - Date.parse(meta.generatedAt)) / 3_600_000)
    : null;
  const freshness =
    ageHours === null
      ? { label: 'Unknown', tone: '' }
      : ageHours <= 48
        ? { label: 'Fresh', tone: 'green' }
        : ageHours <= 168
          ? { label: 'Aging', tone: 'amber' }
          : { label: 'Stale', tone: 'red' };

  $('#view').innerHTML = `
    <div class="page-head">
      <div class="title">
        <h1>Automation monitor</h1>
        <div class="sub">What the published feed proves — and what a static page cannot see</div>
      </div>
      <div class="page-actions">
        <a class="btn" href="${ACTIONS_REPO_URL}" target="_blank" rel="noopener noreferrer">Open workflow runs ↗</a>
        <a class="btn" href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Dashboard repo ↗</a>
      </div>
    </div>

    <div class="metrics" style="grid-template-columns:repeat(4,minmax(0,1fr));margin-bottom:12px">
      ${metric('Last successful feed build', meta.generatedAt ? relativeTime(meta.generatedAt) : 'Unknown', formatDateTime(meta.generatedAt))}
      ${metric('Feed freshness', freshness.label, ageHours === null ? 'no timestamp' : `${ageHours} h old`, freshness.tone === 'green' ? 'is-green' : freshness.tone === 'amber' ? 'is-amber' : freshness.tone === 'red' ? 'is-red' : '')}
      ${metric('Records discovered', s.total + allReview().length, `${s.total} vacancies · ${allReview().length} review`)}
      ${metric('Duplicates removed', s.duplicatesRemoved, 'identical URL or title + employer')}
    </div>

    <div class="grid-2" style="margin-bottom:14px">
      <section class="panel">
        <div class="panel-head"><h2>Workflow status</h2></div>
        <div class="panel-body">
          <dl class="dl">
            <dt>Feed publishing</dt>
            <dd><span class="pill green">Published &amp; reachable</span> — this page fetched <span class="mono">${esc(
              state.feedPath,
            )}</span></dd>
            <dt>Last search execution</dt>
            <dd>${meta.generatedAt ? esc(formatDateTime(meta.generatedAt)) : 'Not published in the feed'}</dd>
            <dt>Records discovered</dt>
            <dd>${s.total + allReview().length} (${s.total} vacancies, ${allReview().length} review results)</dd>
            <dt>Duplicate records</dt>
            <dd>${s.duplicatesRemoved} collapsed before display${
              counts.duplicateJobs ? ` · ${counts.duplicateJobs} inside the vacancy list` : ''
            }</dd>
            <dt>Rejected non-jobs</dt>
            <dd>${s.reviewLowSignal} low-signal results kept out of the vacancy list (${counts.invalidReview} unreadable rows dropped)</dd>
            <dt>Last error</dt>
            <dd>Not published in the feed. GitHub Actions logs hold run errors; this page cannot read them without a token.</dd>
            <dt>Next scheduled run</dt>
            <dd>None enabled — the discovery workflow triggers on manual dispatch only (no <span class="mono">schedule:</span> block, audited 2 Dec 2026).</dd>
          </dl>
        </div>
      </section>

      <section class="panel">
        <div class="panel-head"><h2>Manual search</h2></div>
        <div class="panel-body stack">
          <p class="small muted" style="margin:0">A static public page cannot trigger a workflow securely: that needs a
          GitHub token, and a token in frontend code would be exposed to everyone. Start the run in GitHub instead, then
          press Refresh here.</p>
          <a class="btn primary" href="${ACTIONS_REPO_URL}" target="_blank" rel="noopener noreferrer">Run discovery in GitHub Actions ↗</a>
          <button class="btn" data-action="refresh" ${state.refreshing ? 'disabled' : ''}>Refresh feed in this page</button>
          <div class="notice">
            <strong>Free infrastructure.</strong> Discovery runs on GitHub Actions scheduled-free manual dispatch; hosting
            is GitHub Pages. No VPS, database, paid API or browser-automation service is involved.
          </div>
        </div>
      </section>
    </div>

    <section class="panel" style="margin-bottom:14px">
      <div class="panel-head"><h2>Source coverage in the current feed</h2><span class="small muted">As published, not as requested</span></div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>Source</th><th class="num">Vacancies</th><th class="num">Review results</th><th>Newest record</th></tr></thead>
          <tbody>
            ${s.sources
              .map(
                (source) => `<tr>
                  <td>${esc(source.name)}</td>
                  <td class="num">${source.jobs}</td>
                  <td class="num">${source.review}</td>
                  <td>${source.latest ? esc(formatDate(source.latest)) : '<span class="muted">not published</span>'}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel">
      <div class="panel-head"><h2>Requested portals</h2><span class="small muted">Honest coverage check</span></div>
      <div class="table-wrap">
        <table class="data">
          <thead><tr><th>Portal</th><th>Status in this feed</th><th class="num">Records</th></tr></thead>
          <tbody>
            ${s.coverage
              .map(
                (portal) => `<tr>
                  <td>${esc(portal.label)}</td>
                  <td>${
                    portal.count
                      ? `<span class="pill green">Present</span>`
                      : `<span class="pill amber">No records yet</span>`
                  }</td>
                  <td class="num">${portal.count}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      <div class="panel-foot">
        <span class="small muted">Missing portals are a discovery-engine gap, not a dashboard filter. Fixing them belongs in
        the private automation repository; this dashboard will display any records that are published.</span>
      </div>
    </section>`;
}

/* ------------------------------------------------------------------ */
/* drawers                                                            */
/* ------------------------------------------------------------------ */

function openDrawer(html) {
  const root = $('#drawerRoot');
  const panel = $('#drawerPanel');
  panel.innerHTML = html;
  root.hidden = false;
  state.drawerOpen = true;
  document.body.style.overflow = 'hidden';
  const focusTarget = panel.querySelector('input, select, textarea, button, a');
  if (focusTarget) focusTarget.focus({ preventScroll: true });
}

function closeDrawer() {
  const root = $('#drawerRoot');
  root.hidden = true;
  $('#drawerPanel').innerHTML = '';
  state.drawerOpen = false;
  document.body.style.overflow = '';
}

function openJobDrawer(job) {
  if (!job) return;
  const application = tracker.byJobId(job.id);
  openDrawer(`
    <div class="drawer-head">
      <div>
        <div class="tiny muted">${esc(job.company)} · ${esc(job.source)}</div>
        <h2 id="drawerTitle">${esc(job.title)}</h2>
      </div>
      <button class="icon-btn" data-action="close-drawer" aria-label="Close details">✕</button>
    </div>
    <div class="drawer-body">
      <div class="row tight">
        <span class="pill ${fitTone(job.fit)}">${esc(FIT_LABELS[job.fit])}${job.fitScore ? ` · ${job.fitScore}` : ''}</span>
        ${trackPill(job)}
        ${postingPill(job)}
        ${eligibilityPill(job)}
        ${salaryPill(job)}
      </div>

      <dl class="dl">
        <dt>Company</dt><dd>${esc(job.company)}</dd>
        <dt>Location</dt><dd>${esc(job.location)}</dd>
        <dt>Work mode</dt><dd>${esc(job.workMode)}</dd>
        <dt>Employment</dt><dd>${esc(job.employmentType)}</dd>
        <dt>Experience level</dt><dd>${esc(job.level)}</dd>
        <dt>Salary evidence</dt><dd>${esc(job.salaryText)}</dd>
        <dt>Posted (source)</dt><dd>${esc(formatDate(job.postedAt))} · ${esc(
          job.postingStatus === 'verified' ? 'verified' : job.postingStatus === 'aggregator' ? 'aggregator date' : 'unverified',
        )}</dd>
        <dt>Date evidence</dt><dd>${esc(job.postingEvidence || 'Not published')}</dd>
        <dt>Discovered</dt><dd>${esc(job.ageDays === null ? 'Unknown' : `${job.ageDays} day(s) before the feed build`)}</dd>
        <dt>Source</dt><dd>${esc(job.source)}</dd>
        <dt>Employer check</dt><dd>${esc(job.employerStatus || 'Not published')}</dd>
        <dt>Discovery status</dt><dd>${esc(job.discoveryStatus || 'Not published')}</dd>
        <dt>Classification</dt><dd>${esc(job.vacancyClassification || 'Not published')}</dd>
        <dt>Original link</dt><dd><a href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">${esc(
          job.host,
        )} ↗</a></dd>
        <dt>Tracker</dt><dd>${application ? esc(statusLabel(application.status)) : 'Not tracked'}</dd>
      </dl>

      <div class="tags">${job.flags.map(flagPill).join('')}</div>

      <div class="notice warn">
        Verify the vacancy on the employer's own page before applying. Salary, shift, work mode and India eligibility are
        shown exactly as the feed published them — "unverified" means nobody confirmed it.
      </div>
    </div>
    <div class="drawer-foot">
      <a class="btn primary" href="${esc(job.url)}" target="_blank" rel="noopener noreferrer">Apply on source ↗</a>
      <button class="btn" data-action="save-job" data-id="${job.id}">Save</button>
      <button class="btn" data-action="track-job" data-id="${job.id}">Add to tracker</button>
      <button class="btn" data-action="copilot-job" data-id="${job.id}">Generate assistance</button>
      <button class="btn ghost" data-action="${state.dismissed.has(job.id) ? 'undismiss-job' : 'dismiss-job'}" data-id="${
        job.id
      }">${state.dismissed.has(job.id) ? 'Restore' : 'Dismiss'}</button>
      <button class="btn ghost" data-action="close-drawer">Close</button>
    </div>`);
}

function applicationForm(application, prefill = {}) {
  const app = {
    id: '',
    jobId: '',
    role: '',
    company: '',
    url: '',
    location: '',
    source: '',
    salary: '',
    dateFound: new Date().toISOString().slice(0, 10),
    dateApplied: '',
    contactName: '',
    contactEmail: '',
    contactPhone: '',
    followUpDate: '',
    notes: '',
    nextAction: '',
    status: 'saved',
    ...prefill,
    ...(application || {}),
  };
  const isNew = !application;
  return `<form id="applicationForm" data-id="${esc(app.id)}" data-jobid="${esc(app.jobId)}">
    <div class="drawer-head">
      <div>
        <div class="tiny muted">${isNew ? 'New record' : 'Editing record'}</div>
        <h2 id="drawerTitle">${esc(isNew ? 'Add application' : app.role || 'Application')}</h2>
      </div>
      <button class="icon-btn" type="button" data-action="close-drawer" aria-label="Close">✕</button>
    </div>
    <div class="drawer-body">
      <div class="form-grid">
        <div class="field full"><label for="apRole">Role</label><input id="apRole" name="role" value="${esc(app.role)}" required></div>
        <div class="field full"><label for="apCompany">Company</label><input id="apCompany" name="company" value="${esc(
          app.company,
        )}" required></div>
        <div class="field full"><label for="apUrl">Job URL (https)</label><input id="apUrl" name="url" type="url" value="${esc(
          app.url,
        )}" placeholder="https://…"></div>
        <div class="field"><label for="apStatus">Status</label><select id="apStatus" name="status">${PIPELINE.map(
          (stage) => `<option value="${stage.id}" ${stage.id === app.status ? 'selected' : ''}>${esc(stage.label)}</option>`,
        ).join('')}</select></div>
        <div class="field"><label for="apSalary">Salary</label><input id="apSalary" name="salary" value="${esc(app.salary)}" placeholder="e.g. ₹10 LPA"></div>
        <div class="field"><label for="apDateFound">Date found</label><input id="apDateFound" name="dateFound" type="date" value="${esc(
          String(app.dateFound).slice(0, 10),
        )}"></div>
        <div class="field"><label for="apDateApplied">Date applied</label><input id="apDateApplied" name="dateApplied" type="date" value="${esc(
          String(app.dateApplied).slice(0, 10),
        )}"></div>
        <div class="field"><label for="apFollowUp">Follow-up date</label><input id="apFollowUp" name="followUpDate" type="date" value="${esc(
          String(app.followUpDate).slice(0, 10),
        )}"></div>
        <div class="field"><label for="apNext">Next action</label><input id="apNext" name="nextAction" value="${esc(
          app.nextAction,
        )}" placeholder="e.g. Follow up with recruiter"></div>
        <div class="field"><label for="apContact">Contact name</label><input id="apContact" name="contactName" value="${esc(
          app.contactName,
        )}"></div>
        <div class="field"><label for="apEmail">Contact email</label><input id="apEmail" name="contactEmail" type="email" value="${esc(
          app.contactEmail,
        )}"></div>
        <div class="field"><label for="apPhone">Contact phone</label><input id="apPhone" name="contactPhone" type="tel" value="${esc(
          app.contactPhone,
        )}"></div>
        <div class="field full"><label for="apLocation">Location</label><input id="apLocation" name="location" value="${esc(
          app.location,
        )}"></div>
        <div class="field full"><label for="apNotes">Notes</label><textarea id="apNotes" name="notes" rows="4">${esc(
          app.notes,
        )}</textarea></div>
      </div>
      <p class="small muted" style="margin:0">Saved in this browser only. Contact details you type here are never
      published.</p>
    </div>
    <div class="drawer-foot">
      <button class="btn primary" type="submit">Save record</button>
      <button class="btn ghost" type="button" data-action="close-drawer">Cancel</button>
      ${isNew ? '' : `<button class="btn danger" type="button" data-action="delete-application" data-id="${esc(app.id)}">Delete</button>`}
    </div>
  </form>`;
}

function openApplicationDrawer(id, prefill = {}) {
  const application = id ? applicationById(id) : null;
  if (id && !application) {
    toast('That application record no longer exists.');
    return;
  }
  openDrawer(applicationForm(application, prefill));
}

/* ------------------------------------------------------------------ */
/* actions                                                            */
/* ------------------------------------------------------------------ */

function applyFilters() {
  state.appliedFilters = normalizeFilters(state.filters);
  state.filters = normalizeFilters(state.filters);
  persistFilters();
  state.page = 1;
  render();
  toast('Filters applied');
}

function resetFilters() {
  state.filters = { ...DEFAULT_FILTERS };
  state.appliedFilters = { ...DEFAULT_FILTERS };
  persistFilters();
  state.page = 1;
  render();
  toast('Filters reset');
}

function quickSave(job, status) {
  if (!job) return;
  const existing = tracker.byJobId(job.id);
  if (existing) {
    if (existing.status === status) {
      toast(`Already ${statusLabel(status).toLowerCase()} in your tracker.`);
      return;
    }
    const result = tracker.setStatus(existing.id, status);
    toast(result.ok ? `Moved to ${statusLabel(status)}.` : result.error);
    render();
    return;
  }
  const result = tracker.addFromJob(job, { status });
  toast(result.ok ? `Added to tracker as ${statusLabel(status)}.` : result.error);
  render();
}

function dismissJob(job, dismissed) {
  if (!job) return;
  if (dismissed) state.dismissed.add(job.id);
  else state.dismissed.delete(job.id);
  saveDismissed();
  if (state.drawerOpen) openJobDrawer(job);
  render();
  toast(dismissed ? 'Dismissed from the active view. The record is kept.' : 'Restored to the active view.');
}

function prefillCopilot(job) {
  if (!job) return;
  state.copilot = {
    title: job.title,
    company: job.company,
    location: job.location,
    workMode: job.workMode,
    jobId: job.id,
    jd: state.copilot.jd || '',
    result: null,
  };
}

function currentDraft(key) {
  const result = state.copilot.result;
  if (!result) return '';
  switch (key) {
    case 'cover':
      return result.coverLetter;
    case 'linkedin':
      return result.messages.linkedin;
    case 'email':
      return `${result.messages.email.subject}\n\n${result.messages.email.body}`;
    case 'resume':
      return result.resume;
    default:
      return '';
  }
}

async function copyText(value, message = 'Copied to clipboard.') {
  const textValue = String(value ?? '');
  if (!textValue) return;
  try {
    await navigator.clipboard.writeText(textValue);
    toast(message);
  } catch {
    const area = document.createElement('textarea');
    area.value = textValue;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    try {
      document.execCommand('copy');
      toast(message);
    } catch {
      toast('Copy failed — select the text and copy it manually.');
    }
    area.remove();
  }
}

function collectCopilot() {
  const next = { ...state.copilot };
  const fields = {
    title: '#cpTitle',
    company: '#cpCompany',
    location: '#cpLocation',
    workMode: '#cpWorkMode',
    jd: '#cpJd',
  };
  for (const [key, selector] of Object.entries(fields)) {
    const element = $(selector);
    if (element) next[key] = element.value;
  }
  const jobSelect = $('#cpJob');
  if (jobSelect?.value) next.jobId = jobSelect.value;
  state.copilot = next;
  return next;
}

function generatePack() {
  const input = collectCopilot();
  if (input.jd.trim().length < 40) {
    toast('Paste more of the job description (at least a few lines) so the analysis has something to read.');
    return;
  }
  const job = {
    title: input.title.trim(),
    company: input.company.trim(),
    location: input.location.trim(),
    workMode: input.workMode.trim(),
  };
  state.copilot.result = buildApplicationPack({ job, jd: input.jd });
  render();
  toast('Draft generated locally — review every line.');
  const panel = $('#draft-cover');
  if (panel) panel.scrollIntoView?.({ block: 'start' });
}

function formValues(form) {
  const values = {};
  for (const element of form.elements) {
    if (!element.name) continue;
    values[element.name] = element.type === 'checkbox' ? element.checked : element.value;
  }
  return values;
}

function saveApplicationForm(form) {
  const data = formValues(form);
  if (data.url && !safeHttpsUrl(data.url)) {
    toast('Job URL must be a valid https link.');
    return;
  }
  const result = tracker.save({
    ...data,
    id: form.dataset.id || '',
    jobId: form.dataset.jobid || '',
  });
  if (!result.ok) {
    toast(result.error || 'The record could not be saved.');
    return;
  }
  closeDrawer();
  render();
  toast('Application saved on this device.');
}

const ACTIONS = {
  nav(element) {
    $('#sidebar')?.classList.remove('open');
    $('#menuBtn')?.setAttribute('aria-expanded', 'false');
    navigate(element.dataset.href || 'overview');
  },
  refresh() {
    loadFeed(true);
  },
  'view-job': (element) => openJobDrawer(jobById(element.dataset.id)),
  'save-job': (element) => quickSave(jobById(element.dataset.id), 'saved'),
  'track-job': (element) => {
    const job = jobById(element.dataset.id);
    if (!job) return;
    const existing = tracker.byJobId(job.id);
    if (existing) {
      closeDrawer();
      navigate('tracker');
      toast('Already tracked — opening your pipeline.');
      return;
    }
    openApplicationDrawer(null, {
      jobId: job.id,
      company: job.company,
      role: job.title,
      url: job.url,
      location: job.location,
      salary: job.salary.disclosed ? job.salaryText : 'Not disclosed',
      source: job.source,
      dateFound: new Date().toISOString().slice(0, 10),
      status: 'to_apply',
    });
  },
  'dismiss-job': (element) => dismissJob(jobById(element.dataset.id), true),
  'undismiss-job': (element) => dismissJob(jobById(element.dataset.id), false),
  'clear-dismissed': () => {
    state.dismissed.clear();
    saveDismissed();
    render();
    toast('All dismissed records restored.');
  },
  'copilot-job': (element) => {
    const job = jobById(element.dataset.id);
    prefillCopilot(job);
    closeDrawer();
    navigate('copilot');
  },
  'prefill-from-review': (element) => {
    const record = allReview().find((item) => item.id === element.dataset.id);
    if (!record) return;
    state.copilot = {
      title: record.title,
      company: record.company,
      location: record.location,
      workMode: record.workMode,
      jobId: '',
      jd: state.copilot.jd || '',
      result: null,
    };
    navigate('copilot');
  },
  'goto-page': (element) => {
    state.page = Number(element.dataset.page) || 1;
    render();
    window.scrollTo({ top: 0 });
  },
  'goto-review-page': (element) => {
    state.reviewPage = Number(element.dataset.page) || 1;
    render();
    window.scrollTo({ top: 0 });
  },
  'reset-filters': resetFilters,
  'open-application': (element) => openApplicationDrawer(element.dataset.id),
  'new-application': () => openApplicationDrawer(null),
  'delete-application': (element) => {
    if (!window.confirm('Delete this application record? This cannot be undone.')) return;
    const result = tracker.remove(element.dataset.id);
    if (!result.ok) {
      toast(result.error);
      return;
    }
    closeDrawer();
    render();
    toast('Application removed.');
  },
  'close-drawer': closeDrawer,
  'export-tracker': () => {
    const records = tracker.all();
    if (!records.length) {
      toast('There is nothing to export yet.');
      return;
    }
    downloadFile(`career-os-applications-${new Date().toISOString().slice(0, 10)}.json`, tracker.exportJson());
    toast('Exported. Keep this file private.');
  },
  'import-tracker': () => $('#importFile').click(),
  'generate-pack': generatePack,
  'copy-draft': async (element) => copyText(currentDraft(element.dataset.key)),
  'clear-copilot': () => {
    state.copilot = { title: '', company: '', location: '', workMode: '', jd: '', jobId: '', result: null };
    render();
    toast('Copilot cleared.');
  },
};

function setDraftFilter(element) {
  const key = element.dataset.filter;
  if (!key) return;
  const value = element.type === 'checkbox' ? element.checked : element.value;
  state.filters = { ...state.filters, [key]: value };
  if (key === 'dateRange') {
    const show = value === 'custom';
    $('#customDates')?.classList.toggle('hidden', !show);
    $('#customDatesTo')?.classList.toggle('hidden', !show);
  }
  const pending = !filtersEqual(state.filters, state.appliedFilters);
  const flag = $('#pendingFlag');
  if (flag) {
    flag.textContent = pending ? 'Unapplied changes — press Apply filters' : 'Filters applied';
    flag.className = pending ? 'pending' : 'small muted';
  }
}

const refreshKanban = debounce(() => {
  const wrap = $('#kanbanWrap');
  if (wrap) wrap.innerHTML = kanbanMarkup();
}, 180);

/* ------------------------------------------------------------------ */
/* events                                                             */
/* ------------------------------------------------------------------ */

function bindGlobalEvents() {
  window.addEventListener('hashchange', () => {
    state.route = parseRoute();
    state.page = 1;
    state.reviewPage = 1;
    if (state.route.name !== 'copilot') closeDrawer();
    render();
    window.scrollTo({ top: 0 });
  });

  document.addEventListener('click', (event) => {
    const element = event.target.closest('[data-action]');
    if (!element) return;
    const action = ACTIONS[element.dataset.action];
    if (!action) return;
    event.preventDefault();
    action(element, event);
  });

  const filterHandler = (event) => {
    const element = event.target.closest('[data-filter]');
    if (element) setDraftFilter(element);
  };
  document.addEventListener('input', filterHandler);
  document.addEventListener('change', filterHandler);

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'filtersForm') {
      event.preventDefault();
      applyFilters();
      return;
    }
    if (event.target.id === 'applicationForm') {
      event.preventDefault();
      saveApplicationForm(event.target);
    }
  });

  document.addEventListener('change', (event) => {
    const target = event.target;
    if (target.id === 'reviewSource') {
      state.reviewSource = target.value;
      state.reviewPage = 1;
      render();
    }
    if (target.id === 'reviewLowSignal') {
      state.includeLowSignal = target.checked;
      state.reviewPage = 1;
      render();
    }
    if (target.id === 'cpJob') {
      const job = jobById(target.value);
      if (job) {
        state.copilot.jobId = job.id;
        const map = { '#cpTitle': job.title, '#cpCompany': job.company, '#cpLocation': job.location, '#cpWorkMode': job.workMode };
        for (const [selector, value] of Object.entries(map)) {
          const field = $(selector);
          if (field) field.value = value;
        }
      }
    }
    if (target.id === 'importFile' && target.files?.[0]) {
      const file = target.files[0];
      const reader = new FileReader();
      reader.onload = () => {
        const result = tracker.importJson(String(reader.result || ''));
        if (!result.ok) {
          toast(result.error);
        } else {
          render();
          toast(`Imported ${result.imported} record(s); ${result.skipped} duplicate(s) skipped.`);
        }
        target.value = '';
      };
      reader.readAsText(file);
    }
  });

  document.addEventListener('input', (event) => {
    if (event.target.id === 'reviewQ') {
      state.reviewQ = event.target.value;
      state.reviewPage = 1;
      const box = $('#reviewResults');
      if (box) box.innerHTML = reviewResultsMarkup();
    }
    if (event.target.id === 'trackerQ') {
      state.trackerQuery = event.target.value;
      refreshKanban();
    }
  });

  $('#globalSearch')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = $('#globalQ')?.value?.trim() || '';
    state.filters = { ...state.filters, q: value };
    state.appliedFilters = { ...state.appliedFilters, q: value };
    persistFilters();
    state.page = 1;
    if (state.route.name === 'jobs') render();
    else navigate('jobs/all');
  });

  $('#themeBtn')?.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = state.theme;
    storage.setItem(STORAGE_KEYS.theme, state.theme);
    toast(`Theme: ${state.theme}`);
  });

  $('#refreshBtn')?.addEventListener('click', () => loadFeed(true));

  $('#menuBtn')?.addEventListener('click', () => {
    const sidebar = $('#sidebar');
    const open = sidebar?.classList.toggle('open');
    $('#menuBtn')?.setAttribute('aria-expanded', String(Boolean(open)));
  });

  $('#drawerRoot')?.addEventListener('click', (event) => {
    if (event.target.id === 'drawerRoot') closeDrawer();
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && state.drawerOpen) closeDrawer();
  });

  window.addEventListener('online', () => toast('Back online.'));
  window.addEventListener('offline', () => toast('Offline — showing the feed already loaded in this tab.'));
}
