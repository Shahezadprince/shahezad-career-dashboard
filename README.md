# Career Command Center — job-search dashboard

A mobile-first, static dashboard for IT support job discovery, filtering, application tracking and
application drafting. It reads the sanitized vacancy feed published by the private discovery engine;
it does not run discovery itself and it never submits applications.

- **Live site:** <https://shahezadprince.github.io/shahezad-career-dashboard/>
- **Private discovery engine:** `Shahezadprince/shahezad-job-automation`
- **Related automation workspace:** `Shahezadprince/career-ops-cloud`

No server, database, paid API, paid AI API, VPS or browser-automation service is used. Hosting is
GitHub Pages and discovery runs on GitHub Actions.

## How the pieces fit

```
private engine (Python, GitHub Actions, manual dispatch)
        │  builds a privacy-filtered feed
        ▼
data/jobs.json  ──(dashboard workflow)──►  data/feed.json
        │                                     │  de-duplicated, empty fields removed
        └──────────────►  static dashboard  ◄─┘  (compact derivative, same records)
```

- `data/jobs.json` is the published feed and the source of truth. It is written by the private
  automation repository; nothing in this repository modifies it.
- `data/feed.json` is generated from it by `scripts/build-feed.mjs` (see
  `.github/workflows/feed.yml`). It removes only exact duplicate URLs (the current feed carries
  ~6,900 repeats) and empty fields, which took a 9.2 MB feed to 1.9 MB. The dashboard prefers it and
  falls back to `data/jobs.json`; a `HEAD` freshness check falls back to the full feed if the compact
  file is behind.
- If neither file exists the dashboard shows an error state with a link to the workflow.

## Dashboard sections

| Route | What it does |
| --- | --- |
| `#/overview` | Counts computed from the feed (total, new today, last 7 days, strong/possible matches, awaiting review) plus tracker counts, track split, best opportunities and data-quality notes. |
| `#/jobs/india`, `#/jobs/international`, `#/jobs/all` | Job inbox with track tabs, filters, pagination, job cards and a detail drawer. |
| `#/review` | Search results the engine could not confirm as vacancies, kept separately with a low-signal toggle. |
| `#/tracker` | Eight-stage application pipeline with local storage, duplicate prevention, follow-up dates, notes, contacts and JSON export/import. |
| `#/copilot` | Browser-only application drafting: match analysis, cover letter, recruiter email, LinkedIn note, résumé outline, interview questions and answer skeletons. |
| `#/automation` | Feed freshness, record counts, duplicates removed, source coverage, requested-portal gaps and the workflow's real trigger configuration. |

### Two separate tracks

- **Track A — India onsite / hybrid:** any vacancy located in India, including remote-India roles.
- **Track B — International remote:** remote roles whose employer is outside India. A parenthetical
  such as "(India eligibility checked)" describes the candidate, not the job, and is never used to
  classify an overseas remote job as an India role.

India eligibility is labelled `eligible`, `unverified` or `unlikely` from the published evidence.
Nothing is inferred beyond that text.

### Never silently dropped

Vacancies are labelled, not removed, for: undisclosed salary, salary below target, location outside
preferred cities, different experience level, age over 30 days, unverified posting date, unclear
employment type, low fit, or unverified India eligibility. The filter panel reports how many records
each filter hid and can include undated or salary-undisclosed records. Dismissing a vacancy hides it
from the active view only.

## Filters

Keyword, company, location, source, work mode, employment type, experience level, fit, India
eligibility, application status, salary range (LPA), posting date (all / 24h / 7 / 30 / 90 / custom)
and sort. The default window is the last 30 days.

Filters are applied only when **Apply filters** is pressed; the toolbar shows when edits are
unapplied, and the result line always reflects the records actually displayed. **Reset filters**
restores the defaults.

Posting dates are labelled `verified`, `aggregator date only`, `unverified` or `missing`; an
aggregator update timestamp is never presented as the employer's posting date.

## Application tracker

Records live in `localStorage` on the device (`career-os.applications.v2`). Duplicate prevention uses
the vacancy id, the canonical URL, then company + role. Status changes set the applied date
automatically the first time a record reaches a submitted stage. Export/import JSON moves records
between devices or keeps a backup.

There is no sync service: a different phone or browser starts with an empty tracker. This is a
deliberate no-backend, no-paid-service limitation.

## AI application copilot

`assets/js/copilot.js` is deterministic, runs entirely in the browser and makes no network calls.
It matches the job text against the skills in `assets/js/config.js`, flags tooling the profile does
not list, detects common red flags, and drafts a cover letter, recruiter messages, a résumé outline
and interview questions.

It never adds certifications, degrees, employers, dates or achievements — the profile contains none,
so they appear as explicit `[Add …]` placeholders and review items. There is no submit action.

## Candidate configuration

`assets/js/config.js` holds the professional profile: name, 8+ years, ₹7.5 LPA current CTC,
₹10–12 LPA expected, immediate notice, permanent employment preference, night shift, preferred
cities and skills. Email and phone are intentionally empty; add them locally before sending drafts.
The file is public, so do not add contact details, employer history, résumé text or application data
to it.

## Development

No build step is required for the dashboard itself; dependencies are development-only.

```bash
npm ci            # jsdom for the DOM smoke test (dev dependency)
npm test          # 49 tests: feed, filters, tracker, copilot, DOM smoke
npm run build:feed
npm run serve     # http://localhost:3000
```

## Verification performed

- `npm test`: 49 tests, all passing. This includes a jsdom smoke test that loads `index.html`, runs
  the real module against the real published feed, and checks that overview counts equal feed
  records, that a filter's result count equals the rendered cards, that the international track
  contains no India onsite cards, that saving a vacancy stores exactly one record, that a tracker
  form submission persists and reloads, and that the copilot draft contains no invented credentials.
- `npm run build:feed`: 89 jobs and 3,179 unique review results from 10,092 published rows,
  1.88 MB (79.4% smaller).
- Not verified here: pixel rendering and mobile layout in a real browser (this sandbox cannot launch
  Chromium or take screenshots), and a live GitHub Pages deployment of this branch. The layout should
  be confirmed on the phone after merging.

## Deployment

1. Merge the development branch into `main`.
2. `.github/workflows/pages.yml` deploys the repository root to GitHub Pages on every push to `main`.
3. `.github/workflows/feed.yml` runs the tests and rebuilds `data/feed.json` when `data/jobs.json`
   changes (the bot push from the private engine triggers it).
4. The private engine publishes `data/jobs.json` here with its `CAREER_DASHBOARD_TOKEN` secret; that
   token is scoped to this repository only and never reaches the browser.

## Security and privacy

- No token, API key or secret is stored in frontend code or committed here.
- All external vacancy links are validated as `https` before rendering; external text is escaped.
- The dashboard is `noindex, nofollow`; the feed itself is public, so it contains only allow-listed
  vacancy fields.
- Application records, notes, contacts and drafts never leave the browser.
- Automatic application submission is absent by design. The discovery workflow runs with
  `AUTO_APPLY_ENABLED=false`.

## Known gaps (owned by the discovery engine)

These cannot be fixed from this repository and are reported honestly in the Automation monitor:

- The current feed has 89 vacancies, only 6 of them in Indian cities. LinkedIn, Naukri, Indeed,
  Foundit, Glassdoor, AmbitionBox, Greenhouse and Lever produce **no** records in it; sources present
  are Himalayas API, Jobicy API and Bing RSS (review results only).
- 10,092 review rows contain 6,913 duplicate URLs and no fit scoring; 516 are explicitly flagged
  non-vacancy media links.
- The `shahezad-job-automation` README states the direct ATS scanner was removed, so direct ATS
  records cannot appear until that scanner is restored.
- `career-ops-cloud` is a separate private wrapper around upstream career-ops with manual
  `doctor/scan/evaluate/pipeline` modes. It does not publish a normalized feed, so this dashboard does
  not consume it. Wiring it in would mean giving it a feed-publishing step in the same shape as
  `tools/build_public_dashboard_data.py`.
- The discovery workflow has no `schedule:` trigger (manual dispatch only), so the monitor shows
  "Next scheduled run: none".
- A static public page cannot trigger the workflow securely: that would require a GitHub token in
  the browser. The monitor links to the Actions page instead.
