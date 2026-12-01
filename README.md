# Career OS — Public Dashboard

Static public vacancy dashboard. The source automation and candidate records remain in the private repository:

- Private source: https://github.com/Shahezadprince/shahezad-job-automation
- Dashboard URL after Pages is enabled: https://shahezadprince.github.io/shahezad-career-dashboard/

## Privacy boundary

Only vacancy fields from an explicit allow-list are published: title, company, location, HTTPS vacancy URL, source, posting-date evidence, fit score, salary evidence, employment type, job level, work mode, employer verification status and discovery status.

Candidate name/contact details, résumé, credentials, application ledger, application statuses, browser data, and secrets must never be published here.

## Deployment

GitHub Pages is deployed from `main` by `.github/workflows/pages.yml`. The private, manually triggered job-discovery workflow copies only the sanitized `dashboard/data/jobs.json` file to this repository after a successful run. Its publishing credential must be a fine-grained token scoped only to this public repository with Contents read/write permission.

No server, paid API, or VPS is required.
## Refresh behavior

The dashboard does not run searches or refresh on a timer. Start the manual job-discovery workflow in the private repository, wait for publishing to complete, then select **Reload page** on the dashboard.
