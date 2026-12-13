import { ResumeDocument } from 'src/app/core/services/chat-api.service';

// ── Escape & color validation helpers ─────────────────────────────────────────
function esc(s: string | null | undefined): string {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function safeColor(c: string | null | undefined, fallback = '#22c55e'): string {
  const trimmed = c?.trim();
  return trimmed && /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed : fallback;
}

function contactLine(pi: any): string {
  return [pi.email, pi.phone, pi.location, pi.linkedinUrl, pi.githubUrl]
    .filter(Boolean).map(esc).join(' &bull; ');
}

// ── Empty-entry guards (filter skeleton entries created by the UI) ─────────────
function hasExp(e: any): boolean {
  return !!(
    e.title?.trim() ||
    e.company?.trim() ||
    (e.bullets ?? []).some((b: any) => b.text?.trim())
  );
}
function hasEdu(e: any): boolean {
  return !!(e.institution?.trim() || e.degree?.trim() || e.field?.trim());
}
function hasCustom(s: any): boolean {
  return !!(s.title?.trim() || s.content?.trim());
}

// ── Shared section renderers ──────────────────────────────────────────────────

function sectionTitle(text: string, accent: string): string {
  const safe = safeColor(accent);
  return `<div style="font-size:10.5pt;font-weight:700;text-transform:uppercase;letter-spacing:.08em;
    border-bottom:1.5px solid ${safe};padding-bottom:2px;margin:14px 0 6px;color:${safe}">${esc(text)}</div>`;
}

function sectionTitleLine(text: string): string {
  return `<div style="font-size:10.5pt;font-weight:700;text-transform:uppercase;letter-spacing:.08em;
    border-bottom:1.5px solid #111;padding-bottom:2px;margin:14px 0 6px">${esc(text)}</div>`;
}

function experienceHtml(doc: any): string {
  const items = (doc.experience ?? []).filter(hasExp);
  if (!items.length) return '';
  return items.map((e: any) => `
    <div style="margin-bottom:8px">
      <div style="display:flex;flex-wrap:wrap;gap:4px 12px;font-size:9.5pt;margin-bottom:3px">
        <span style="font-weight:700">${esc(e.title)}</span>
        <span style="color:#444">${esc(e.company)}</span>
        ${e.location ? `<span style="color:#666">${esc(e.location)}</span>` : ''}
        <span style="color:#666;margin-left:auto;font-style:italic">${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</span>
      </div>
      ${(e.bullets ?? []).map((b: any) => `<p style="margin:2px 0 2px 8px;font-size:9pt">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}
    </div>`).join('');
}

function educationHtml(doc: any): string {
  const items = (doc.education ?? []).filter(hasEdu);
  if (!items.length) return '';
  return items.map((e: any) => `
    <div style="display:flex;flex-wrap:wrap;gap:4px 12px;font-size:9.5pt;margin-bottom:4px">
      <span style="font-weight:700">${esc(e.degree)} ${esc(e.field)}</span>
      <span style="color:#444">${esc(e.institution)}</span>
      <span style="color:#666;margin-left:auto;font-style:italic">${esc(e.startDate)} – ${esc(e.endDate)}${e.gpa ? ` &middot; GPA ${esc(e.gpa)}` : ''}</span>
    </div>`).join('');
}

function skillsHtml(doc: any): string {
  const groups = doc.skills ?? [];
  if (!groups.length) return '';
  return groups.map((g: any) =>
    `<p style="margin:2px 0;font-size:9pt"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`
  ).join('');
}

function certificationsHtml(doc: any): string {
  const items = doc.certifications ?? [];
  if (!items.length) return '';
  return items.map((c: any) =>
    `<p style="margin:2px 0;font-size:9pt">${esc(c.name)} &mdash; ${esc(c.issuer)} (${esc(c.date)})</p>`
  ).join('');
}

function projectsHtml(doc: any): string {
  const items = doc.projects ?? [];
  if (!items.length) return '';
  return items.map((p: any) => `
    <div style="margin-bottom:6px">
      <span style="font-weight:700;font-size:9.5pt">${esc(p.name)}</span>
      ${p.url ? `<span style="font-size:8pt;color:#0066cc;margin-left:8px">${esc(p.url)}</span>` : ''}
      ${p.description ? `<p style="font-size:9pt;margin:2px 0">${esc(p.description)}</p>` : ''}
      ${(p.technologies ?? []).length ? `<p style="font-size:8.5pt;margin:2px 0;color:#555"><em>${(p.technologies ?? []).map(esc).join(', ')}</em></p>` : ''}
    </div>`).join('');
}

function languagesHtml(doc: any): string {
  const items = doc.languages ?? [];
  if (!items.length) return '';
  return `<p style="font-size:9pt;margin:2px 0">${items.map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p>`;
}

function customHtml(doc: any): string {
  return (doc.customSections ?? []).filter(hasCustom).map((s: any) => `
    <div>
      ${sectionTitleLine(s.title)}
      <p style="font-size:9pt;white-space:pre-wrap;margin:0">${esc(s.content)}</p>
    </div>`).join('');
}

// ── DUMMY DATA for template thumbnails ────────────────────────────────────────

export const DUMMY_DATA: ResumeDocument = {
  id: 'dummy',
  title: 'Arjun Sharma — Senior Full-Stack Engineer',
  template: 'classic',
  colorScheme: '#22c55e',
  isPublished: false,
  personalInfo: {
    firstName: 'Arjun', lastName: 'Sharma',
    jobTitle: 'Senior Full-Stack Engineer',
    email: 'arjun.sharma@example.com',
    phone: '+91 98765 43210',
    location: 'Bengaluru, Karnataka',
    linkedinUrl: 'linkedin.com/in/arjunsharma',
    githubUrl: 'github.com/arjunsharma',
    websiteUrl: '',
  },
  summary: {
    text: 'Senior Full-Stack Engineer with 7 years of experience building enterprise SaaS products. Specialise in Angular, NestJS, and AWS. Scaled APIs to 2M daily requests at Flipkart; cut CI/CD pipeline time by 65% at Infosys. Passionate about clean architecture, developer experience, and AI-assisted tooling.',
    aiEnhanced: false,
  },
  experience: [
    {
      id: 'e1', company: 'Flipkart', title: 'Senior Software Engineer',
      location: 'Bengaluru', startDate: 'Mar 2022', endDate: null, isCurrent: true,
      bullets: [
        { id: 'b1', text: 'Architected a real-time inventory sync service handling 2M+ daily events with <50ms p99 latency using Kafka and Redis.', aiEnhanced: false, originalText: null },
        { id: 'b2', text: 'Led a team of 5 engineers to migrate the seller dashboard from AngularJS to Angular 17, reducing load time by 58%.', aiEnhanced: false, originalText: null },
        { id: 'b3', text: 'Introduced contract-first API design (OpenAPI 3.1) across 8 microservices, eliminating 40+ integration bugs per sprint.', aiEnhanced: false, originalText: null },
      ],
    },
    {
      id: 'e2', company: 'Infosys', title: 'Software Engineer',
      location: 'Hyderabad', startDate: 'Jun 2019', endDate: 'Feb 2022', isCurrent: false,
      bullets: [
        { id: 'b4', text: 'Built reusable Angular component library (30+ components) adopted across 6 internal enterprise products.', aiEnhanced: false, originalText: null },
        { id: 'b5', text: 'Optimised NestJS REST APIs using query batching and connection pooling, cutting database load by 42%.', aiEnhanced: false, originalText: null },
        { id: 'b6', text: 'Automated deployment pipeline with GitHub Actions + Docker, reducing release cycle from 2 weeks to 3 days.', aiEnhanced: false, originalText: null },
      ],
    },
    {
      id: 'e3', company: 'Wipro', title: 'Software Engineer Trainee → Associate',
      location: 'Chennai', startDate: 'Jul 2017', endDate: 'May 2019', isCurrent: false,
      bullets: [
        { id: 'b7', text: 'Delivered 12 REST API endpoints for a banking portal serving 150K users; maintained 99.8% uptime SLA.', aiEnhanced: false, originalText: null },
        { id: 'b8', text: 'Contributed to front-end refactor from jQuery to React, improving Lighthouse performance score from 48 → 82.', aiEnhanced: false, originalText: null },
      ],
    },
  ],
  education: [
    { id: 'ed1', institution: 'NIT Tiruchirappalli', degree: 'B.Tech', field: 'Computer Science & Engineering', startDate: '2013', endDate: '2017', gpa: '8.6', achievements: [] },
  ],
  skills: [
    { id: 'sk1', category: 'Frontend',  items: ['Angular 17+', 'TypeScript', 'RxJS', 'SCSS', 'React'] },
    { id: 'sk2', category: 'Backend',   items: ['NestJS', 'Node.js', 'PostgreSQL', 'MySQL', 'Redis', 'Kafka'] },
    { id: 'sk3', category: 'Cloud & DevOps', items: ['AWS (EC2, S3, Lambda, RDS)', 'Docker', 'Kubernetes', 'GitHub Actions', 'Terraform'] },
    { id: 'sk4', category: 'Tools',     items: ['Prisma', 'Git', 'Swagger / OpenAPI', 'Jira', 'Postman'] },
  ],
  certifications: [
    { id: 'c1', name: 'AWS Solutions Architect – Associate',   issuer: 'Amazon Web Services', date: 'Mar 2023', url: '' },
    { id: 'c2', name: 'Google Cloud Professional Data Engineer', issuer: 'Google Cloud',       date: 'Sep 2022', url: '' },
  ],
  projects: [
    {
      id: 'p1', name: 'PrepAI — AI Career Copilot',
      description: 'Full-stack SaaS for AI-assisted resume tailoring, mock interviews, and job tracking.',
      url: 'github.com/arjunsharma/prepai',
      technologies: ['Angular 18', 'NestJS', 'Ollama', 'Qdrant', 'MySQL'],
      bullets: ['Implemented SSE streaming pipeline with Ollama for real-time resume analysis.', 'Achieved 92 ATS score on generic parsers and 88 on Naukri RChilli.'],
    },
  ],
  languages: [
    { id: 'l1', name: 'English', proficiency: 'fluent' },
    { id: 'l2', name: 'Hindi',   proficiency: 'native' },
    { id: 'l3', name: 'Tamil',   proficiency: 'professional' },
  ],
  customSections: [],
  sectionOrder: ['summary', 'experience', 'education', 'skills', 'certifications', 'projects', 'languages'],
  hiddenSections: [],
  createdAt: '', updatedAt: '',
};

// ─────────────────────────────────────────────────────────────────────────────
// CLASSIC — single column, serif, ATS-safe, Naukri-safe
// ─────────────────────────────────────────────────────────────────────────────
export function classicTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  // Filter out skeleton/empty entries added by the editor UI
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:Georgia,'Times New Roman',serif;font-size:10pt;color:#111;line-height:1.45;padding:28px 32px;width:595px;box-sizing:border-box;margin:0 auto;display:block}
    .rv-name{font-size:20pt;font-weight:700;text-align:center;margin-bottom:2px}
    .rv-jobtitle{font-size:11pt;text-align:center;color:${accent};font-weight:600;margin-bottom:4px}
    .rv-contact{font-size:8.5pt;text-align:center;color:#444;margin-bottom:12px}
    .rv-section{margin-bottom:10px}
    .rv-section-title{font-size:10.5pt;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:${accent};border-bottom:1.5px solid ${accent};padding-bottom:2px;margin:14px 0 6px}
    .rv-summary p{margin:0 0 4px;font-size:9.5pt}
    .rv-exp{margin-bottom:8px}
    .rv-exp-header{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:9.5pt;margin-bottom:3px}
    .rv-exp-title{font-weight:700}
    .rv-exp-company{color:#444}
    .rv-exp-dates{color:#666;margin-left:auto;font-style:italic}
    .rv-bullet{margin:2px 0 2px 8px;font-size:9pt}
    .rv-edu{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:9.5pt;margin-bottom:4px}
    .rv-edu-degree{font-weight:700}
    .rv-edu-school{color:#444}
    .rv-edu-dates{color:#666;margin-left:auto;font-style:italic}
    .rv-skills-row{margin:2px 0;font-size:9pt}
    .rv-cert{margin:2px 0;font-size:9pt}
    .rv-project{margin-bottom:6px}
    .rv-project-name{font-weight:700;font-size:9.5pt}
    .rv-project-url{font-size:8pt;color:#0066cc;display:block}
    .rv-project-desc{font-size:9pt;margin:2px 0}
    .rv-project-tech{font-size:8.5pt;margin:2px 0;color:#555}
    .rv-langs{font-size:9pt;margin:2px 0}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap;margin:0}
  </style>
  <div class="rv">
    <div class="rv-name">${name}</div>
    ${pi.jobTitle ? `<div class="rv-jobtitle">${esc(pi.jobTitle)}</div>` : ''}
    <div class="rv-contact">${contactLine(pi)}</div>
    ${doc.summary?.text ? `<div class="rv-section rv-summary"><div class="rv-section-title">Summary</div><p>${esc(doc.summary.text)}</p></div>` : ''}
    ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `
      <div class="rv-exp">
        <div class="rv-exp-header">
          <span class="rv-exp-title">${esc(e.title)}</span>
          <span class="rv-exp-company">${esc(e.company)}</span>
          <span class="rv-exp-dates">${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</span>
        </div>
        ${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}
      </div>`).join('')}</div>` : ''}
    ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `
      <div class="rv-edu">
        <span class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</span>
        <span class="rv-edu-school">${esc(e.institution)}</span>
        <span class="rv-edu-dates">${esc(e.startDate)} – ${esc(e.endDate)}${e.gpa ? ` · GPA ${esc(e.gpa)}` : ''}</span>
      </div>`).join('')}</div>` : ''}
    ${(doc.skills ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Skills</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}</div>` : ''}
    ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
    ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div class="rv-project"><span class="rv-project-name">${esc(p.name)}</span>${p.url ? `<a class="rv-project-url">${esc(p.url)}</a>` : ''}${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}${(p.technologies ?? []).length ? `<p class="rv-project-tech">${(p.technologies ?? []).map(esc).join(', ')}</p>` : ''}</div>`).join('')}</div>` : ''}
    ${(doc.languages ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p></div>` : ''}
    ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// MODERN — sidebar left 30%, main right 70%
// ─────────────────────────────────────────────────────────────────────────────
export function modernTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const sidebarBg = '#2d3748';
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  const skillsHtml2 = (doc.skills ?? []).map((g: any) =>
    `<div style="margin-bottom:6px"><strong style="font-size:8pt;text-transform:uppercase;letter-spacing:.06em;color:#e0e0e0">${esc(g.category)}</strong><br><span style="font-size:8.5pt">${(g.items ?? []).map(esc).join(', ')}</span></div>`
  ).join('');
  return `<style>
    .rv{font-family:'Segoe UI',Arial,sans-serif;font-size:9.5pt;color:#111;display:flex;min-height:100%;padding:0;width:595px;box-sizing:border-box;margin:0 auto}
    .rv-sidebar{width:30%;background:${sidebarBg};color:#fff;padding:22px 16px;flex-shrink:0}
    .rv-main{flex:1;padding:22px 20px}
    .rv-name{font-size:16pt;font-weight:700;color:#fff;margin-bottom:2px}
    .rv-jobtitle-s{font-size:9pt;color:${accent};margin-bottom:12px}
    .rv-contact-s{font-size:8pt;color:#cbd5e0;margin-bottom:12px;word-break:break-all}
    .rv-contact-s div{margin-bottom:3px}
    .rv-section-s-title{font-size:8pt;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:${accent};margin:10px 0 5px}
    .rv-section-title{font-size:10pt;font-weight:700;border-left:3px solid ${accent};padding-left:8px;margin-bottom:6px;color:${sidebarBg}}
    .rv-section{margin-bottom:10px}
    .rv-exp{margin-bottom:8px}
    .rv-exp-header{margin-bottom:3px}
    .rv-exp-title{font-weight:700;font-size:9.5pt}
    .rv-exp-company{color:#555;font-size:9pt}
    .rv-exp-dates{color:#777;font-size:8.5pt;font-style:italic}
    .rv-bullet{margin:2px 0 2px 8px;font-size:9pt}
    .rv-edu{margin-bottom:6px;font-size:9pt}
    .rv-edu-degree{font-weight:700}
    .rv-edu-school{color:#555}
    .rv-edu-dates{color:#777;font-style:italic;font-size:8.5pt}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:9pt;margin:2px 0}
    .rv-project-name{font-weight:700}
    .rv-project-desc,.rv-project-tech{font-size:8.5pt;color:#555;margin:2px 0}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap;margin:0}
  </style>
  <div class="rv">
    <div class="rv-sidebar">
      <div class="rv-name">${name}</div>
      ${pi.jobTitle ? `<div class="rv-jobtitle-s">${esc(pi.jobTitle)}</div>` : ''}
      <div class="rv-contact-s">
        ${[pi.email,pi.phone,pi.location].filter(Boolean).map((v: string) => `<div>${esc(v)}</div>`).join('')}
        ${pi.linkedinUrl ? `<div>${esc(pi.linkedinUrl)}</div>` : ''}
        ${pi.githubUrl   ? `<div>${esc(pi.githubUrl)}</div>` : ''}
      </div>
      ${skillsHtml2 ? `<div class="rv-section-s-title">Skills</div>${skillsHtml2}` : ''}
      ${(doc.languages ?? []).length ? `<div class="rv-section-s-title">Languages</div>${(doc.languages ?? []).map((l: any) => `<div style="font-size:8.5pt;color:#e2e8f0;margin-bottom:2px">${esc(l.name)} <span style="color:#a0aec0">(${esc(l.proficiency)})</span></div>`).join('')}` : ''}
    </div>
    <div class="rv-main">
      ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">Summary</div><p style="font-size:9pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
      ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `<div class="rv-exp"><div class="rv-exp-header"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-company">${esc(e.company)}</div><div class="rv-exp-dates">${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div></div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
      ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div class="rv-edu"><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-school">${esc(e.institution)}</div><div class="rv-edu-dates">${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
      ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
      ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div class="rv-project"><span class="rv-project-name">${esc(p.name)}</span>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}${(p.technologies ?? []).length ? `<p class="rv-project-tech">${(p.technologies ?? []).map(esc).join(', ')}</p>` : ''}</div>`).join('')}</div>` : ''}
      ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
    </div>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// MINIMAL — maximum whitespace, subtle dividers, accent on section headers
// ─────────────────────────────────────────────────────────────────────────────
export function minimalTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:'Helvetica Neue',Arial,sans-serif;font-size:9.5pt;color:#333;padding:32px 36px;width:595px;box-sizing:border-box;margin:0 auto;line-height:1.55;display:block}
    .rv-name{font-size:22pt;font-weight:300;letter-spacing:-.01em;margin-bottom:2px}
    .rv-jobtitle{font-size:10pt;color:${accent};margin-bottom:4px;font-weight:500}
    .rv-contact{font-size:8pt;color:#aaa;margin-bottom:16px}
    .rv-divider{border:none;border-top:1px solid #e8e8e8;margin:10px 0}
    .rv-section-title{font-size:8pt;font-weight:700;text-transform:uppercase;letter-spacing:.12em;color:${accent};margin-bottom:6px}
    .rv-exp{margin-bottom:10px}
    .rv-exp-title{font-weight:600;font-size:9.5pt}
    .rv-exp-meta{font-size:8.5pt;color:#888;margin-bottom:3px}
    .rv-bullet{margin:2px 0 2px 10px;font-size:9pt;color:#444}
    .rv-edu-degree{font-weight:600;font-size:9.5pt}
    .rv-edu-meta{font-size:8.5pt;color:#888;margin-bottom:6px}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:9pt;margin:2px 0;color:#444}
    .rv-project-name{font-weight:600}
    .rv-project-desc{font-size:9pt;color:#555}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap;color:#444}
  </style>
  <div class="rv">
    <div class="rv-name">${name}</div>
    ${pi.jobTitle ? `<div class="rv-jobtitle">${esc(pi.jobTitle)}</div>` : ''}
    <div class="rv-contact">${contactLine(pi)}</div>
    ${doc.summary?.text ? `<hr class="rv-divider"><div class="rv-section-title">Summary</div><p style="font-size:9pt;margin:0 0 4px;color:#444">${esc(doc.summary.text)}</p>` : ''}
    ${exp.length ? `<hr class="rv-divider"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `<div class="rv-exp"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-meta">${esc(e.company)} &middot; ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&ndash; ${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}` : ''}
    ${edu.length ? `<hr class="rv-divider"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} &middot; ${esc(e.startDate)} – ${esc(e.endDate)}</div>`).join('')}` : ''}
    ${(doc.skills ?? []).length ? `<hr class="rv-divider"><div class="rv-section-title">Skills</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}` : ''}
    ${(doc.certifications ?? []).length ? `<hr class="rv-divider"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}` : ''}
    ${(doc.projects ?? []).length ? `<hr class="rv-divider"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div class="rv-exp"><div class="rv-project-name">${esc(p.name)}</div>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}` : ''}
    ${(doc.languages ?? []).length ? `<hr class="rv-divider"><div class="rv-section-title">Languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p>` : ''}
    ${cust.map((s: any) => `<hr class="rv-divider"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p>`).join('')}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// PROFESSIONAL — full header with border, good for finance/consulting
// ─────────────────────────────────────────────────────────────────────────────
export function professionalTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:Calibri,'Segoe UI',sans-serif;font-size:9.5pt;color:#1a1a2e;padding:24px 28px;width:595px;box-sizing:border-box;margin:0 auto;line-height:1.4;display:block}
    .rv-header{border-bottom:3px solid ${accent};padding-bottom:10px;margin-bottom:12px}
    .rv-name{font-size:19pt;font-weight:700;letter-spacing:.02em}
    .rv-jobtitle{font-size:10pt;color:${accent};margin-top:2px;font-weight:600}
    .rv-contact{font-size:8.5pt;color:#555;margin-top:4px}
    .rv-section{margin-bottom:10px}
    .rv-section-title{font-size:9.5pt;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:${accent};border-bottom:1px solid #ccc;padding-bottom:2px;margin-bottom:6px}
    .rv-exp-title{font-weight:700;font-size:9.5pt}
    .rv-exp-meta{font-size:8.5pt;color:#666;margin-bottom:3px}
    .rv-bullet{margin:2px 0 2px 8px;font-size:9pt}
    .rv-edu-degree{font-weight:700}
    .rv-edu-meta{font-size:8.5pt;color:#666;margin-bottom:6px}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:9pt;margin:2px 0}
    .rv-project-name{font-weight:700}
    .rv-project-desc{font-size:9pt;color:#555;margin:2px 0}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap;margin:0}
  </style>
  <div class="rv">
    <div class="rv-header">
      <div class="rv-name">${name}</div>
      ${pi.jobTitle ? `<div class="rv-jobtitle">${esc(pi.jobTitle)}</div>` : ''}
      <div class="rv-contact">${contactLine(pi)}</div>
    </div>
    ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">Professional Summary</div><p style="font-size:9pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
    ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `<div style="margin-bottom:8px"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-meta">${esc(e.company)} &middot; ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
    ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} &middot; ${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
    ${(doc.skills ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Skills</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}</div>` : ''}
    ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
    ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div><span class="rv-project-name">${esc(p.name)}</span>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}</div>` : ''}
    ${(doc.languages ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p></div>` : ''}
    ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// TECH — monospace labels, code-bracket decorators, dark header
// ─────────────────────────────────────────────────────────────────────────────
export function techTemplate(doc: ResumeDocument): string {
  const pi   = doc.personalInfo ?? {};
  const name = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const fg   = '#00cc66';
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:'Courier New',Courier,monospace;font-size:9pt;color:#0a0a0a;padding:24px 28px;width:595px;box-sizing:border-box;margin:0 auto;line-height:1.5;display:block}
    .rv-header{background:#0a0a0a;color:#00ff88;padding:14px 18px;margin-bottom:14px;border-radius:4px}
    .rv-name{font-size:15pt;font-weight:700;letter-spacing:.05em}
    .rv-jobtitle{font-size:9pt;color:#7fff7f;margin-top:2px}
    .rv-contact{font-size:8pt;color:#aaa;margin-top:4px}
    .rv-section-title{font-size:9pt;font-weight:700;color:#0a0a0a;margin-bottom:5px}
    .rv-section-title::before{content:'// ';color:#888}
    .rv-section{margin-bottom:10px;border-left:2px solid ${fg};padding-left:10px}
    .rv-exp-title{font-weight:700}
    .rv-exp-meta{font-size:8.5pt;color:#555;margin-bottom:3px}
    .rv-bullet{margin:2px 0 2px 8px;font-size:8.5pt}
    .rv-bullet::before{content:'> ';color:${fg}}
    .rv-edu-degree{font-weight:700}
    .rv-edu-meta{font-size:8.5pt;color:#555;margin-bottom:4px}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:8.5pt;margin:2px 0}
    .rv-project-name{font-weight:700}
    .rv-project-desc{font-size:8.5pt;color:#555}
    .rv-custom-content{font-size:8.5pt;white-space:pre-wrap}
  </style>
  <div class="rv">
    <div class="rv-header">
      <div class="rv-name">&lt;${name} /&gt;</div>
      ${pi.jobTitle ? `<div class="rv-jobtitle">// ${esc(pi.jobTitle)}</div>` : ''}
      <div class="rv-contact">${contactLine(pi)}</div>
    </div>
    ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">summary</div><p style="font-size:8.5pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
    ${exp.length ? `<div class="rv-section"><div class="rv-section-title">experience</div>${exp.map((e: any) => `<div style="margin-bottom:8px"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-meta">${esc(e.company)} | ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
    ${edu.length ? `<div class="rv-section"><div class="rv-section-title">education</div>${edu.map((e: any) => `<div><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} | ${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
    ${(doc.skills ?? []).length ? `<div class="rv-section"><div class="rv-section-title">skills</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}</div>` : ''}
    ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
    ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">projects</div>${(doc.projects ?? []).map((p: any) => `<div style="margin-bottom:6px"><div class="rv-project-name">${esc(p.name)}</div>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}</div>` : ''}
    ${(doc.languages ?? []).length ? `<div class="rv-section"><div class="rv-section-title">languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' | ')}</p></div>` : ''}
    ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// CREATIVE — two-column with colour accent left column
// ─────────────────────────────────────────────────────────────────────────────
export function creativeTemplate(doc: ResumeDocument): string {
  const pi   = doc.personalInfo ?? {};
  const name = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const bg   = safeColor(doc.colorScheme, '#6c63ff');
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:'Trebuchet MS',Arial,sans-serif;font-size:9.5pt;color:#222;display:flex;width:595px;box-sizing:border-box;margin:0 auto;min-height:100%}
    .rv-left{width:35%;background:${bg};color:#fff;padding:22px 16px}
    .rv-right{flex:1;padding:22px 18px}
    .rv-name{font-size:15pt;font-weight:700;color:#fff;margin-bottom:2px}
    .rv-jobtitle-s{font-size:9pt;color:rgba(255,255,255,.75);margin-bottom:10px}
    .rv-contact-s{font-size:8pt;color:rgba(255,255,255,.7);margin-bottom:12px}
    .rv-contact-s div{margin-bottom:3px}
    .rv-left-section-title{font-size:8pt;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#fff;border-bottom:1px solid rgba(255,255,255,.3);padding-bottom:2px;margin:10px 0 5px}
    .rv-skills-s{font-size:8.5pt;color:rgba(255,255,255,.85);margin:2px 0}
    .rv-section-title{font-size:9.5pt;font-weight:700;color:${bg};border-bottom:2px solid ${bg};margin-bottom:6px;padding-bottom:2px}
    .rv-section{margin-bottom:10px}
    .rv-exp-title{font-weight:700}
    .rv-exp-meta{font-size:8.5pt;color:#666;margin-bottom:3px}
    .rv-bullet{margin:2px 0 2px 8px;font-size:9pt}
    .rv-edu-degree{font-weight:700}
    .rv-edu-meta{font-size:8.5pt;color:#666;margin-bottom:4px}
    .rv-cert,.rv-langs{font-size:9pt;margin:2px 0}
    .rv-project-name{font-weight:700}
    .rv-project-desc{font-size:8.5pt;color:#555}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap}
  </style>
  <div class="rv">
    <div class="rv-left">
      <div class="rv-name">${name}</div>
      ${pi.jobTitle ? `<div class="rv-jobtitle-s">${esc(pi.jobTitle)}</div>` : ''}
      <div class="rv-contact-s">${[pi.email,pi.phone,pi.location,pi.linkedinUrl,pi.githubUrl].filter(Boolean).map((v: string) => `<div>${esc(v)}</div>`).join('')}</div>
      ${(doc.skills ?? []).length ? `<div class="rv-left-section-title">Skills</div>${(doc.skills ?? []).map((g: any) => `<div class="rv-skills-s"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</div>`).join('')}` : ''}
      ${(doc.languages ?? []).length ? `<div class="rv-left-section-title">Languages</div>${(doc.languages ?? []).map((l: any) => `<div class="rv-skills-s">${esc(l.name)} (${esc(l.proficiency)})</div>`).join('')}` : ''}
    </div>
    <div class="rv-right">
      ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">About</div><p style="font-size:9pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
      ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `<div style="margin-bottom:8px"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-meta">${esc(e.company)} &middot; ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
      ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} &middot; ${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
      ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
      ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div><span class="rv-project-name">${esc(p.name)}</span>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}</div>` : ''}
      ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
    </div>
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// EXECUTIVE — large margins, compact, for 15+ year profiles
// ─────────────────────────────────────────────────────────────────────────────
export function executiveTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:Garamond,'Times New Roman',serif;font-size:9.5pt;color:#1a1a1a;padding:36px 44px;width:595px;box-sizing:border-box;margin:0 auto;line-height:1.4;display:block}
    .rv-name{font-size:20pt;font-weight:700;text-transform:uppercase;letter-spacing:.08em;margin-bottom:2px}
    .rv-jobtitle{font-size:10pt;color:${accent};letter-spacing:.04em;margin-bottom:4px;font-weight:600}
    .rv-contact{font-size:8pt;color:#777;margin-bottom:14px}
    .rv-section{margin-bottom:12px}
    .rv-section-title{font-size:9pt;font-weight:700;text-transform:uppercase;letter-spacing:.1em;border-bottom:2px solid ${accent};color:${accent};padding-bottom:3px;margin-bottom:7px}
    .rv-exp-title{font-weight:700;font-size:9.5pt}
    .rv-exp-meta{font-size:8.5pt;color:#666;font-style:italic;margin-bottom:3px}
    .rv-bullet{margin:2px 0 2px 10px;font-size:9pt}
    .rv-edu-degree{font-weight:700}
    .rv-edu-meta{font-size:8.5pt;color:#666;font-style:italic;margin-bottom:4px}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:9pt;margin:2px 0}
    .rv-project-name{font-weight:700}
    .rv-project-desc{font-size:9pt;color:#555}
    .rv-custom-content{font-size:9pt;white-space:pre-wrap}
  </style>
  <div class="rv">
    <div class="rv-name">${name}</div>
    ${pi.jobTitle ? `<div class="rv-jobtitle">${esc(pi.jobTitle)}</div>` : ''}
    <div class="rv-contact">${contactLine(pi)}</div>
    ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">Executive Summary</div><p style="font-size:9pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
    ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Professional Experience</div>${exp.map((e: any) => `<div style="margin-bottom:8px"><div class="rv-exp-title">${esc(e.title)}</div><div class="rv-exp-meta">${esc(e.company)} &middot; ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</div>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
    ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} &middot; ${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
    ${(doc.skills ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Core Competencies</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}</div>` : ''}
    ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
    ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Notable Projects</div>${(doc.projects ?? []).map((p: any) => `<div><span class="rv-project-name">${esc(p.name)}</span>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}</div>` : ''}
    ${(doc.languages ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p></div>` : ''}
    ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
  </div>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// COMPACT — maximum density, 1-page fresher
// ─────────────────────────────────────────────────────────────────────────────
export function compactTemplate(doc: ResumeDocument): string {
  const pi     = doc.personalInfo ?? {};
  const accent = safeColor(doc.colorScheme, '#22c55e');
  const name   = `${esc(pi.firstName ?? '')} ${esc(pi.lastName ?? '')}`.trim();
  const exp  = (doc.experience     ?? []).filter(hasExp);
  const edu  = (doc.education      ?? []).filter(hasEdu);
  const cust = (doc.customSections ?? []).filter(hasCustom);
  return `<style>
    .rv{font-family:Arial,'Helvetica Neue',sans-serif;font-size:8.5pt;color:#111;padding:16px 20px;width:595px;box-sizing:border-box;margin:0 auto;line-height:1.3;display:block}
    .rv-header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid ${accent};padding-bottom:5px;margin-bottom:7px}
    .rv-name{font-size:14pt;font-weight:700}
    .rv-jobtitle{font-size:8.5pt;color:${accent};font-weight:600}
    .rv-contact{font-size:7.5pt;color:#555;text-align:right}
    .rv-section{margin-bottom:6px}
    .rv-section-title{font-size:8pt;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:${accent};border-bottom:1px solid #bbb;padding-bottom:1px;margin-bottom:4px}
    .rv-exp-title{font-weight:700;font-size:8.5pt;display:inline}
    .rv-exp-meta{font-size:7.5pt;color:#666;display:inline;margin-left:8px}
    .rv-bullet{margin:1px 0 1px 6px;font-size:8pt}
    .rv-edu-degree{font-weight:700;font-size:8.5pt}
    .rv-edu-meta{font-size:7.5pt;color:#666}
    .rv-skills-row,.rv-cert,.rv-langs{font-size:8pt;margin:1px 0}
    .rv-project-name{font-weight:700;font-size:8.5pt}
    .rv-project-desc{font-size:8pt;color:#555}
    .rv-custom-content{font-size:8pt;white-space:pre-wrap}
  </style>
  <div class="rv">
    <div class="rv-header">
      <div>
        <div class="rv-name">${name}</div>
        ${pi.jobTitle ? `<div class="rv-jobtitle">${esc(pi.jobTitle)}</div>` : ''}
      </div>
      <div class="rv-contact">${[pi.email,pi.phone,pi.location].filter(Boolean).map(esc).join('<br>')}</div>
    </div>
    ${doc.summary?.text ? `<div class="rv-section"><div class="rv-section-title">Summary</div><p style="font-size:8pt;margin:0">${esc(doc.summary.text)}</p></div>` : ''}
    ${exp.length ? `<div class="rv-section"><div class="rv-section-title">Experience</div>${exp.map((e: any) => `<div style="margin-bottom:4px"><span class="rv-exp-title">${esc(e.title)}</span><span class="rv-exp-meta">${esc(e.company)} &middot; ${esc(e.startDate)} – ${e.isCurrent ? 'Present' : (esc(e.endDate) || 'Present')}</span>${(e.bullets ?? []).map((b: any) => `<p class="rv-bullet">&bull;&nbsp;${esc(b.text ?? b)}</p>`).join('')}</div>`).join('')}</div>` : ''}
    ${edu.length ? `<div class="rv-section"><div class="rv-section-title">Education</div>${edu.map((e: any) => `<div><div class="rv-edu-degree">${esc(e.degree)} ${esc(e.field)}</div><div class="rv-edu-meta">${esc(e.institution)} &middot; ${esc(e.startDate)} – ${esc(e.endDate)}</div></div>`).join('')}</div>` : ''}
    ${(doc.skills ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Skills</div>${(doc.skills ?? []).map((g: any) => `<p class="rv-skills-row"><strong>${esc(g.category)}:</strong> ${(g.items ?? []).map(esc).join(', ')}</p>`).join('')}</div>` : ''}
    ${(doc.certifications ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Certifications</div>${(doc.certifications ?? []).map((c: any) => `<p class="rv-cert">${esc(c.name)} — ${esc(c.issuer)} (${esc(c.date)})</p>`).join('')}</div>` : ''}
    ${(doc.projects ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Projects</div>${(doc.projects ?? []).map((p: any) => `<div><span class="rv-project-name">${esc(p.name)}</span>${p.description ? `<p class="rv-project-desc">${esc(p.description)}</p>` : ''}</div>`).join('')}</div>` : ''}
    ${(doc.languages ?? []).length ? `<div class="rv-section"><div class="rv-section-title">Languages</div><p class="rv-langs">${(doc.languages ?? []).map((l: any) => `${esc(l.name)} (${esc(l.proficiency)})`).join(' &bull; ')}</p></div>` : ''}
    ${cust.map((s: any) => `<div class="rv-section"><div class="rv-section-title">${esc(s.title)}</div><p class="rv-custom-content">${esc(s.content)}</p></div>`).join('')}
  </div>`;
}

// ── Registry ──────────────────────────────────────────────────────────────────
export const TEMPLATE_REGISTRY: Record<string, (doc: ResumeDocument) => string> = {
  classic:      classicTemplate,
  modern:       modernTemplate,
  minimal:      minimalTemplate,
  professional: professionalTemplate,
  tech:         techTemplate,
  creative:     creativeTemplate,
  executive:    executiveTemplate,
  compact:      compactTemplate,
};
