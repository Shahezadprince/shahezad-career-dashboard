import test from 'node:test';
import assert from 'node:assert/strict';

import { CANDIDATE } from '../assets/js/config.js';
import {
  analyseJob,
  buildApplicationPack,
  buildCoverLetter,
  buildRecruiterMessage,
  buildResumeDraft,
  buildInterviewQuestions,
} from '../assets/js/copilot.js';

const JOB = { title: 'Senior IT Support Engineer', company: 'Example Technologies', location: 'Pune', workMode: 'Hybrid' };

const JD = `We are hiring a Senior IT Support Engineer for our Pune office.
Responsibilities:
- Administer Active Directory, Group Policy and Exchange Online for 900 users.
- Manage Microsoft 365, Intune and SCCM deployments across Windows 11 endpoints.
- Handle P1 incidents in ServiceNow and follow ITIL processes.
- Write PowerShell automation for recurring support tasks.
Requirements:
- 5+ years of experience in desktop and service desk support.
- Night shift availability is required.
- Candidates must be authorized to work in the US.`;

test('analysis matches profile skills and flags gaps', () => {
  const analysis = analyseJob({ job: JOB, jd: JD });
  assert.ok(analysis.matched.includes('Active Directory'));
  assert.ok(analysis.matched.includes('ServiceNow'));
  assert.ok(analysis.matched.includes('Intune'));
  assert.equal(analysis.yearsRequired, 5);
  assert.equal(analysis.yearsGap, 0);
  assert.ok(analysis.shiftMentions.includes('Night shift'));
  assert.ok(analysis.locationHints.includes('Pune'));
  assert.ok(analysis.redFlags.some((flag) => /US work authorization/i.test(flag.label)));
  assert.ok(analysis.overlapScore > 0 && analysis.overlapScore <= 100);
  assert.equal(analysis.hasDescription, true);
});

test('analysis reports tooling that the profile does not list', () => {
  const analysis = analyseJob({ job: JOB, jd: 'Must know VMware, Citrix and JAMF for this role.' });
  assert.ok(analysis.unlistedTools.includes('VMware'));
  assert.ok(analysis.unlistedTools.includes('Citrix'));
  assert.ok(analysis.unlistedTools.includes('JAMF'));
});

test('cover letter uses only profile facts and the vacancy details', () => {
  const analysis = analyseJob({ job: JOB, jd: JD });
  const letter = buildCoverLetter({ job: JOB, analysis });
  assert.ok(letter.includes('Senior IT Support Engineer'));
  assert.ok(letter.includes('Example Technologies'));
  assert.ok(letter.includes('8+ years'));
  assert.ok(letter.includes('Immediate'));
  assert.ok(letter.includes('₹10–12 LPA'));
  assert.ok(letter.includes(CANDIDATE.name));
  assert.equal(/certified|certification|B\.?Sc|MBA|I have led a team|increased .* by \d+%/i.test(letter), false);
});

test('a missing job description produces no invented skills in the letter', () => {
  const analysis = analyseJob({ job: { title: 'IT Support Engineer', company: 'Acme' }, jd: '' });
  const letter = buildCoverLetter({ job: { title: 'IT Support Engineer', company: 'Acme' }, analysis });
  assert.ok(letter.includes('IT Support Engineer'));
  assert.equal(letter.includes('AWS'), false);
  assert.equal(analysis.hasDescription, false);
});

test('recruiter messages respect channel limits', () => {
  const analysis = analyseJob({ job: JOB, jd: JD });
  const linkedin = buildRecruiterMessage({ job: JOB, analysis, channel: 'linkedin' });
  assert.ok(linkedin.length <= 300);
  assert.ok(linkedin.includes('Example Technologies'));
  const email = buildRecruiterMessage({ job: JOB, analysis, channel: 'email' });
  assert.ok(email.subject.includes('Senior IT Support Engineer'));
  assert.ok(email.body.includes('Immediate'));
});

test('résumé draft keeps undisclosed facts as explicit placeholders', () => {
  const analysis = analyseJob({ job: JOB, jd: JD });
  const resume = buildResumeDraft({ job: JOB, analysis });
  assert.ok(resume.includes('## Core skills'));
  assert.ok(resume.includes('Active Directory'));
  assert.ok(resume.includes('[Add employer name, job title, city, start and end dates]'));
  assert.ok(resume.includes('This draft deliberately contains no employer history'));
  assert.equal(/AWS Certified|Microsoft Certified: |Bachelor of /i.test(resume), false);
});

test('interview questions are role- and skill-specific with answer skeletons', () => {
  const analysis = analyseJob({ job: JOB, jd: JD });
  const questions = buildInterviewQuestions({ job: JOB, analysis });
  assert.ok(questions.length >= 5);
  assert.ok(questions.every((question) => question.question && question.skeleton));
  assert.ok(questions.some((question) => /Active Directory|Intune|SCCM|ServiceNow|Microsoft 365/i.test(question.question)));
});

test('the full pack states its guardrails and never claims auto-submission', () => {
  const pack = buildApplicationPack({ job: JOB, jd: JD });
  assert.ok(pack.coverLetter && pack.resume && pack.questions.length);
  assert.equal(pack.guardrails.length, 3);
  assert.ok(pack.guardrails.some((line) => /never applies automatically/i.test(line)));
  assert.ok(pack.guardrails.some((line) => /No certifications/i.test(line)));
  const serialised = JSON.stringify(pack).toLowerCase();
  assert.equal(serialised.includes('submit your application for you'), false);
});
