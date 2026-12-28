import { CommonModule } from '@angular/common';
import { Component, ElementRef, Injector, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { trigger, transition, style, animate } from '@angular/animations';
import {
  GapAnalysisData,
  InterviewQuestion,
  JobMatchData,
  PipelineStreamEvent,
  PrepRoadmapData,
  ResumeData,
  SavedResumeSummary,
} from 'src/app/core/services/chat-api.service';
import { CommonApp } from 'src/app/core/services/common';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import { ChatSession } from 'src/app/core/services/chat.service';
import { extractSmartJdTitle } from 'src/app/core/utils/jd-title.util';
import { MiHoverCard, miAlert } from '@mimas-ui/angular';

interface AnalysisStep {
  key: 'resume' | 'jobMatch' | 'questions' | 'gap' | 'done';
  label: string;
  activeDetail: string;
  icon: string;
  status: 'pending' | 'active' | 'done' | 'failed';
}

interface PipelineLogEntry {
  id: string;
  time: string;
  message: string;
  tone: 'info' | 'error';
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    MiHoverCard,
  ],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(14px)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('200ms ease-out', style({ opacity: 1 })),
      ]),
    ]),
  ],
})
export class HomeComponent extends CommonApp implements OnInit, OnDestroy {
  @ViewChild('fileInput') resumeInputRef: ElementRef<HTMLInputElement> | undefined;

  private readonly analysisState = inject(AnalysisStateService);
  readonly featureFlags = inject(FeatureFlagsService);

  readonly selectedFile = signal<File | null>(null);
  readonly inputText = signal<string>('');
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly isDragOver = signal<boolean>(false);
  readonly showSamplePreview = signal<boolean>(false);

  // Live pipeline state
  readonly currentChatSessionId = signal<string | null>(null);
  readonly resumeData = signal<ResumeData | null>(null);
  readonly questions = signal<InterviewQuestion[]>([]);
  readonly questionSetId = signal<string | null>(null);
  readonly jobMatch = signal<JobMatchData | null>(null);
  readonly gapAnalysis = signal<GapAnalysisData | null>(null);
  readonly roadmapData = signal<PrepRoadmapData | null>(null);
  readonly lastJobDescription = signal('');
  readonly activeFileName = signal('');
  readonly pipelineLogs = signal<PipelineLogEntry[]>([]);
  readonly elapsedSeconds = signal(0);

  private _elapsedTimer: ReturnType<typeof setInterval> | null = null;
  private _resetSub: Subscription | null = null;
  private _streamSub: Subscription | null = null;
  private _demoTimer: ReturnType<typeof setInterval> | null = null;

  readonly maxSavedResumes = 3;
  readonly savedResumes = signal<SavedResumeSummary[]>([]);
  readonly selectedSavedResumeId = signal<string | null>(null);

  /** Non-blocking "Continue Prep Plan" resume card shown at the top of /home for active learners. */
  readonly nextPrepResumeBanner = signal<{
    planId: string;
    role: string;
    week: number;
    dayIndex: number;
    topic: string;
    completedCount: number;
    totalCount: number;
  } | null>(null);

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly hasReachedResumeLimit = computed(
    () => this.isAuthenticated() && this.savedResumes().length >= this.maxSavedResumes
  );
  readonly selectedSavedResume = computed(() =>
    this.savedResumes().find(r => r.id === this.selectedSavedResumeId()) ?? null
  );
  readonly recentSessions = computed<ChatSession[]>(() =>
    this.aiChatService.chatService.chatSessions()
      .filter(s => s.matchScore != null || !!s.resumeId)
      .slice(0, 4)
  );

  readonly hasJd = computed(() => this.inputText().trim().length > 0);

  readonly targetRole = computed(() => {
    const inferred = (this.jobMatch()?.inferredRole ?? '').trim();
    const extracted = extractSmartJdTitle(this.lastJobDescription(), inferred || null, 58);
    if (extracted) return extracted;
    return this.hasJd() ? 'Role Fit Analysis' : 'Resume-Only Audit';
  });

  readonly analysisSteps = signal<AnalysisStep[]>(this._freshSteps(true));

  readonly activeStage = computed(() =>
    this.analysisSteps().find(s => s.status === 'active')
    ?? this.analysisSteps().find(s => s.status === 'failed')
    ?? this.analysisSteps()[this.analysisSteps().length - 1]
  );

  readonly pipelineProgressPct = computed(() => {
    const steps = this.analysisSteps();
    const doneCount = steps.filter(s => s.status === 'done').length;
    const hasActive = steps.some(s => s.status === 'active');
    const raw = Math.round(((doneCount + (hasActive ? 0.5 : 0)) / steps.length) * 100);
    return Math.min(100, Math.max(8, raw));
  });

  readonly formattedElapsed = computed(() => {
    const s = this.elapsedSeconds();
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${sec.toString().padStart(2, '0')}`;
  });

  readonly canSubmit = computed(
    () => (!!this.selectedFile() || !!this.selectedSavedResumeId()) && !this.isLoading()
  );

  // On-demand sample preview state
  readonly demoSamples = [
    {
      role: 'Junior Backend Developer', stack: '.NET / PostgreSQL',
      name: 'Alex Morgan', experience: '2 years experience', education: 'B.S. Computer Science', skillCount: 12,
      skills: ['C#', '.NET 8', 'PostgreSQL', 'REST APIs', 'Docker'],
      requirements: ['Build and maintain REST APIs with ASP.NET Core', 'Design reliable PostgreSQL data models', 'Collaborate on testing and cloud deployment'],
    },
    {
      role: 'Senior Frontend Engineer', stack: 'Angular / TypeScript',
      name: 'Taylor Jordan', experience: '8 years experience', education: 'B.S. Software Engineering', skillCount: 18,
      skills: ['Angular', 'TypeScript', 'RxJS', 'Design Systems', 'Accessibility'],
      requirements: ['Lead architecture for large Angular applications', 'Build accessible component systems', 'Improve frontend performance and mentor engineers'],
    },
  ];
  readonly selectedDemoIndex = signal(0);
  readonly demoRunning = signal(false);
  readonly demoComplete = signal(false);
  readonly demoStep = signal(0);
  readonly demoAnswers = signal<Record<number, number>>({});
  readonly demoSteps = [
    'Parsing Resume...',
    'Calculating Role Fit...',
    'Crafting Assessment...',
    'Finalizing Report',
  ];
  readonly demoQuestions = [
    {
      prompt: 'Your resume describes building REST APIs with ASP.NET Core. How would you keep a high-traffic endpoint responsive when database calls slow down?',
      evidence: 'Built and maintained REST APIs using ASP.NET Core for customer-facing workflows.',
      options: ['Increase every server timeout so requests wait longer', 'Add bounded async I/O, measure query latency, and apply caching where data freshness allows', 'Move all data into application memory permanently', 'Retry every database call without a limit'],
      correct: 1,
    },
    {
      prompt: 'You modelled application data in PostgreSQL. What would you check first when a query becomes slow as the dataset grows?',
      evidence: 'Designed PostgreSQL schemas and optimized queries for growing application datasets.',
      options: ['Add an index to every column', 'Replace relational data with JSON for all queries', 'Inspect the query plan and real workload, then validate indexes against selectivity', 'Scale the database before measuring anything'],
      correct: 2,
    },
  ];

  constructor(public override injector: Injector) {
    super(injector);
  }

  ngOnInit(): void {
    this._resetSub = this.aiChatService.chatService.resetRequested$.subscribe(() => {
      this._resetState();
      this.aiChatService.chatService.deselectSession();
    });
    if (this.isAuthenticated()) {
      this._loadSavedResumes();
      this._loadNextPrepPlanBanner();
    }
  }

  /** Fetches the user's active prep plan to render a subtle non-blocking "Continue Day N" card on /home. */
  private _loadNextPrepPlanBanner(): void {
    if (!this.featureFlags.canAccess('prep-plan')) return;
    this.aiChatService.getUserPrepPlans().subscribe({
      next: ({ activePlan }) => {
        if (!activePlan || activePlan.completedCount >= activePlan.totalCount) {
          this.nextPrepResumeBanner.set(null);
          return;
        }
        const done = new Set((activePlan.progress ?? []).map(item => `${item.week}-${item.taskIndex}`));
        for (const week of [1, 2, 3, 4] as const) {
          const days = week === 1 ? activePlan.week1 : week === 2 ? activePlan.week2 : week === 3 ? activePlan.week3 : activePlan.week4;
          for (let dayIndex = 0; dayIndex < (days?.length ?? 0); dayIndex++) {
            if (!done.has(`${week}-${dayIndex}`)) {
              this.nextPrepResumeBanner.set({
                planId: activePlan.id,
                role: activePlan.targetRole,
                week,
                dayIndex,
                topic: days[dayIndex]?.topic || `Week ${week}, Day ${dayIndex + 1}`,
                completedCount: activePlan.completedCount,
                totalCount: activePlan.totalCount,
              });
              return;
            }
          }
        }
      },
      error: () => { /* non-fatal */ },
    });
  }

  /** Loads saved resumes from the shared Signal cache first, falling back to GET /resume/mine. */
  private _loadSavedResumes(): void {
    const cached = this.analysisState.getCachedSavedResumes();
    if (cached) {
      this.savedResumes.set(cached);
      return;
    }
    this.aiChatService.listSavedResumes().subscribe({
      next: (list) => {
        const resumes = list ?? [];
        this.analysisState.setCachedSavedResumes(resumes);
        this.savedResumes.set(resumes);
      },
      error: () => { /* non-fatal */ },
    });
  }

  ngOnDestroy(): void {
    this._stopElapsedTimer();
    if (this._demoTimer) {
      clearInterval(this._demoTimer);
      this._demoTimer = null;
    }
    this._resetSub?.unsubscribe();
    this._resetSub = null;
    // Unsubscribing active SSE aborts the fetch stream & triggers backend RequestAborted cancellation
    this._streamSub?.unsubscribe();
    this._streamSub = null;
  }

  // ── File upload handlers ────────────────────────────────────────────────────

  triggerFileInput(): void {
    if (this.hasReachedResumeLimit()) {
      void this._showResumeLimitAlert();
      return;
    }
    this.resumeInputRef?.nativeElement.click();
  }

  onFileSelected(event: Event): void {
    const el = event.target as HTMLInputElement;
    this._handleFile(el.files?.[0] ?? null);
    el.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  onDragLeave(): void {
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    if (this.hasReachedResumeLimit()) {
      void this._showResumeLimitAlert();
      return;
    }
    const file = event.dataTransfer?.files?.[0] ?? null;
    this._handleFile(file);
  }

  removeFile(): void {
    this.selectedFile.set(null);
  }

  selectSavedResume(resume: SavedResumeSummary): void {
    if (this.selectedSavedResumeId() === resume.id) {
      this.selectedSavedResumeId.set(null);
      return;
    }
    this.selectedFile.set(null);
    this.selectedSavedResumeId.set(resume.id);
    this.errorMessage.set(null);
  }

  /** Prompts via Mimas UI `miAlert` and removes a saved resume when confirmed. */
  async requestDeleteSavedResume(resume: SavedResumeSummary, event: Event): Promise<void> {
    event.stopPropagation();
    const label = resume.fileName || resume.name || 'This resume';
    const confirmed = await miAlert({
      variant: 'warning',
      confirmVariant: 'danger',
      title: 'Delete saved resume?',
      message: `"${label}" will be permanently removed from your saved resumes so you can upload a new one.`,
      confirmText: 'Delete',
      cancelText: 'Keep it',
      showCancel: true,
      sound: false,
    });
    if (!confirmed) return;

    this.aiChatService.deleteSavedResume(resume.id).subscribe({
      next: () => {
        const remaining = this.savedResumes().filter(item => item.id !== resume.id);
        this.savedResumes.set(remaining);
        this.analysisState.setCachedSavedResumes(remaining);
        if (this.selectedSavedResumeId() === resume.id) {
          this.selectedSavedResumeId.set(null);
        }
        this.alertService.showAlert('Saved resume removed.', 'success');
      },
      error: () => {
        this.alertService.showAlert('Could not delete that resume. Please try again.', 'error');
      },
    });
  }

  private async _showResumeLimitAlert(): Promise<void> {
    await miAlert({
      variant: 'warning',
      confirmVariant: 'warning',
      title: 'Maximum 3 saved resumes reached',
      message: 'You can store up to 3 resumes at a time. Delete an older resume from your saved list below to upload a new one — or pick an existing resume to analyze against a new job description.',
      confirmText: 'Got it',
      showCancel: false,
      sound: false,
    });
  }

  private _handleFile(file: File | null): void {
    if (!file) return;
    if (this.hasReachedResumeLimit()) {
      void this._showResumeLimitAlert();
      return;
    }
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) {
      this.errorMessage.set('Please upload a PDF resume (max 5 MB).');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.errorMessage.set('File must be 5 MB or less.');
      return;
    }
    this.errorMessage.set(null);
    this.selectedSavedResumeId.set(null);
    this.selectedFile.set(file);
  }

  openRecentSession(session: ChatSession): void {
    this.aiChatService.chatService.selectSession(session.id);
    this.router.navigate(['/analysis', session.id]);
  }

  /** Prompts via Mimas UI `miAlert` and deletes a recent analysis session when confirmed. */
  async deleteRecentSession(session: ChatSession, event: Event): Promise<void> {
    event.stopPropagation();
    const label = session.title || 'this analysis';
    const confirmed = await miAlert({
      variant: 'warning',
      confirmVariant: 'danger',
      title: 'Delete analysis?',
      message: `"${label}" and all its history will be permanently deleted.`,
      confirmText: 'Delete',
      cancelText: 'Keep it',
      showCancel: true,
      sound: false,
    });
    if (!confirmed) return;

    this.aiChatService.chatService.deleteSession(session.id).subscribe({
      next: () => {
        this.aiChatService.chatService.chatSessions.update(list =>
          list.filter(item => item.id !== session.id)
        );
        if (this.aiChatService.chatService.selectedSessionId() === session.id) {
          this.aiChatService.chatService.deselectSession();
        }
        if (this.analysisState.current()?.sessionId === session.id) {
          this.analysisState.clear();
        }
        this.alertService.showAlert('Analysis deleted.', 'success');
      },
      error: () => {
        this.alertService.showAlert('Could not delete that analysis. Please try again.', 'error');
      },
    });
  }

  // ── Pipeline execution ──────────────────────────────────────────────────────

  runAnalysis(): void {
    const file = this.selectedFile();
    const saved = this.selectedSavedResume();
    const jd = this.inputText().trim();
    if ((!file && !saved) || this.isLoading()) return;

    const hasJd = jd.length > 0;
    const displayFileName = file?.name || saved?.fileName || saved?.name || 'Saved Resume';
    this._resetState(hasJd);
    this.lastJobDescription.set(jd);
    this.activeFileName.set(displayFileName);
    this.isLoading.set(true);
    this._startElapsedTimer();
    this._setStepStatus('resume', 'active');
    this._appendPipelineLog(saved
      ? `Using saved resume "${displayFileName}" — skipping PDF upload.`
      : (hasJd
          ? 'Resume uploaded. Starting secure PDF parsing.'
          : 'Resume uploaded. Starting standalone Resume-Only Audit.'));

    if (this.isAuthenticated()) {
      this._createChatSessionForAnalysis(jd, displayFileName);
    }

    this.inputText.set('');
    this.selectedFile.set(null);
    this.selectedSavedResumeId.set(null);

    const stream$ = saved
      ? this.aiChatService.streamCareerPipelineWithSavedResume(saved.id, jd)
      : this.aiChatService.streamCareerPipelineWithFile(file!, jd);

    // Cancel any prior in-flight SSE stream before starting a new one
    this._streamSub?.unsubscribe();
    this._streamSub = stream$.subscribe({
      next: (event) => this._handleStreamEvent(event),
      error: (err) => {
        console.error('[Pipeline] stream error', err);
        const msg = err?.message || 'Something went wrong while analyzing your resume. Please try again.';
        if (msg.toLowerCase().includes('up to 3 saved resumes') || msg.toLowerCase().includes('maximum')) {
          void this._showResumeLimitAlert();
        } else {
          this.errorMessage.set(msg);
        }
        this._appendPipelineLog('The analysis stream disconnected. Please try again.', 'error');
        this._recoverAfterPipelineFailure();
      },
    });
  }

  private _handleStreamEvent(event: PipelineStreamEvent): void {
    if (!event) return;
    const eventName = event._event;
    const stepType = event.type;

    if (eventName === 'done' || stepType === 'done') {
      this._stopElapsedTimer();
      if (event.success === false) {
        this.errorMessage.set(this.errorMessage() ?? 'The analysis could not be completed. Please check your PDF and try again.');
        this._appendPipelineLog('Analysis stopped before the report could be created.', 'error');
        this._setStepStatus('done', 'failed');
        this.isLoading.set(false);
        return;
      }

      this._setStepStatus('done', 'done');
      this._appendPipelineLog('Report ready — opening your dedicated analysis view.');
      this._saveAndNavigateToReport();
      return;
    }

    if (eventName === 'error' || stepType === 'error') {
      this.errorMessage.set(event.message ?? 'Analysis failed. Please try again.');
      this._appendPipelineLog(event.message ?? 'Pipeline failed.', 'error');
      this._recoverAfterPipelineFailure();
      return;
    }

    switch (stepType) {
      case 'resume':
        if (event.status === 'started') {
          this._setStepStatus('resume', 'active');
          this._appendPipelineLog('Parsing resume PDF and extracting skills & experience.');
        } else if (event.status === 'completed') {
          this.resumeData.set(event.data);
          // A new PDF may have been persisted — invalidate saved-resumes cache so counts stay accurate
          this.analysisState.invalidateSavedResumes();
          this._setStepStatus('resume', 'done');
          this._setStepStatus('jobMatch', 'active');
          this._appendPipelineLog(`Resume parsed — ${event.data?.skillCount ?? event.data?.skills?.length ?? 0} skills identified.`);
        } else if (event.status === 'failed') {
          this._setStepStatus('resume', 'failed');
          this.errorMessage.set(event.message ?? 'Resume parsing failed.');
          this._appendPipelineLog(event.message ?? 'Resume parsing failed.', 'error');
          this._recoverAfterPipelineFailure();
        }
        break;

      case 'jobMatch':
        if (event.status === 'started') {
          this._setStepStatus('jobMatch', 'active');
          this._appendPipelineLog(this.lastJobDescription().trim()
            ? 'Scoring resume skills against the target job description.'
            : 'Auditing resume strength and inferring primary target role.');
        } else if (event.status === 'completed') {
          const normalized = this._normalizeJobMatch(event.data);
          this.jobMatch.set(normalized);
          this._setStepStatus('jobMatch', 'done');
          this._setStepStatus('questions', 'active');
          this._appendPipelineLog(normalized?.method === 'resume_audit'
            ? `Resume audit complete — ${normalized.matchScore}% strength${normalized.inferredRole ? ` (${normalized.inferredRole})` : ''}.`
            : `Role fit calculated — ${event.data?.matchScore ?? 0}% match.`);
        } else if (event.status === 'failed') {
          this._setStepStatus('jobMatch', 'failed');
          this._setStepStatus('questions', 'active');
          this._appendPipelineLog(event.message ?? 'Role fit scoring failed — continuing.', 'error');
        }
        break;

      case 'questions':
        if (event.status === 'started') {
          this._setStepStatus('questions', 'active');
          this._appendPipelineLog('Crafting resume-grounded assessment questions.');
        } else if (event.status === 'completed') {
          this.questions.set(this._normalizeQuestions(event.data));
          this._setStepStatus('questions', 'done');
          this._setStepStatus('gap', 'active');
          this._appendPipelineLog(`${this.questions().length} assessment questions ready.`);
        } else if (event.status === 'failed') {
          this._setStepStatus('questions', 'failed');
          this._setStepStatus('gap', 'active');
          this._appendPipelineLog(event.message ?? 'Question generation failed — continuing.', 'error');
        }
        break;

      case 'gap':
        if (event.status === 'started') {
          this._setStepStatus('gap', 'active');
          this._appendPipelineLog('Classifying blocking vs. nice-to-have skill gaps.');
        } else if (event.status === 'completed' && event.data) {
          this.gapAnalysis.set(event.data);
          this._setStepStatus('gap', 'done');
          this._setStepStatus('done', 'active');
          this._appendPipelineLog(`Skill gaps analyzed — readiness score ${event.data?.readinessScore ?? 0}/100.`);
        } else if (event.status === 'failed') {
          this._setStepStatus('gap', 'done');
          this._setStepStatus('done', 'active');
          this._appendPipelineLog('Gap analysis skipped — finalizing your report.');
        }
        break;

      case 'prepRoadmap':
        if (event.status === 'completed' && event.data) {
          this.roadmapData.set(event.data);
        }
        break;
    }
  }

  private _saveAndNavigateToReport(): void {
    const sessionId = this.currentChatSessionId();
    const match = this.jobMatch();
    const qs = this.questions();
    const gap = this.gapAnalysis();

    this.analysisState.setAnalysis({
      sessionId,
      fileName: this.activeFileName(),
      jobDescription: this.lastJobDescription(),
      resumeData: this.resumeData(),
      jobMatch: match,
      questions: qs,
      questionSetId: this.questionSetId(),
      gapAnalysis: gap,
      roadmapData: this.roadmapData(),
    });

    const navigateNow = () => {
      this.isLoading.set(false);
      const targetId = sessionId || 'local';
      this.router.navigate(['/analysis', targetId]);
    };

    if (!sessionId || !this.isAuthenticated()) {
      setTimeout(navigateNow, 350);
      return;
    }

    const title = this.lastJobDescription().trim()
      ? (extractSmartJdTitle(this.lastJobDescription(), match?.inferredRole, 56) || `Role Fit — ${this._cleanFileTitle(this.activeFileName())}`)
      : (match?.inferredRole
          ? `Resume Audit — ${match.inferredRole}`
          : `Resume Audit — ${this._cleanFileTitle(this.activeFileName())}`);

    const results = {
      title,
      resumeId: this.resumeData()?.id,
      matchScore: match?.matchScore,
      matchedSkills: match?.matchedSkills,
      missingSkills: match?.missingSkills,
      summary: match?.summary,
      questions: qs,
      gapAnalysisId: gap?.id,
    };

    this.aiChatService.chatService.saveAnalysisResults(sessionId, results).subscribe({
      next: () => {
        this.aiChatService.chatService.chatSessions.update(list =>
          list.map(s => s.id === sessionId
            ? { ...s, title, matchScore: match?.matchScore, resumeId: this.resumeData()?.id, gapAnalysisId: gap?.id }
            : s)
        );
        setTimeout(navigateNow, 250);
      },
      error: () => setTimeout(navigateNow, 250),
    });
  }

  // ── On-demand sample preview helpers ────────────────────────────────────────

  toggleSamplePreview(): void {
    this.showSamplePreview.update(v => !v);
  }

  selectDemoSample(index: number): void {
    this.selectedDemoIndex.set(index);
    this.demoComplete.set(false);
    this.demoAnswers.set({});
  }

  runDemo(): void {
    if (this.demoRunning()) return;
    if (this._demoTimer) clearInterval(this._demoTimer);
    this.demoRunning.set(true);
    this.demoComplete.set(false);
    this.demoStep.set(0);
    this.demoAnswers.set({});
    this._demoTimer = setInterval(() => {
      const next = this.demoStep() + 1;
      if (next >= this.demoSteps.length) {
        if (this._demoTimer) clearInterval(this._demoTimer);
        this._demoTimer = null;
        this.demoRunning.set(false);
        this.demoComplete.set(true);
        return;
      }
      this.demoStep.set(next);
    }, 850);
  }

  selectDemoAnswer(questionIndex: number, optionIndex: number): void {
    this.demoAnswers.update(answers => ({ ...answers, [questionIndex]: optionIndex }));
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private _freshSteps(hasJd: boolean = true): AnalysisStep[] {
    return [
      { key: 'resume',    label: 'Parse Resume',
        activeDetail: 'Extracting skills, projects, and experience from your PDF…',
        icon: 'description',   status: 'pending' },
      { key: 'jobMatch',  label: hasJd ? 'Score Role Fit' : 'Audit Resume Strength',
        activeDetail: hasJd
          ? 'Comparing your profile against the target job description…'
          : 'Inferring your target role and scoring standalone resume strength…',
        icon: 'manage_search', status: 'pending' },
      { key: 'questions', label: 'Craft Assessment',
        activeDetail: 'Generating resume-grounded questions with randomized options…',
        icon: 'psychology',    status: 'pending' },
      { key: 'gap',       label: hasJd ? 'Analyze Skill Gaps' : 'Identify Growth Gaps',
        activeDetail: hasJd
          ? 'Identifying blocking vs. nice-to-have skills & readiness…'
          : 'Prioritizing high-impact skills to sharpen for interviews…',
        icon: 'analytics',     status: 'pending' },
      { key: 'done',      label: 'Prepare Report',
        activeDetail: 'Saving your analysis and opening your dedicated report…',
        icon: 'rocket_launch', status: 'pending' },
    ];
  }

  private _cleanFileTitle(fileName?: string): string {
    const stripped = (fileName ?? '').replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
    if (!stripped) return 'Resume';
    return stripped.length > 36 ? `${stripped.slice(0, 33)}…` : stripped;
  }

  private _startElapsedTimer(): void {
    this._stopElapsedTimer();
    this.elapsedSeconds.set(0);
    this._elapsedTimer = setInterval(() => this.elapsedSeconds.update(s => s + 1), 1000);
  }

  private _stopElapsedTimer(): void {
    if (this._elapsedTimer) {
      clearInterval(this._elapsedTimer);
      this._elapsedTimer = null;
    }
  }

  /**
   * Restores the user's pasted JD (so they don't have to re-paste it after uploading
   * a wrong PDF) and removes any empty placeholder ChatSession created before Step 1 failed.
   */
  private _recoverAfterPipelineFailure(): void {
    this._stopElapsedTimer();
    this.isLoading.set(false);

    const priorJd = this.lastJobDescription();
    if (priorJd && !this.inputText().trim()) {
      this.inputText.set(priorJd);
    }

    const orphanId = this.currentChatSessionId();
    if (orphanId && this.isAuthenticated() && !this.resumeData()?.id) {
      this.currentChatSessionId.set(null);
      this.aiChatService.chatService.deleteSession(orphanId).subscribe({
        next: () => {
          this.aiChatService.chatService.chatSessions.update(list => list.filter(s => s.id !== orphanId));
          if (this.aiChatService.chatService.selectedSessionId() === orphanId) {
            this.aiChatService.chatService.deselectSession();
          }
        },
        error: () => { /* non-fatal cleanup */ },
      });
    }
  }

  private _setStepStatus(key: AnalysisStep['key'], status: AnalysisStep['status']): void {
    this.analysisSteps.update(steps =>
      steps.map(s => s.key === key ? { ...s, status } : s)
    );
  }

  private _appendPipelineLog(message: string, tone: PipelineLogEntry['tone'] = 'info'): void {
    const entry: PipelineLogEntry = {
      id: `${Date.now()}-${this.pipelineLogs().length}`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
      message,
      tone,
    };
    this.pipelineLogs.update(entries => [...entries, entry].slice(-80));
  }

  private _createChatSessionForAnalysis(jobDescription: string, fileName?: string): void {
    const smartTitle = extractSmartJdTitle(jobDescription, null, 52);
    const title = smartTitle
      ?? (jobDescription.trim()
        ? `Role Fit — ${this._cleanFileTitle(fileName)}`
        : `Resume Audit — ${this._cleanFileTitle(fileName)}`);
    this.aiChatService.chatService.createSession(title, jobDescription).subscribe({
      next: (res) => {
        const session = res?.data;
        if (session?.id) {
          this.currentChatSessionId.set(session.id);
          this.aiChatService.chatService.chatSessions.update(sessions => [session, ...sessions]);
          this.aiChatService.chatService.selectSession(session.id);
        }
      },
      error: (err) => console.error('[Chat] Failed to create session:', err),
    });
  }

  private _normalizeQuestions(raw: any): InterviewQuestion[] {
    if (!raw) return [];
    try {
      const list = raw.data?.questions ?? raw.questions ?? (Array.isArray(raw) ? raw : []);
      if (typeof raw.data?.id === 'string' && Array.isArray(raw.data?.questions)) {
        this.questionSetId.set(raw.data.id);
      }
      if (!Array.isArray(list)) return [];

      return list
        .map((item: any) => {
          if (typeof item === 'string') return { question: item };
          const question = String(item?.questionText ?? item?.question ?? '').trim();
          const evaluationCriteria = Array.isArray(item?.evaluationCriteria)
            ? item.evaluationCriteria.filter((c: any) => typeof c === 'string' && c.trim())
            : typeof item?.evaluationCriteria === 'string' ? [item.evaluationCriteria.trim()] : [];
          const options = Array.isArray(item?.options)
            ? item.options.filter((o: any) => typeof o === 'string' && o.trim()).slice(0, 4)
            : [];
          const correctOptionIndex = Number.isInteger(item?.correctOptionIndex) && item.correctOptionIndex >= 0 && item.correctOptionIndex <= 3
            ? item.correctOptionIndex : -1;
          const correctOptionIndices = Array.isArray(item?.correctOptionIndices)
            ? item.correctOptionIndices.filter((n: any) => Number.isInteger(n) && n >= 0 && n <= 3)
            : (correctOptionIndex >= 0 ? [correctOptionIndex] : []);
          const rawType = typeof item?.questionType === 'string' ? item.questionType.toLowerCase() : '';
          const questionType = (rawType === 'single' || rawType === 'multi' || rawType === 'text')
            ? rawType
            : (options.length > 0 ? (correctOptionIndices.length > 1 ? 'multi' : 'single') : 'text');

          return {
            id: item?.id,
            category: typeof item?.category === 'string' ? item.category : '',
            question,
            questionText: typeof item?.questionText === 'string' ? item.questionText : question,
            questionType,
            difficulty: item?.difficulty || 'medium',
            type: item?.type || 'scenario',
            targetSkill: typeof item?.targetSkill === 'string' ? item.targetSkill : undefined,
            sourceClaim: typeof item?.sourceClaim === 'string' ? item.sourceClaim : undefined,
            evaluationCriteria,
            options,
            correctOptionIndex,
            correctOptionIndices,
            selectedOptionIndex: Number.isInteger(item?.selectedOptionIndex) ? item.selectedOptionIndex : null,
            voiceAudioPath: typeof item?.voiceAudioPath === 'string' ? item.voiceAudioPath : null,
            followUp: item?.followUp,
            expectedKeyPoints: evaluationCriteria.length ? evaluationCriteria
              : Array.isArray(item?.expectedKeyPoints) ? item.expectedKeyPoints : [],
          };
        })
        .filter((q: InterviewQuestion) => !!q.question?.trim());
    } catch (err) {
      console.error('[Pipeline] Error normalizing questions:', err);
      return [];
    }
  }

  private _normalizeJobMatch(raw: any): JobMatchData | null {
    if (!raw) return null;
    try {
      return {
        matchScore: Math.min(100, Math.max(0, Number(raw.matchScore ?? 0))),
        matchedSkills: Array.isArray(raw.matchedSkills) ? raw.matchedSkills.filter((s: any) => typeof s === 'string') : [],
        missingSkills: Array.isArray(raw.missingSkills) ? raw.missingSkills.filter((s: any) => typeof s === 'string') : [],
        niceToHaveSkills: Array.isArray(raw.niceToHaveSkills) ? raw.niceToHaveSkills.filter((s: any) => typeof s === 'string') : [],
        summary: String(raw.summary ?? '').trim(),
        method: typeof raw.method === 'string' ? raw.method : undefined,
        inferredRole: typeof raw.inferredRole === 'string' && raw.inferredRole.trim() ? raw.inferredRole.trim() : undefined,
      };
    } catch {
      return null;
    }
  }

  private _resetState(hasJd: boolean = true): void {
    this._stopElapsedTimer();
    this.resumeData.set(null);
    this.questions.set([]);
    this.questionSetId.set(null);
    this.jobMatch.set(null);
    this.gapAnalysis.set(null);
    this.roadmapData.set(null);
    this.errorMessage.set(null);
    this.currentChatSessionId.set(null);
    this.lastJobDescription.set('');
    this.activeFileName.set('');
    this.pipelineLogs.set([]);
    this.elapsedSeconds.set(0);
    this.analysisSteps.set(this._freshSteps(hasJd));
  }
}
