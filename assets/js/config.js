/**
 * Candidate configuration and dashboard constants.
 *
 * Privacy boundary: this file is served publicly. It intentionally contains no
 * phone number, email address, home address, employer history, résumé text or
 * applications. Only professional preferences and skills the candidate shared
 * for matching/drafting live here.
 */

export const CANDIDATE = Object.freeze({
  name: 'Shahezad Sayyad Mohammad',
  headline: 'IT Support Engineer · End User Computing · Microsoft 365',
  experienceYears: 8,
  lastCtcLpa: 7.5,
  expectedCtcLpa: Object.freeze({ min: 10, max: 12 }),
  noticePeriod: 'Immediate',
  employmentPreference: 'Permanent',
  preferredShift: 'Night shift',
  preferredLocations: Object.freeze([
    'Pune',
    'Hyderabad',
    'Nagpur',
    'Mumbai',
    'Bengaluru',
    'Remote India',
  ]),
  targetRoles: Object.freeze([
    'IT Support Engineer',
    'Senior IT Support Engineer',
    'Service Desk Analyst',
    'Desktop Support Engineer',
    'EUC Engineer',
    'Infrastructure Support Engineer',
    'L2 Support Engineer',
    'IT Operations Engineer',
    'Microsoft 365 Administrator',
    'End User Computing Specialist',
  ]),
  skills: Object.freeze([
    'Active Directory',
    'Microsoft 365',
    'Windows Server',
    'Entra ID',
    'Intune',
    'SCCM',
    'Group Policy (GPO)',
    'Exchange Online',
    'ServiceNow',
    'BMC Remedy',
    'ITIL',
    'PowerShell',
    'Endpoint management',
  ]),
  contact: Object.freeze({ email: '', phone: '', city: '' }),
  /** Facts the generator is never allowed to add because the profile has none. */
  undisclosed: Object.freeze([
    'Certifications',
    'Degrees and education',
    'Employer names and dates',
    'Team sizes managed',
    'Quantified achievements',
  ]),
});

/** How a skill may appear in a job description. First entry is the display name. */
export const SKILL_ALIASES = Object.freeze({
  'Active Directory': ['active directory', 'ad ds', 'ad administration', 'adds'],
  'Microsoft 365': ['microsoft 365', 'm365', 'office 365', 'o365', 'ms365'],
  'Windows Server': ['windows server', 'server 2016', 'server 2019', 'server 2022', 'windows server administration'],
  'Entra ID': ['entra id', 'azure ad', 'azure active directory', 'aad'],
  Intune: ['intune', 'microsoft intune', 'endpoint manager', 'mem'],
  SCCM: ['sccm', 'mecm', 'configmgr', 'configuration manager'],
  'Group Policy (GPO)': ['group policy', 'gpo', 'gpos'],
  'Exchange Online': ['exchange online', 'exchange 2019', 'exchange server', 'exo'],
  ServiceNow: ['servicenow', 'service now', 'snow'],
  'BMC Remedy': ['bmc remedy', 'remedy', 'remedyforce', 'bmc helix'],
  ITIL: ['itil', 'itil v3', 'itil 4', 'it service management'],
  PowerShell: ['powershell', 'ps scripting', 'pwsh'],
  'Endpoint management': ['endpoint management', 'endpoint security', 'device management', 'mdm', 'uem', 'patch management'],
});

/** Portals the brief asks for. Coverage is reported from what the feed really contains. */
export const REQUESTED_SOURCES = Object.freeze([
  { id: 'linkedin', label: 'LinkedIn', hosts: ['linkedin.com'] },
  { id: 'naukri', label: 'Naukri', hosts: ['naukri.com'] },
  { id: 'indeed', label: 'Indeed India', hosts: ['indeed.com', 'indeed.co.in'] },
  { id: 'foundit', label: 'Foundit', hosts: ['foundit.in', 'monsterindia.com'] },
  { id: 'glassdoor', label: 'Glassdoor India', hosts: ['glassdoor.co.in', 'glassdoor.com'] },
  { id: 'ambitionbox', label: 'AmbitionBox', hosts: ['ambitionbox.com'] },
  { id: 'greenhouse', label: 'Greenhouse', hosts: ['greenhouse.io', 'boards.greenhouse.io'] },
  { id: 'lever', label: 'Lever', hosts: ['lever.co', 'jobs.lever.co'] },
]);

/** Hosts that publish vacancies (used to separate vacancies from editorial links). */
export const JOB_HOSTS = Object.freeze([
  'linkedin.com', 'naukri.com', 'indeed.com', 'indeed.co.in', 'foundit.in',
  'monsterindia.com', 'glassdoor.co.in', 'glassdoor.com', 'ambitionbox.com',
  'greenhouse.io', 'lever.co', 'ashbyhq.com', 'myworkdayjobs.com',
  'smartrecruiters.com', 'jobvite.com', 'icims.com', 'taleo.net',
  'successfactors.com', 'workday.com', 'himalayas.app', 'jobicy.com',
  'remotive.com', 'weworkremotely.com', 'wellfound.com', 'cutshort.in',
  'instahyre.com', 'hirist.tech', 'timesjobs.com', 'shine.com', 'monster.com',
  'dice.com', 'builtin.com', 'ycombinator.com', 'workatastartup.com',
  'remote.co', 'workingnomads.com', 'flexjobs.com', 'upwork.com',
]);

/** Hosts that are almost never a vacancy even when a search returns them. */
export const MEDIA_HOSTS = Object.freeze([
  'reddit.com', 'youtube.com', 'youtu.be', 'medium.com', 'quora.com',
  'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'pinterest.com',
  'wikipedia.org', 'tiktok.com', 'threads.net', 'substack.com', 'blogspot.com',
  'wordpress.com', 'tumblr.com', 'spotify.com', 'netflix.com', 'imdb.com',
]);

export const ROLE_KEYWORDS =
  /\b(it support|service ?desk|help ?desk|desktop support|end user|end-user|euc|endpoint|infrastructure support|l[12] support|it operations|microsoft 365|m365|office 365|windows admin|sysadmin|system administrator|technical support|application support|active directory|intune|sccm|workplace support|it service|service delivery|noc|field service)\b/i;

export const NOISE_KEYWORDS =
  /\b(wallpaper|gameplay|walkthrough|warframe|song|lyrics|recipe|cricket score|box office|download apk|torrent|porn|dating|streaming|netflix|movie review|reddit|meme)\b/i;

export const INTERNATIONAL_HINTS =
  /\b(international|anywhere|worldwide|global remote|remote worldwide|emea|apac|latam|usa|u\.s\.|united states|canada|united kingdom|great britain|england|scotland|ireland|germany|france|netherlands|spain|portugal|poland|sweden|norway|denmark|finland|switzerland|austria|belgium|italy|australia|new zealand|singapore|uae|united arab emirates|dubai|abu dhabi|saudi|qatar|kuwait|bahrain|oman|japan|south korea|china|hong kong|taiwan|philippines|malaysia|indonesia|thailand|vietnam|south africa|brazil|mexico|argentina|chile|colombia|israel|turkey|egypt|nigeria|kenya)\b/i;

export const INDIA_CITY =
  /\b(pune|pimpri|chinchwad|hyderabad|secunderabad|nagpur|mumbai|navi mumbai|thane|bengaluru|bangalore|chennai|delhi|new delhi|noida|greater noida|gurugram|gurgaon|faridabad|ghaziabad|kolkata|ahmedabad|gandhinagar|jaipur|kochi|cochin|trivandrum|thiruvananthapuram|coimbatore|madurai|indore|bhopal|lucknow|kanpur|chandigarh|mohali|surat|vadodara|mysuru|mysore|visakhapatnam|vijayawada|nashik|aurangabad|goa|dehradun|bhubaneswar|patna|raipur|jodhpur|udaipur|guwahati|siliguri|warangal|tirupati)\b/i;

export const SALARY_UNKNOWN =
  /(not disclosed|undisclosed|unverified|not mentioned|unknown|n\/a|competitive)/i;

/** Application pipeline, in lifecycle order. */
export const PIPELINE = Object.freeze([
  { id: 'saved', label: 'Saved', hint: 'Shortlisted, not actioned yet' },
  { id: 'to_apply', label: 'To Apply', hint: 'Ready to submit' },
  { id: 'applied', label: 'Applied', hint: 'Submitted by you' },
  { id: 'recruiter_contacted', label: 'Recruiter Contacted', hint: 'In conversation' },
  { id: 'interview', label: 'Interview', hint: 'Interview scheduled or in progress' },
  { id: 'offer', label: 'Offer', hint: 'Offer received' },
  { id: 'rejected', label: 'Rejected', hint: 'Closed by employer' },
  { id: 'closed', label: 'Closed', hint: 'Withdrawn, expired or duplicate' },
]);

/** Statuses that count as a submitted application. */
export const SUBMITTED_STATUSES = Object.freeze([
  'applied',
  'recruiter_contacted',
  'interview',
  'offer',
  'rejected',
]);

export const STORAGE_KEYS = Object.freeze({
  tracker: 'career-os.applications.v2',
  filters: 'career-os.filters.v2',
  dismissed: 'career-os.dismissed.v1',
  theme: 'career-os.theme.v1',
  copilot: 'career-os.copilot-draft.v1',
});

export const FEED_PATHS = Object.freeze(['data/feed.json', 'data/jobs.json']);

export const PAGE_SIZE = 20;
export const REVIEW_PAGE_SIZE = 20;

export const ACTIONS_REPO_URL =
  'https://github.com/Shahezadprince/shahezad-job-automation/actions';
export const REPO_URL =
  'https://github.com/Shahezadprince/shahezad-career-dashboard';
