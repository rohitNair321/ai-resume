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
} from 'src/app/core/services/chat-api.service';
import { CommonApp } from 'src/app/core/services/common';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { ChatSession } from 'src/app/core/services/chat.service';
import { ConfirmModalComponent } from 'src/app/shared/components/confirm-modal/confirm-modal.component';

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
    ConfirmModalComponent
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
  private _demoTimer: ReturnType<typeof setInterval> | null = null;

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly recentSessions = computed<ChatSession[]>(() =>
    this.aiChatService.chatService.chatSessions()
      .filter(s => s.matchScore != null || !!s.resumeId)
      .slice(0, 4)
  );

  readonly targetRole = computed(() => {
    const firstLine = this.lastJobDescription().split(/\r?\n/).map(line => line.trim()).find(Boolean);
    return firstLine ? (firstLine.length > 58 ? `${firstLine.slice(0, 55)}…` : firstLine) : 'Target role';
  });

  readonly analysisSteps = signal<AnalysisStep[]>(this._freshSteps());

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
    () => !!this.selectedFile() && !!this.inputText().trim() && !this.isLoading()
  );

  // confirm modal
  readonly confirmDeleteSession = signal<{id: string, title: string} | null>(null);
  readonly confirmDeleteMessage = computed(() =>{
    const target = this.confirmDeleteSession();
    return target ? target.title+" and all it's history will be permanently deleted." : "";
  })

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
  }

  ngOnDestroy(): void {
    this._stopElapsedTimer();
    if (this._demoTimer) clearInterval(this._demoTimer);
    if (this._resetSub) this._resetSub.unsubscribe();
  }

  // ── File upload handlers ────────────────────────────────────────────────────

  triggerFileInput(): void {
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
    const file = event.dataTransfer?.files?.[0] ?? null;
    this._handleFile(file);
  }

  removeFile(): void {
    this.selectedFile.set(null);
  }

  private _handleFile(file: File | null): void {
    if (!file) return;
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
    this.selectedFile.set(file);
  }

  openRecentSession(session: ChatSession): void {
    this.aiChatService.chatService.selectSession(session.id);
    this.router.navigate(['/analysis', session.id]);
  }

  deleteRecentSession(session: ChatSession, event: Event): void {
    event.stopPropagation();
    // implement delete handler here using the snippet provided in chat
    this.confirmDeleteSession.set({id: session.id, title: session.title || 'this analysis'});
  }

  confirmSessionDelete(): void{
    const target = this.confirmDeleteSession();
    if (!target) return;
    this.confirmDeleteSession.set(null);

    this.aiChatService.chatService.deleteSession(target.id).subscribe({
      next: () =>{
        this.aiChatService.chatService.chatSessions.update(list => 
          list.filter(item => item.id != target.id)
        );
        if(this.aiChatService.chatService.selectedSessionId() === target.id){
          this.aiChatService.chatService.deselectSession();
        }
        if(this.analysisState.current()?.sessionId === target.id){
          this.analysisState.clear();
        }
        this.alertService.showAlert('Analyses Deleted.', 'success');
      },
      error: () => {
        this.alertService.showAlert("Could not delete the analysis, Please try again.", "error");
      }
    })
  }

  cancelSessionDelete(): void{
    this.confirmDeleteSession.set(null);
  }

  // ── Pipeline execution ──────────────────────────────────────────────────────

  runAnalysis(): void {
    const file = this.selectedFile();
    const jd = this.inputText().trim();
    if (!file || !jd || this.isLoading()) return;

    this._resetState();
    this.lastJobDescription.set(jd);
    this.activeFileName.set(file.name);
    this.isLoading.set(true);
    this._startElapsedTimer();
    this._setStepStatus('resume', 'active');
    this._appendPipelineLog('Resume uploaded. Starting secure PDF parsing.');

    if (this.isAuthenticated()) {
      this._createChatSessionForAnalysis(jd);
    }

    this.inputText.set('');
    this.selectedFile.set(null);

    this.aiChatService.streamCareerPipelineWithFile(file, jd).subscribe({
      next: (event) => this._handleStreamEvent(event),
      error: (err) => {
        console.error('[Pipeline] stream error', err);
        this.errorMessage.set(err?.message || 'Something went wrong while analyzing your resume. Please try again.');
        this._appendPipelineLog('The analysis stream disconnected. Please try again.', 'error');
        this._stopElapsedTimer();
        this.isLoading.set(false);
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
      this._stopElapsedTimer();
      this.errorMessage.set(event.message ?? 'Analysis failed. Please try again.');
      this._appendPipelineLog(event.message ?? 'Pipeline failed.', 'error');
      this.isLoading.set(false);
      return;
    }

    switch (stepType) {
      case 'resume':
        if (event.status === 'started') {
          this._setStepStatus('resume', 'active');
          this._appendPipelineLog('Parsing resume PDF and extracting skills & experience.');
        } else if (event.status === 'completed') {
          this.resumeData.set(event.data);
          this._setStepStatus('resume', 'done');
          this._setStepStatus('jobMatch', 'active');
          this._appendPipelineLog(`Resume parsed — ${event.data?.skillCount ?? event.data?.skills?.length ?? 0} skills identified.`);
        } else if (event.status === 'failed') {
          this._stopElapsedTimer();
          this._setStepStatus('resume', 'failed');
          this.errorMessage.set(event.message ?? 'Resume parsing failed.');
          this._appendPipelineLog(event.message ?? 'Resume parsing failed.', 'error');
          this.isLoading.set(false);
        }
        break;

      case 'jobMatch':
        if (event.status === 'started') {
          this._setStepStatus('jobMatch', 'active');
          this._appendPipelineLog('Scoring resume skills against the target job description.');
        } else if (event.status === 'completed') {
          this.jobMatch.set(this._normalizeJobMatch(event.data));
          this._setStepStatus('jobMatch', 'done');
          this._setStepStatus('questions', 'active');
          this._appendPipelineLog(`Role fit calculated — ${event.data?.matchScore ?? 0}% match.`);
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

    const title = this.targetRole() !== 'Target role'
      ? this.targetRole()
      : (this.resumeData()?.name || this.activeFileName() || 'Resume Analysis');

    const results: any = {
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

  private _freshSteps(): AnalysisStep[] {
    return [
      { key: 'resume',    label: 'Parse Resume',       activeDetail: 'Extracting skills, projects, and experience from your PDF…', icon: 'description',   status: 'pending' },
      { key: 'jobMatch',  label: 'Score Role Fit',     activeDetail: 'Comparing your profile against the target job description…', icon: 'manage_search', status: 'pending' },
      { key: 'questions', label: 'Craft Assessment',   activeDetail: 'Generating resume-grounded questions with randomized options…', icon: 'psychology', status: 'pending' },
      { key: 'gap',       label: 'Analyze Skill Gaps', activeDetail: 'Identifying blocking vs. nice-to-have skills & readiness…',  icon: 'analytics',     status: 'pending' },
      { key: 'done',      label: 'Prepare Report',     activeDetail: 'Saving your analysis and opening your dedicated report…',     icon: 'rocket_launch', status: 'pending' },
    ];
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

  private _createChatSessionForAnalysis(jobDescription: string): void {
    const firstLine = jobDescription.split(/\r?\n/).map(l => l.trim()).find(Boolean) || 'Resume Analysis';
    const title = firstLine.length > 52 ? `${firstLine.slice(0, 49)}…` : firstLine;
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
        summary: String(raw.summary ?? '').trim(),
      };
    } catch {
      return null;
    }
  }

  private _resetState(): void {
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
    this.analysisSteps.set(this._freshSteps());
  }
}
