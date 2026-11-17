import {
  Component, OnInit, OnDestroy, inject, signal, computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule, DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService, ResumeDocument, ResumeDocumentVersion } from 'src/app/core/services/chat-api.service';
import { AuthService } from 'src/app/auth/services/auth.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';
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
    CommonModule, RouterModule, DatePipe, AuthRequiredComponent,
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
  readonly isExporting = signal<'pdf' | 'docx' | 'naukri' | null>(null);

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

    const id = this.route.snapshot.paramMap.get('id');
    const importFrom = this.route.snapshot.queryParamMap.get('importFrom');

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
    this.canRetryImport.set(false);
    this.createFreshDocument();
  }

  private _importResume(): void {
    const resumeId = this._importFromId;
    if (!resumeId) return;
    this.api.importResumeDocument(resumeId).subscribe({
      next: (doc) => {
        this._applyDocument(doc);
        this.isLoading.set(false);
        this.router.navigate(['/resume/builder', doc.id], { replaceUrl: true });
      },
      error: () => {
        this.errorMessage.set('Could not import your parsed resume. Please try again or start from a blank template.');
        this.isLoading.set(false);
      },
    });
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

  export(format: 'pdf' | 'docx' | 'naukri'): void {
    const doc = this.document();
    if (!doc || this.isExporting()) return;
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
