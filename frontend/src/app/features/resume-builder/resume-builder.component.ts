import {
  Component, OnInit, OnDestroy, inject, signal, computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService, ResumeDocument, ResumeDocumentVersion } from 'src/app/core/services/chat-api.service';
import { AuthService } from 'src/app/auth/services/auth.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';
import { FeedbackModalComponent } from 'src/app/shared/components/feedback-modal/feedback-modal.component';
import { ResumePreviewComponent } from './resume-preview.component';
import { TemplateSelectorComponent } from './template-selector.component';
import { PersonalInfoEditorComponent } from './editors/personal-info-editor/personal-info-editor.component';
import { SummaryEditorComponent } from './editors/summary-editor/summary-editor.component';
import { ExperienceEditorComponent } from './editors/experience-editor/experience-editor.component';
import { EducationEditorComponent } from './editors/education-editor/education-editor.component';
import { SkillsEditorComponent } from './editors/skills-editor/skills-editor.component';
import { CertificationsEditorComponent } from './editors/certifications-editor/certifications-editor.component';
import { ProjectsEditorComponent } from './editors/projects-editor/projects-editor.component';
import { LanguagesEditorComponent } from './editors/languages-editor/languages-editor.component';
import { CustomSectionEditorComponent } from './editors/custom-section-editor/custom-section-editor.component';

export type SectionKey =
  | 'personalInfo' | 'summary' | 'experience' | 'education'
  | 'skills' | 'certifications' | 'projects' | 'languages' | 'customSections';

const NAV_SECTIONS: { key: SectionKey; label: string; icon: string }[] = [
  { key: 'personalInfo', label: 'Personal Info', icon: 'person' },
  { key: 'summary', label: 'Summary', icon: 'notes' },
  { key: 'experience', label: 'Experience', icon: 'work' },
  { key: 'education', label: 'Education', icon: 'school' },
  { key: 'skills', label: 'Skills', icon: 'code' },
  { key: 'certifications', label: 'Certifications', icon: 'verified' },
  { key: 'projects', label: 'Projects', icon: 'build' },
  { key: 'languages', label: 'Languages', icon: 'translate' },
  { key: 'customSections', label: 'Custom Sections', icon: 'add_box' },
];

const TEMPLATES = ['classic', 'modern', 'minimal', 'professional', 'tech', 'creative', 'executive', 'compact'];
const ACCENT_COLORS_LIST = ['#22c55e', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#0ea5e9', '#111111'];

@Component({
  selector: 'app-resume-builder',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, FormsModule, RouterModule, DatePipe, AuthRequiredComponent, FeedbackModalComponent,
    ResumePreviewComponent, TemplateSelectorComponent, PersonalInfoEditorComponent,
    SummaryEditorComponent, ExperienceEditorComponent, EducationEditorComponent,
    SkillsEditorComponent, CertificationsEditorComponent, ProjectsEditorComponent,
    LanguagesEditorComponent, CustomSectionEditorComponent,
  ],
  templateUrl: './resume-builder.component.html',
  styleUrls: ['./resume-builder.component.scss'],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('200ms ease-out', style({ opacity: 1 })),
      ]),
    ]),
  ],
})
export class ResumeBuilderComponent implements OnInit, OnDestroy {
  private readonly api = inject(ChatApiService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly authService = inject(AuthService);

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly navSections = NAV_SECTIONS;
  readonly templates = TEMPLATES;

  readonly document = signal<ResumeDocument | null>(null);
  readonly activeSection = signal<SectionKey>('personalInfo');
  readonly activeTemplate = signal<string>('classic');
  readonly saveStatus = signal<'saved' | 'saving' | 'unsaved'>('saved');
  readonly atsScore = signal<number | null>(null);
  readonly isLoadingAts = signal(false);
  readonly showVersions = signal(false);
  readonly versions = signal<ResumeDocumentVersion[]>([]);
  readonly isLoading = signal(true);
  readonly errorMessage = signal<string | null>(null);
  readonly canRetryImport = signal(false);
  readonly isExporting = signal<'pdf' | 'docx' | null>(null);
  readonly importedFromUpload = signal(false);
  readonly isTailoring = signal(false);
  readonly tailoringError = signal<string | null>(null);
  readonly tailoringSections = signal<any[]>([]);
  readonly suggestedAdditions = signal<string[]>([]);
  readonly missingSkills = signal<string[]>([]);
  readonly showFeedback = signal(false);

  readonly colorScheme = signal('#22c55e');
  readonly enhancingBullet = signal<string | null>(null);
  readonly ACCENT_COLORS = ACCENT_COLORS_LIST;
  readonly isEnhancingSummary = signal(false);
  readonly summaryTone = signal<string>('professional');
  readonly summaryBeforeEnhance = signal<string | null>(null);

  readonly sectionCompletions = computed<Record<SectionKey, number>>(() => {
    const doc = this.document();
    if (!doc) return {} as Record<SectionKey, number>;
    const pi = doc.personalInfo ?? {};
    const totalSkills = (doc.skills ?? []).flatMap((g: any) => g.items ?? []).length;
    return {
      personalInfo: Math.round([pi.firstName, pi.lastName, pi.email, pi.phone, pi.location].filter(Boolean).length / 5 * 100),
      summary: Math.min(100, Math.round(((doc.summary?.text?.length ?? 0) / 20) * 100)),
      experience: (doc.experience ?? []).length > 0 ? 100 : 0,
      education: (doc.education ?? []).length > 0 ? 100 : 0,
      skills: totalSkills > 0 ? 100 : 0,
      certifications: (doc.certifications ?? []).length > 0 ? 100 : 0,
      projects: (doc.projects ?? []).length > 0 ? 100 : 0,
      languages: (doc.languages ?? []).length > 0 ? 100 : 0,
      customSections: (doc.customSections ?? []).length > 0 ? 100 : 0,
    } as Record<SectionKey, number>;
  });

  readonly previewDocument = computed<ResumeDocument | null>(() => {
    const doc = this.document();
    return doc ? { ...doc, template: this.activeTemplate() } : null;
  });

  private _saveTimer: ReturnType<typeof setTimeout> | null = null;
  private _importFromId: string | null = null;

  ngOnInit(): void {
    if (!this.isAuthenticated()) {
      this.isLoading.set(false);
      return;
    }

    if (this.route.snapshot.queryParamMap.get('feedback') === '1') this._requestFeedbackPrompt();

    const id = this.route.snapshot.paramMap.get('id');
    const importFrom = this.route.snapshot.queryParamMap.get('importFrom');
    this.importedFromUpload.set(this.route.snapshot.queryParamMap.get('source') === 'upload');

    if (id) {
      this.api.getDocument(id).subscribe({
        next: (doc) => { this._applyDocument(doc); this.isLoading.set(false); },
        error: () => this.router.navigate(['/resume/builder']),
      });
      return;
    }

    if (importFrom) {
      this._importFromId = importFrom;
      this.canRetryImport.set(true);
      this._importResume();
      return;
    }

    this.api.listDocuments().subscribe({
      next: (docs) => {
        if (docs && docs.length > 0) this.router.navigate(['/resume/builder', docs[0].id], { replaceUrl: true });
        else this.createFreshDocument();
      },
      error: () => this.createFreshDocument(),
    });
  }

  ngOnDestroy(): void {
    if (this._saveTimer) clearTimeout(this._saveTimer);
  }

  private createFreshDocument(): void {
    this.errorMessage.set(null);
    this.isLoading.set(true);
    this.api.createDocument({ title: 'Untitled Resume' }).subscribe((doc) => {
      this._applyDocument(doc);
      this.isLoading.set(false);
      this.router.navigate(['/resume/builder', doc.id], { replaceUrl: true });
    }, () => {
      this.errorMessage.set('Could not create a blank resume. Please try again.');
      this.isLoading.set(false);
    });
  }

  retryImport(): void {
    if (!this._importFromId) return;
    this.errorMessage.set(null);
    this.isLoading.set(true);
    this._importResume();
  }

  startBlankResume(): void {
    this._importFromId = null;
    this.importedFromUpload.set(false);
    this.canRetryImport.set(false);
    this.createFreshDocument();
  }

  private _importResume(): void {
    const resumeId = this._importFromId;
    if (!resumeId) return;
    this.api.getParsedResume(resumeId).subscribe({
      next: (parsedData) => this.api.importResumeDocument(resumeId).subscribe({
        next: (importedDocument) => {
          const doc = this.autoFillForm(parsedData, importedDocument);
          this._applyDocument(doc);
          this.importedFromUpload.set(true);
          this.isLoading.set(false);
          this.router.navigate(['/resume/builder', doc.id], {
            replaceUrl: true,
            queryParams: { source: 'upload' },
          });
        },
        error: () => this._setImportError(),
      }),
      error: () => this._setImportError(),
    });
  }

  private _setImportError(): void {
    this.errorMessage.set('Oops, failed to pre-fill? Retry loading or start with a blank resume.');
    this.isLoading.set(false);
  }

  autoFillForm(parsedData: any, importedDocument: ResumeDocument): ResumeDocument {
    const parsed = parsedData && typeof parsedData === 'object' ? parsedData : {};
    const imported = importedDocument && typeof importedDocument === 'object' ? importedDocument : {} as ResumeDocument;
    const parsedName = String(parsed.name ?? '').trim().split(/\s+/).filter(Boolean);
    const importedInfo = imported.personalInfo && typeof imported.personalInfo === 'object' ? imported.personalInfo : {};
    const parsedInfo = parsed.personalInfo && typeof parsed.personalInfo === 'object' ? parsed.personalInfo : {};
    const rawText = String(parsed.rawText ?? '');
    const linkedIn = rawText.match(/https?:\/\/(?:www\.)?linkedin\.com\/in\/[\w%./-]+/i)?.[0] ?? '';
    const firstName = this._firstValue(importedInfo.firstName, parsedInfo.firstName, parsed.firstName, parsedName[0]);
    const lastName = this._firstValue(importedInfo.lastName, parsedInfo.lastName, parsed.lastName, parsedName.slice(1).join(' '));

    const sourceExperience = this._safeArray(imported.experience).length ? imported.experience : this._safeArray(parsed.experience);
    const experience = sourceExperience.map((role: any, index: number) => ({
      id: this._firstValue(role?.id, `exp-${index}`),
      title: this._firstValue(role?.title, role?.jobTitle),
      company: this._firstValue(role?.company, role?.employer),
      location: this._firstValue(role?.location),
      startDate: this._normalizeResumeDate(role?.startDate),
      endDate: this._normalizeResumeDate(role?.endDate),
      isCurrent: role?.isCurrent === true || String(role?.isCurrent).toLowerCase() === 'true',
      bullets: this._safeArray(role?.bullets).map((bullet: any, bulletIndex: number) => ({
        id: this._firstValue(bullet?.id, `b-${index}-${bulletIndex}`),
        text: this._firstValue(typeof bullet === 'string' ? bullet : bullet?.text, bullet?.bullet),
        aiEnhanced: bullet?.aiEnhanced === true,
        originalText: bullet?.originalText ?? null,
      })).filter((bullet: any) => !!bullet.text),
    })).filter((role: any) => !!(role.title || role.company || role.bullets.length));

    const sourceEducation = this._safeArray(imported.education).length ? imported.education : this._safeArray(parsed.education);
    const education = sourceEducation.map((school: any, index: number) => ({
      id: this._firstValue(school?.id, `edu-${index}`),
      institution: this._firstValue(school?.institution, school?.school, school?.university),
      degree: this._firstValue(school?.degree),
      field: this._firstValue(school?.field, school?.major, school?.fieldOfStudy),
      startDate: this._normalizeResumeDate(school?.startDate),
      endDate: this._normalizeResumeDate(school?.endDate),
      gpa: school?.gpa ?? null,
      achievements: this._safeArray(school?.achievements),
    })).filter((school: any) => !!(school.institution || school.degree || school.field));

    const categories = ['Frontend', 'Backend', 'Databases', 'Cloud', 'Tools', 'Other'];
    const skillGroups = new Map<string, Set<string>>(categories.map(category => [category, new Set<string>()]));
    const sourceSkills = this._safeArray(imported.skills).length ? imported.skills : parsed.skills;
    if (Array.isArray(sourceSkills)) {
      for (const group of sourceSkills) {
        if (typeof group === 'string') {
          if (group.trim()) skillGroups.get('Other')!.add(group.trim());
          continue;
        }
        const category = categories.find(value => value.toLowerCase() === String(group?.category ?? '').toLowerCase()) ?? 'Other';
        const items = Array.isArray(group?.items) ? group.items : [];
        for (const item of items) {
          const skill = String(item ?? '').trim();
          if (skill) skillGroups.get(category)!.add(skill);
        }
      }
    }
    const skills = categories.map((category, index) => ({
      id: `skills-${category.toLowerCase()}`,
      category,
      items: [...skillGroups.get(category)!],
      isMissing: false,
    }));

    const summaryText = typeof imported.summary === 'string' ? imported.summary
      : this._firstValue(imported.summary?.text, parsed.summary, parsed.professionalSummary);
    const personalInfo = {
      ...parsedInfo,
      ...importedInfo,
      firstName,
      lastName,
      jobTitle: this._firstValue(importedInfo.jobTitle, parsedInfo.jobTitle, parsed.jobTitle, experience[0]?.title),
      email: this._firstValue(importedInfo.email, parsedInfo.email, parsed.email),
      phone: this._firstValue(importedInfo.phone, parsedInfo.phone, parsed.phone),
      linkedinUrl: this._firstValue(importedInfo.linkedinUrl, parsedInfo.linkedinUrl, linkedIn),
      location: this._firstValue(importedInfo.location, parsedInfo.location, parsed.location),
    };

    return {
      ...imported,
      personalInfo,
      summary: { ...(imported.summary && typeof imported.summary === 'object' ? imported.summary : {}), text: summaryText, aiEnhanced: false },
      experience,
      education,
      skills,
      certifications: this._safeArray(imported.certifications),
      projects: this._safeArray(imported.projects),
      languages: this._safeArray(imported.languages),
      customSections: this._safeArray(imported.customSections),
    };
  }

  private _safeArray(value: any): any[] { return Array.isArray(value) ? value : []; }

  private _firstValue(...values: any[]): string {
    const value = values.find(candidate => typeof candidate === 'string' && candidate.trim());
    return value ? value.trim() : '';
  }

  private _normalizeResumeDate(value: any): string {
    const date = String(value ?? '').trim();
    if (!date) return '';
    const yearMonth = date.match(/^(\d{4})[-/.](\d{1,2})/);
    if (yearMonth) return `${yearMonth[1]}-${yearMonth[2].padStart(2, '0')}`;
    const year = date.match(/\b(19|20)\d{2}\b/);
    return year?.[0] ?? date;
  }

  private _applyDocument(doc: ResumeDocument): void {
    this.document.set(doc);
    this.activeTemplate.set(doc.template ?? 'classic');
    this.colorScheme.set((doc as any).colorScheme ?? '#22c55e');
  }

  updateSection(key: SectionKey, value: any): void {
    const doc = this.document();
    if (!doc) return;
    this.document.update(d => ({ ...d!, [key]: value }));
    this.saveStatus.set('unsaved');
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._autosave(), 1500);
  }

  updateTargetJobDescription(value: string): void {
    const doc = this.document();
    if (!doc) return;
    this.document.update(current => current ? { ...current, targetJobDescription: value } : current);
    this.saveStatus.set('unsaved');
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._autosave(), 1500);
  }

  tailorAndRegenerate(): void {
    const doc = this.document();
    const jobDescription = doc?.targetJobDescription?.trim() ?? '';
    if (!doc || this.isTailoring()) return;
    if (!doc.resumeId) {
      this.tailoringError.set('Tailoring needs a resume imported from your parsed upload.');
      return;
    }
    if (!jobDescription) {
      this.tailoringError.set('Add the target job description before tailoring.');
      return;
    }

    this.tailoringError.set(null);
    this.isTailoring.set(true);
    this.api.updateDocument(doc.id, { targetJobDescription: jobDescription }).subscribe({
      next: () => {
        this.api.suggestSkills(doc.id).subscribe({
          next: result => {
            this.suggestedAdditions.set(result.suggested ?? []);
            this.missingSkills.set(result.missing ?? []);
          },
          error: () => {
            this.suggestedAdditions.set([]);
            this.missingSkills.set([]);
          },
        });
        this.api.tailorResume(doc.resumeId!, jobDescription).subscribe({
          next: result => {
            this.tailoringSections.set(Array.isArray(result?.sections) ? result.sections : []);
            this.isTailoring.set(false);
          },
          error: (error) => {
            const message = error?.error?.message;
            this.tailoringError.set(message || 'Could not tailor this resume. Check your plan and try again.');
            this.isTailoring.set(false);
          },
        });
      },
      error: () => {
        this.tailoringError.set('Could not save the target job description. Please try again.');
        this.isTailoring.set(false);
      },
    });
  }

  applyTailoredBullet(suggestion: { original?: string; rewritten?: string }): void {
    const doc = this.document();
    if (!doc || !suggestion.original?.trim() || !suggestion.rewritten?.trim()) return;
    let applied = false;
    const experience = (doc.experience ?? []).map(role => ({
      ...role,
      bullets: (role.bullets ?? []).map((bullet: any) => {
        if (String(bullet?.text ?? '').trim() !== suggestion.original!.trim()) return bullet;
        applied = true;
        return { ...bullet, originalText: bullet.originalText ?? bullet.text, text: suggestion.rewritten, aiEnhanced: true };
      }),
    }));
    if (applied) this.updateSection('experience', experience);
  }

  enhanceSummary(): void {
    const doc = this.document();
    if (!doc || this.isEnhancingSummary()) return;
    this.summaryBeforeEnhance.set(doc.summary?.text ?? '');
    this.isEnhancingSummary.set(true);
    this.api.enhanceSummary(doc.id, this.summaryTone()).subscribe({
      next: (res) => {
        this.updateSection('summary', { text: res.text, aiEnhanced: true });
        this.isEnhancingSummary.set(false);
      },
      error: () => this.isEnhancingSummary.set(false),
    });
  }

  enhanceSummaryFromTone(tone: string): void {
    this.summaryTone.set(tone);
    this.enhanceSummary();
  }

  undoSummaryEnhancement(): void {
    const prev = this.summaryBeforeEnhance();
    if (prev === null) return;
    this.updateSection('summary', { text: prev, aiEnhanced: false });
    this.summaryBeforeEnhance.set(null);
  }

  switchTemplate(t: string): void {
    this.activeTemplate.set(t);
    const doc = this.document();
    if (!doc) return;
    this.document.update(d => ({ ...d!, template: t }));
    this._scheduleSave();
  }

  refreshAtsScore(): void {
    const doc = this.document();
    if (!doc || this.isLoadingAts()) return;
    this.isLoadingAts.set(true);
    this.api.getDocumentAtsScore(doc.id).subscribe({
      next: (res) => { this.atsScore.set(res.score); this.isLoadingAts.set(false); },
      error: () => this.isLoadingAts.set(false),
    });
  }

  loadVersions(): void {
    const doc = this.document();
    if (!doc) return;
    this.showVersions.set(true);
    this.api.listDocumentVersions(doc.id).subscribe(vs => this.versions.set(vs));
  }

  restoreVersion(versionId: string): void {
    const doc = this.document();
    if (!doc || !confirm('Restore this version? Current changes will be lost.')) return;
    this.api.restoreDocumentVersion(doc.id, versionId).subscribe(restored => {
      this._applyDocument(restored);
      this.showVersions.set(false);
      this.saveStatus.set('saved');
    });
  }

  export(format: 'pdf' | 'docx'): void {
    const doc = this.document();
    if (!doc || this.isExporting()) return;
    // if (format === 'naukri') this._requestFeedbackPrompt();
    this.isExporting.set(format);
    this.api.exportDocumentAs(doc.id, format).subscribe({
      next: (blob) => {
        const ext = format === 'pdf' ? 'pdf' : 'docx';
        const url = URL.createObjectURL(blob);
        const a = Object.assign(document.createElement('a'), {
          href: url, download: `resume_${Date.now()}.${ext}`,
        });
        a.click();
        URL.revokeObjectURL(url);
        this.isExporting.set(null);
      },
      error: () => this.isExporting.set(null),
    });
  }

  feedbackCacheKey(): string {
    const userId = this.authService.user()?.id ?? this.authService.appService.getCurrentUserId();
    return userId ? `prepai_feedback_submitted:user:${userId}` : 'prepai_feedback_submitted:guest';
  }

  private _requestFeedbackPrompt(): void {
    try {
      if (localStorage.getItem(this.feedbackCacheKey())) return;
      localStorage.setItem(this.feedbackCacheKey(), '1');
    } catch { /* Keep the in-memory modal state functional when storage is unavailable. */ }
    this.showFeedback.set(true);
  }

  enhanceBulletAt(expIndex: number, bulletIndex: number): void {
    const doc = this.document();
    if (!doc) return;
    const key = `${expIndex}-${bulletIndex}`;
    if (this.enhancingBullet() === key) return;
    const exp = doc.experience ?? [];
    const bullet = exp[expIndex]?.bullets?.[bulletIndex];
    if (!bullet?.text?.trim()) return;
    this.enhancingBullet.set(key);
    this.api.enhanceBullet(doc.id, bullet.text, exp[expIndex].title ?? '').subscribe({
      next: (res) => {
        const updatedExp = [...exp];
        const bullets = [...(updatedExp[expIndex].bullets ?? [])];
        bullets[bulletIndex] = { ...bullets[bulletIndex], originalText: bullet.text, text: res.text, aiEnhanced: true };
        updatedExp[expIndex] = { ...updatedExp[expIndex], bullets };
        this.updateSection('experience', updatedExp);
        this.enhancingBullet.set(null);
      },
      error: () => this.enhancingBullet.set(null),
    });
  }

  enhanceBulletFromEditor(event: { expIndex: number; bulletIndex: number }): void {
    this.enhanceBulletAt(event.expIndex, event.bulletIndex);
  }

  suggestSkills(): void {
    const doc = this.document();
    if (!doc) return;
    this.api.suggestSkills(doc.id).subscribe({
      next: (res) => {
        const existing = new Set((doc.skills ?? []).flatMap((g: any) => g.items ?? []).map((x: string) => x.toLowerCase()));
        const toAdd = (res.suggested ?? []).filter((s) => !existing.has(String(s).toLowerCase()));
        if (!toAdd.length) return;
        const skills = [...(doc.skills ?? [])];
        const idx = skills.findIndex((g: any) => (g.category ?? '').toLowerCase() === 'suggested');
        if (idx >= 0) skills[idx] = { ...skills[idx], items: [...(skills[idx].items ?? []), ...toAdd] };
        else skills.push({ id: crypto.randomUUID(), category: 'Suggested', items: toAdd });
        this.updateSection('skills', skills);
      },
    });
  }

  setColorScheme(color: string): void {
    this.colorScheme.set(color);
    this.document.update(d => d ? { ...d, colorScheme: color } as any : d);
    this._scheduleSave();
  }

  private _scheduleSave(): void {
    this.saveStatus.set('unsaved');
    if (this._saveTimer) clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this._autosave(), 1500);
  }

  private _autosave(): void {
    const doc = this.document();
    if (!doc) return;
    this.saveStatus.set('saving');
    this.api.updateDocument(doc.id, {
      title: doc.title, template: this.activeTemplate(),
      colorScheme: this.colorScheme(),
      personalInfo: doc.personalInfo, summary: doc.summary,
      experience: doc.experience, education: doc.education,
      skills: doc.skills, certifications: doc.certifications,
      projects: doc.projects, languages: doc.languages,
      customSections: doc.customSections,
    }).subscribe({
      next: () => this.saveStatus.set('saved'),
      error: () => this.saveStatus.set('unsaved'),
    });
  }
}
