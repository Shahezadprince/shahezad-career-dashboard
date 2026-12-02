/**
 * Local application copilot.
 *
 * Everything here runs in the browser: no AI API, no network calls, no résumé
 * upload. Drafts are assembled from the published vacancy text and the facts in
 * config.js only. Anything the profile does not state (certifications, degrees,
 * employer history, achievements) is emitted as an explicit placeholder or a
 * review item, never as a claim.
 */

import { CANDIDATE, SKILL_ALIASES } from './config.js';

const OTHER_TOOLS = [
  'AWS', 'Azure', 'GCP', 'VMware', 'Citrix', 'JAMF', 'Jamf Pro', 'LAN', 'WAN', 'VPN',
  'Firewall', 'Linux', 'Python', 'SQL', 'Salesforce', 'SAP', 'Oracle', 'Kubernetes',
  'Docker', 'VoIP', 'Avaya', 'Cisco', 'Meraki', 'Sophos', 'CrowdStrike', 'SentinelOne',
  'Netskope', 'Zscaler', 'Azure Virtual Desktop', 'AVD', 'SharePoint', 'Teams',
  'OneDrive', 'Conditional Access', 'Autopilot', 'BitLocker', 'WSUS', 'MSI', 'macOS',
  'Windows 11', 'Windows 10', 'Okta', 'Freshservice', 'Jira', 'Ivanti', 'ManageEngine',
  'Zendesk', 'IIS', 'DNS', 'DHCP', 'TCP/IP', 'MFA',
];

const RED_FLAGS = [
  {
    match: /us work authorization|authori[sz]ed to work in the (us|united states)|must be a us citizen|w-?2 only/i,
    label: 'Requires US work authorization',
    note: 'Confirm before applying; an India-based applicant may not qualify.',
  },
  {
    match: /must (be )?(currently )?(located|residing|based) in the (us|uk|eu|united states|united kingdom|europe)/i,
    label: 'Requires residence outside India',
    note: 'The posting asks for a local residence; India eligibility is not confirmed.',
  },
  {
    match: /security clearance|active clearance|polygraph/i,
    label: 'Security clearance required',
    note: 'Clearance requirements are usually country-specific.',
  },
  {
    match: /\b(1[2-9]|[2-9]\d)\s*\+?\s*(years|yrs)/i,
    label: 'Experience requirement above your 8+ years',
    note: 'Worth applying only if the rest of the stack matches closely.',
  },
  {
    match: /commission[- ]only|uncapped commission|must buy|purchase your own|investment required/i,
    label: 'Commission-only or purchase required',
    note: 'Check the compensation structure before spending time.',
  },
  {
    match: /\b(fresher|0\s*-\s*1 year|entry level only)\b/i,
    label: 'Entry-level requirement',
    note: 'May be below your experience level.',
  },
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentions(haystack, term) {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(term.toLowerCase())}([^a-z0-9]|$)`, 'i').test(haystack);
}

function uniqueBy(list, key) {
  const seen = new Set();
  return list.filter((item) => {
    const value = key(item);
    if (seen.has(value)) return false;
    seen.add(value);
    return true;
  });
}

function splitList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** Analyse a vacancy description against the profile. Pure and deterministic. */
export function analyseJob({ job = {}, jd = '', profile = CANDIDATE } = {}) {
  const description = String(jd ?? '');
  const haystack = `${job.title || ''} ${job.company || ''} ${job.location || ''} ${description}`.toLowerCase();

  const matched = profile.skills.filter((skill) =>
    (SKILL_ALIASES[skill] || [skill.toLowerCase()]).some((alias) => haystack.includes(alias)),
  );
  const unlistedTools = OTHER_TOOLS.filter(
    (tool) => mentions(haystack, tool) && !profile.skills.some((skill) => mentions(tool.toLowerCase(), skill.toLowerCase())),
  );

  const yearMatch = description.match(/\b(\d{1,2})\s*\+?\s*(?:years?|yrs?)\b/i) ||
    description.match(/\b(?:minimum|at least)\s+(\d{1,2})\b/i);
  const yearsRequired = yearMatch ? Number(yearMatch[1]) : null;

  const shiftMentions = [];
  if (/\bnight shift|night shifts|graveyard\b/i.test(description)) shiftMentions.push('Night shift');
  if (/\brotational shift|rotating shift|24\s*\/\s*7|247\b/i.test(description)) shiftMentions.push('Rotational / 24x7');
  if (/\bday shift|general shift\b/i.test(description)) shiftMentions.push('Day / general shift');
  if (/\bus shift|est\b|\bcst\b|\bpst\b/i.test(description)) shiftMentions.push('US hours');
  if (/\buk shift|gmt\b|\bbst\b/i.test(description)) shiftMentions.push('UK hours');

  const salaryMatch = description.match(
    /(?:₹|inr|rs\.?)\s*[\d,.]+\s*(?:lpa|lakhs?|lacs?|per month|\/month|pm|per annum|p\.a\.)?|(?:usd|\$)\s*[\d,.]+\s*(?:k|per year|\/yr|annually)?/i,
  );

  const locationHints = profile.preferredLocations.filter((place) =>
    haystack.includes(place.toLowerCase()),
  );

  const workMode = /hybrid/i.test(haystack)
    ? 'Hybrid'
    : /on-?site|work from office|wfo/i.test(haystack)
      ? 'On-site'
      : /remote|work from home|wfh|anywhere/i.test(haystack)
        ? 'Remote'
        : job.workMode || 'Unverified';

  const redFlags = RED_FLAGS.filter((flag) => flag.match.test(description)).map(
    ({ label, note }) => ({ label, note }),
  );

  const employment = /permanent|full[\s-]?time/i.test(description)
    ? 'Permanent / full-time'
    : /contract|contractor|freelance/i.test(description)
      ? 'Contract'
      : 'Not stated';

  const responsibilities = description
    .split(/\n+/)
    .map((line) => line.replace(/^\s*[-•*\d.)]+\s*/, '').trim())
    .filter((line) => line.length > 30 && line.length < 240)
    .slice(0, 8);

  const skillCoverage = profile.skills.length
    ? Math.round((matched.length / profile.skills.length) * 100)
    : 0;
  const rawScore =
    matched.length * 9 +
    (yearsRequired && yearsRequired <= profile.experienceYears ? 12 : 0) +
    (locationHints.length ? 8 : 0) +
    (shiftMentions.length ? 4 : 0) -
    redFlags.length * 12;
  const overlapScore = Math.max(0, Math.min(100, rawScore));

  return {
    matched,
    unlistedTools,
    missingFromProfile: unlistedTools,
    yearsRequired,
    yearsGap:
      yearsRequired && yearsRequired > profile.experienceYears
        ? yearsRequired - profile.experienceYears
        : 0,
    shiftMentions,
    salaryMention: salaryMatch ? salaryMatch[0].trim() : '',
    locationHints,
    workMode,
    employment,
    redFlags,
    responsibilities,
    overlapScore,
    skillCoverage,
    descriptionLength: description.trim().length,
    hasDescription: description.trim().length >= 60,
    unknownFacts: profile.undisclosed,
  };
}

function companyAddress(job) {
  return job.company ? ` at ${job.company}` : '';
}

export function buildCoverLetter({ job = {}, analysis, profile = CANDIDATE } = {}) {
  const role = job.title || 'the advertised role';
  const skills = analysis.matched.length ? analysis.matched : [...profile.skills].slice(0, 5);
  const openers = [
    `I am writing to apply for the ${role} position${companyAddress(job)}.`,
    `I would like to be considered for the ${role} role${companyAddress(job)}.`,
  ];
  const shiftLine =
    analysis.shiftMentions.length && /night/i.test(analysis.shiftMentions.join(' '))
      ? ` I am comfortable with the night shift mentioned in the posting.`
      : '';
  const locationLine = analysis.locationHints.length
    ? ` I am available in ${splitList(analysis.locationHints)}.`
    : '';
  const availability = /^immediate$/i.test(profile.noticePeriod)
    ? `I am available to join immediately (notice period: ${profile.noticePeriod}).`
    : `My notice period is ${profile.noticePeriod}.`;
  const toolLine = analysis.unlistedTools.length
    ? ` I also noticed the role refers to ${splitList(analysis.unlistedTools.slice(0, 4))}; I would welcome the chance to walk through my relevant exposure during an interview.`
    : '';

  return [
    'Dear Hiring Team,',
    '',
    `${openers[0]} I bring ${profile.experienceYears}+ years of hands-on IT support experience, with day-to-day work across ${splitList(skills.slice(0, 5))}.`,
    '',
    `My background covers ${splitList(profile.skills.slice(0, 6))}. I work from the service desk outward: taking ownership of incidents, documenting the resolution and escalating with the detail an L3 or vendor team needs.${shiftLine}`,
    '',
    `I am looking for a ${profile.employmentPreference.toLowerCase()} role. ${availability} My expected compensation is ₹${profile.expectedCtcLpa.min}–${profile.expectedCtcLpa.max} LPA; my current CTC is ₹${profile.lastCtcLpa} LPA.${locationLine}${toolLine}`,
    '',
    'I would be glad to discuss how my experience fits your team. Thank you for your time and consideration.',
    '',
    'Regards,',
    profile.name,
    profile.contact.email || '[add email]',
    profile.contact.phone || '[add phone]',
  ].join('\n');
}

export function buildRecruiterMessage({ job = {}, analysis, profile = CANDIDATE, channel = 'linkedin' } = {}) {
  const role = job.title || 'the advertised role';
  const company = job.company || 'your company';
  const skills = (analysis.matched.length ? analysis.matched : profile.skills).slice(0, 4);

  if (channel === 'linkedin') {
    const short = `Hi, I'm ${profile.name.split(' ')[0]}, an IT support engineer with ${profile.experienceYears}+ years in ${splitList(skills)}. I'm interested in the ${role} role at ${company}. Immediate joiner, open to ${profile.preferredLocations.slice(0, 3).join('/')}. Happy to share details.`;
    return short.length <= 300 ? short : `${short.slice(0, 292).trim()}…`;
  }

  const subject = `Application: ${role} — ${profile.name}`;
  const body = [
    'Hello,',
    '',
    `I am interested in the ${role} role at ${company}. I have ${profile.experienceYears}+ years of IT support experience covering ${splitList(skills)}.`,
    '',
    `Availability: ${profile.noticePeriod} joiner · Preferred locations: ${splitList(profile.preferredLocations)} · Expected CTC: ₹${profile.expectedCtcLpa.min}–${profile.expectedCtcLpa.max} LPA.`,
    '',
    'Could you let me know the next step in the process?',
    '',
    'Regards,',
    profile.name,
  ].join('\n');
  return { subject, body };
}

export function buildResumeDraft({ job = {}, analysis, profile = CANDIDATE } = {}) {
  const prioritised = uniqueBy(
    [...analysis.matched, ...profile.skills.filter((skill) => !analysis.matched.includes(skill))],
    (skill) => skill,
  );
  return [
    `# ${profile.name}`,
    `${profile.headline}`,
    '',
    `**Target role:** ${job.title || 'IT support role'}${companyAddress(job)}`,
    '',
    '## Profile summary (draft)',
    `IT support professional with ${profile.experienceYears}+ years of experience across ${splitList(prioritised.slice(0, 6))}. Comfortable owning incidents end to end, documenting fixes and supporting end users across Windows endpoints, Microsoft 365 and identity administration.`,
    '',
    '## Core skills — ordered for this vacancy',
    ...prioritised.map((skill) => `- ${skill}`),
    '',
    '## Selected strengths for this role',
    ...prioritised.slice(0, 5).map(
      (skill) => `- **${skill}** — add one real example of how you used it (ticket type, scale, outcome).`,
    ),
    '',
    '## Experience',
    '- [Add employer name, job title, city, start and end dates]',
    '- [Add 2–3 achievements you can verify: ticket volume, SLA or first-contact-resolution figures, migration size, sites supported]',
    '',
    '## Education and certifications',
    '- [Add only the qualifications you actually hold]',
    '',
    '> This draft deliberately contains no employer history, certification or achievement because the dashboard profile has none. Fill these in yourself before sending.',
  ].join('\n');
}

const ROLE_QUESTIONS = [
  {
    id: 'ticket-flow',
    question: 'Walk me through how you handle a P1 incident from first contact to closure.',
    why: 'Tests triage, communication and escalation discipline.',
    skeleton:
      'Use a real P1 you worked. State the impact, how you triaged it, who you escalated to, how you communicated with users, and how the closure note was written. Only quote SLA or timing figures you can verify.',
  },
  {
    id: 'escalation',
    question: 'When do you escalate instead of continuing to troubleshoot yourself?',
    why: 'Tests judgement and ownership boundaries.',
    skeleton:
      'Describe a case where you escalated. Explain the signal that triggered it (impact, missing access, vendor dependency) and what you handed over.',
  },
  {
    id: 'documentation',
    question: 'How do you keep knowledge articles and ticket notes useful for the next engineer?',
    why: 'Tests documentation habits and service-desk maturity.',
    skeleton:
      'Describe your note structure (symptom, cause, fix, verification). Mention a real article or runbook you wrote if you have one.',
  },
  {
    id: 'priority',
    question: 'Two users report outages at the same time. How do you decide what to handle first?',
    why: 'Tests prioritisation under pressure.',
    skeleton:
      'Explain your ranking criteria (business impact, number of users, workaround availability) and give a real example of the call you made.',
  },
];

const BEHAVIOURAL_QUESTIONS = [
  {
    id: 'difficult-user',
    question: 'Tell me about a time you handled an frustrated user or a difficult stakeholder.',
    why: 'Tests empathy and de-escalation.',
    skeleton:
      'STAR: Situation (real ticket), Task (what you owned), Action (what you said and did), Result (resolution and what you changed afterwards). Avoid inventing quotes.',
  },
  {
    id: 'learning',
    question: 'How do you pick up a technology you have not used before?',
    why: 'Tests learning approach as tools change.',
    skeleton:
      'Name a tool you actually learned on the job, how you learned it (vendor docs, lab, shadowing) and the first task you completed with it.',
  },
  {
    id: 'shift',
    question: 'This role includes night shifts. How do you manage handovers and alertness across a night rotation?',
    why: 'Matches your stated night-shift preference.',
    skeleton:
      'Describe your real handover routine: what you document at shift end, how you flag open tickets, and how you have handled a night escalation.',
  },
];

const SKILL_QUESTIONS = {
  'Active Directory': 'How do you troubleshoot an account that cannot authenticate to the domain?',
  'Microsoft 365': 'A user cannot sign in to Microsoft 365 but their password works on-premises. How do you investigate?',
  'Windows Server': 'What do you check first when a Windows Server role stops responding?',
  'Entra ID': 'How do you handle conditional access or MFA failures for a remote user?',
  Intune: 'A device fails to receive an Intune configuration profile. How do you trace it?',
  SCCM: 'How would you find out why a software deployment did not reach a collection?',
  'Group Policy (GPO)': 'A GPO is not applying to one OU. How do you isolate the cause?',
  'Exchange Online': 'How do you troubleshoot mail flow for a single user versus the whole tenant?',
  ServiceNow: 'How do you keep an incident record useful for audit and for the next engineer?',
  'BMC Remedy': 'How do you handle a ticket that has been reassigned several times without resolution?',
  ITIL: 'How do incident and problem management differ in your day-to-day work?',
  PowerShell: 'Describe a repetitive task you automated with PowerShell and what the script did.',
  'Endpoint management': 'How do you handle a fleet of endpoints that missed a patch cycle?',
};

export function buildInterviewQuestions({ job = {}, analysis } = {}) {
  const skillQuestions = (analysis.matched.length ? analysis.matched : [])
    .filter((skill) => SKILL_QUESTIONS[skill])
    .slice(0, 4)
    .map((skill) => ({
      id: `skill-${skill}`,
      question: SKILL_QUESTIONS[skill],
      why: `Checks practical ${skill} depth for ${job.title || 'this role'}.`,
      skeleton:
        'Answer with a real case: the symptom, the check you ran first, what the cause turned out to be, and how you verified the fix. Do not quote tools or systems you have not used.',
    }));

  return [...skillQuestions, ...ROLE_QUESTIONS.slice(0, 2), ...BEHAVIOURAL_QUESTIONS.slice(0, 2)];
}

export function buildApplicationPack({ job = {}, jd = '', profile = CANDIDATE } = {}) {
  const analysis = analyseJob({ job, jd, profile });
  return {
    analysis,
    coverLetter: buildCoverLetter({ job, analysis, profile }),
    messages: {
      linkedin: buildRecruiterMessage({ job, analysis, profile, channel: 'linkedin' }),
      email: buildRecruiterMessage({ job, analysis, profile, channel: 'email' }),
    },
    resume: buildResumeDraft({ job, analysis, profile }),
    questions: buildInterviewQuestions({ job, analysis }),
    generatedAt: new Date().toISOString(),
    guardrails: [
      'Generated in your browser from this vacancy text and your stated profile. Nothing was sent anywhere.',
      'No certifications, degrees, employers, dates or achievements were added. The profile does not contain them.',
      'Review every line before use. You submit applications yourself; this dashboard never applies automatically.',
    ],
  };
}
