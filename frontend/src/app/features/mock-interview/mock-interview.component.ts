import {
  Component, ChangeDetectionStrategy, ElementRef, Injector, OnInit, OnDestroy,
  signal, computed, effect,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { finalize } from 'rxjs';
import { CommonApp } from 'src/app/core/services/common';
import { VoiceService } from 'src/app/core/services/voice.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';
import { CodeEditorComponent } from 'src/app/shared/components/code-editor/code-editor.component';
import { MiSelect, miAlert, type MiSelectOption } from '@mimas-ui/angular';
import { CodeReview, SavedResumeSummary } from 'src/app/core/services/chat-api.service';
import { CodeRunResult, CodeRunnerService } from 'src/app/core/services/code-runner.service';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { trigger, transition, style, animate } from '@angular/animations';

type Mode = 'technical' | 'behavioral' | 'system-design' | 'coding';
type PracticeSource = 'resume' | 'role';
type Phase = 'setup' | 'question' | 'feedback' | 'scorecard';

interface TestCase {
  input: string;
  expectedOutput: string;
  explanation?: string;
}

interface Question {
  id: number;
  title?: string;
  category?: string;
  question?: string;
  questionText?: string;
  difficulty?: string;
  type?: string;
  followUp?: string;
  expectedKeyPoints?: string[];
  evaluationCriteria?: string[];
  language?: string;
  starterCode?: string;
  constraints?: string[];
  expectedComplexity?: string;
  testCases?: TestCase[];
}

interface AnswerRecord {
  questionIndex: number;
  question: string;
  answer: string;
  score: number;
  feedback: string;
  coveredKeyPoints: string[];
  missedKeyPoints: string[];
  improvements: string[];
  improvedAnswer: string;
  followUpQuestion?: string;
  skipped?: boolean;
}

interface PastMockSession {
  id: string;
  mode: string;
  avgScore: number;
  completedCount: number;
  status: string;
  createdAt: string;
}

interface FollowUpEval {
  score: number;
  feedback: string;
  improvedAnswer: string;
}

const TIMER_OPTIONS = [
  { label: '45 s', seconds: 45 },
  { label: '2 min', seconds: 120 },
  { label: '5 min', seconds: 300 },
  { label: 'No limit', seconds: 0 },
];

const ROLE_PRESETS: string[] = [
  'Full-Stack .NET + Angular',
  'Frontend React / Angular',
  'Backend APIs & SQL',
  'DSA & Algorithms (Medium)',
  'System Design & Scalability',
  'DevOps & Cloud Architecture',
];

const MODES: { id: Mode; label: string; icon: string; desc: string }[] = [
  { id: 'technical',     label: 'Technical',     icon: 'code',         desc: 'Resume-grounded concepts, debugging & architecture' },
  { id: 'coding',        label: 'Coding Arena',  icon: 'terminal',     desc: 'Live Monaco editor, starter code, test cases & AI review' },
  { id: 'behavioral',    label: 'Behavioural',   icon: 'psychology',   desc: 'STAR method, teamwork, ownership & leadership' },
  { id: 'system-design', label: 'System Design', icon: 'hub',          desc: 'Architecture, scalability & real-world trade-offs' },
];

@Component({
  selector: 'app-mock-interview',
  standalone: true,
  imports: [CommonModule, FormsModule, AuthRequiredComponent, CodeEditorComponent, MiSelect],
  templateUrl: './mock-interview.component.html',
  styleUrls: ['./mock-interview.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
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
export class MockInterviewComponent extends CommonApp implements OnInit, OnDestroy {
  private readonly http   = inject(HttpClient);
  private readonly hostRef = inject(ElementRef<HTMLElement>);
  private readonly codeRunner = inject(CodeRunnerService);
  private readonly analysisState = inject(AnalysisStateService);
  readonly voice          = inject(VoiceService);
  // private readonly route  = inject(ActivatedRoute);

  // ── Setup options (exposed to template) ──────────────────────────────────
  readonly modes        = MODES;
  readonly timerOptions = TIMER_OPTIONS;
  readonly rolePresets  = ROLE_PRESETS;

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  // ── Standalone practice source (Milestone A.4) ───────────────────────────
  readonly practiceSource   = signal<PracticeSource>('resume');
  readonly savedResumes     = signal<SavedResumeSummary[]>([]);
  readonly loadingResumes   = signal(false);
  readonly selectedResumeId = signal<string | null>(null);
  readonly targetRole       = signal<string>('Full-Stack .NET + Angular');

  readonly selectedResume = computed(() =>
    this.savedResumes().find(r => r.id === this.selectedResumeId()) ?? null
  );

  /** Splits comma-grouped resume skill categories into crisp short pills for compact mobile/desktop display. */
  readonly parsedResumeSkills = computed<string[]>(() => {
    const raw = this.selectedResume()?.skills ?? [];
    const seen = new Set<string>();
    const tags: string[] = [];
    for (const entry of raw) {
      for (const token of String(entry ?? '').split(/[,;|]/)) {
        const clean = token.replace(/\s+/g, ' ').trim();
        if (!clean) continue;
        const truncated = clean.length > 28 ? `${clean.slice(0, 26).trimEnd()}…` : clean;
        const key = truncated.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tags.push(truncated);
      }
    }
    return tags;
  });

  readonly compactResumeSkills = computed<string[]>(() => this.parsedResumeSkills().slice(0, 6));
  readonly extraResumeSkillCount = computed<number>(() => Math.max(0, this.parsedResumeSkills().length - 6));

  readonly resumeSelectOptions = computed<MiSelectOption[]>(() =>
    this.savedResumes().map(resume => ({
      value: resume.id,
      label: this.resumeLabel(resume),
      description: new Date(resume.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }),
      badge: resume.skills?.length ? `${resume.skills.length} skills` : undefined,
    }))
  );

  readonly canStartSession = computed(() => {
    if (this.isLoading()) return false;
    if (this.practiceSource() === 'role') {
      return this.targetRole().trim().length >= 2;
    }
    return !!this.selectedResumeId() || this.selectedMode() === 'coding';
  });

  // ── Signals ───────────────────────────────────────────────────────────────
  readonly phase          = signal<Phase>('setup');
  readonly selectedMode   = signal<Mode>('technical');
  readonly selectedTimer  = signal(120);           // auto-set smart pace by mode (no cluttered picker)
  readonly strictMode     = signal(false);         // Coach vs. Strict Griller (Milestone A.6)
  readonly examMode       = signal(true);          // Exam Mode (background eval, zero wait) vs. Live Coach
  readonly isLoading      = signal(false);
  readonly isSubmitting   = signal(false);
  readonly isFinalizing   = signal(false);
  readonly error          = signal<string | null>(null);

  // Recent attempts history on setup screen
  readonly recentAttempts = signal<PastMockSession[]>([]);
  readonly showAllAttempts = signal(false);
  readonly deletingAttemptId = signal<string | null>(null);
  private _confirmingDelete = false;
  readonly visibleAttempts = computed(() =>
    this.showAllAttempts() ? this.recentAttempts() : this.recentAttempts().slice(0, 2)
  );

  // Strict Follow-Up Drilling state (Milestone A.6)
  readonly followUpDraft      = signal('');
  readonly isSubmittingFollowUp = signal(false);
  readonly followUpResult     = signal<FollowUpEval | null>(null);

  // Two-column split scorecard selection
  readonly selectedScorecardIndex = signal(0);

  // Tracks background evaluations in Exam Mode so final submit awaits any in-flight HTTP calls
  private _pendingEvals: Promise<void>[] = [];

  // Voice (Phase 14.1) — TTS + ASR via VoiceService (touch devices use native keyboard mic)
  readonly isTouchDevice  =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;
  readonly voiceMode      = signal(false);   // hands-free: speak question → auto-listen

  // Coding pane (Phase 14.2 + Milestone A.5 Web Worker Run Code)
  readonly codeLanguages  = ['javascript', 'typescript', 'python', 'java', 'csharp', 'cpp', 'go', 'rust', 'sql'];
  readonly codeLanguage   = signal('javascript');
  readonly codeReview     = signal<CodeReview | null>(null);
  readonly isReviewing    = signal(false);
  readonly codeRunResult  = signal<CodeRunResult | null>(null);
  readonly isRunningCode  = signal(false);
  readonly canRunInBrowser = computed(() => this.codeRunner.isBrowserRunnable(this.codeLanguage()));

  // Session
  readonly sessionId      = signal<string | null>(null);
  readonly questions      = signal<Question[]>([]);
  readonly currentIndex   = signal(0);
  readonly answerText     = signal('');
  readonly answers        = signal<AnswerRecord[]>([]);
  readonly lastFeedback   = signal<AnswerRecord | null>(null);

  // Adaptive flow (Phase 13.5) — the server picks the next question by difficulty.
  readonly servedCount    = signal(0);                 // answered + skipped so far
  readonly sessionComplete = signal(false);
  readonly nextIndex      = signal<number | null>(null);
  readonly adaptNote      = signal<{ direction: string; difficulty: string } | null>(null);

  // Timer
  readonly timeLeft       = signal(0);
  readonly timerExpired   = signal(false);
  private _timerHandle: ReturnType<typeof setInterval> | null = null;

  // ── Params from query string ──────────────────────────────────────────────
  private _resumeId: string | null = null;
  private _jd: string = '';

  // ── Computed ──────────────────────────────────────────────────────────────
  readonly currentQuestion = computed(() => this.questions()[this.currentIndex()] ?? null);
  readonly currentQuestionText = computed(() => this.getQuestionText(this.currentQuestion()));
  readonly isCodingQuestion = computed(() => {
    const q = this.currentQuestion();
    if (!q) return false;
    return q.type?.toLowerCase() === 'coding'
      || q.category?.toLowerCase() === 'coding'
      || this.selectedMode() === 'coding';
  });
  readonly questionNumber  = computed(() => this.servedCount() + 1);
  readonly progressPct     = computed(() => {
    const t = this.questions().length;
    return t ? Math.round((this.servedCount() / t) * 100) : 0;
  });
  readonly avgScore        = computed(() => {
    const total = Math.max(this.questions().length, this.answers().length);
    if (!total) return 0;
    const sum = this.answers().filter(r => !r.skipped).reduce((s, r) => s + r.score, 0);
    return Math.round((sum / total) * 10) / 10;
  });
  readonly overallPercentage = computed(() => Math.round(this.avgScore() * 10));
  readonly answeredCount = computed(() => this.answers().filter(r => !r.skipped).length);
  readonly skippedCount  = computed(() => Math.max(0, this.questions().length - this.answeredCount()));
  readonly scorecardItems = computed<AnswerRecord[]>(() => {
    const qs = this.questions();
    const byIdx = new Map(this.answers().map(a => [a.questionIndex, a]));
    if (!qs.length) return [...this.answers()].sort((a, b) => a.questionIndex - b.questionIndex);
    return qs.map((q, idx) => byIdx.get(idx) ?? {
      questionIndex: idx,
      question: this.getQuestionText(q),
      answer: '',
      score: 0,
      feedback: 'Skipped or unanswered.',
      coveredKeyPoints: [],
      missedKeyPoints: q.expectedKeyPoints ?? [],
      improvements: [],
      improvedAnswer: '',
      skipped: true,
    });
  });
  readonly selectedScorecardItem = computed<AnswerRecord | null>(() => {
    const items = this.scorecardItems();
    return items[this.selectedScorecardIndex()] ?? items[0] ?? null;
  });
  readonly scoreColor      = computed(() => {
    const s = this.avgScore();
    if (s >= 7.5) return 'high';
    if (s >= 5)   return 'mid';
    return 'low';
  });
  readonly circumference = 2 * Math.PI * 36;
  readonly scoreDash     = computed(() =>
    (this.avgScore() / 10) * this.circumference
  );
  readonly timerPct = computed(() => {
    const t = this.selectedTimer();
    if (!t) return 100;
    return Math.round((this.timeLeft() / t) * 100);
  });
  readonly timerDash = computed(() => {
    const c = 2 * Math.PI * 16;
    return (this.timerPct() / 100) * c;
  });
  readonly timerCircumference = 2 * Math.PI * 16;

  constructor(override injector: Injector) {
    super(injector);
    // Clear stale code review & run output whenever the question changes.
    effect(() => { this.currentIndex(); this.codeReview.set(null); this.codeRunResult.set(null); });
  }

  ngOnInit() {
    const params = this.route.snapshot.queryParams;
    this._resumeId = params['resumeId'] ?? null;
    this._jd       = params['jd']       ?? '';
    if (this._resumeId) {
      this.selectedResumeId.set(this._resumeId);
      this.practiceSource.set('resume');
    }
    const requestedMode = params['mode'] as Mode | undefined;
    if (requestedMode && this.modes.some(m => m.id === requestedMode)) {
      this.selectMode(requestedMode);
    }
    if (params['strict'] === '1' || params['strict'] === 'true') {
      this.strictMode.set(true);
    }
    if (this.isAuthenticated()) {
      this._loadSavedResumes();
      this._loadRecentAttempts();
    }
    const sessionId = params['sessionId'];
    if (sessionId) this._resumeSession(sessionId);
  }

  private _loadRecentAttempts() {
    this.http.get<any>(`${this.appService.api.interview}/sessions`, { withCredentials: true })
      .subscribe({
        next: (res) => {
          const rows: PastMockSession[] = (res?.data ?? [])
            .filter((s: PastMockSession) => s.mode !== 'assessment')
            .slice(0, 20);
          this.recentAttempts.set(rows);
        },
        error: () => this.recentAttempts.set([]),
      });
  }

  async deleteAttempt(attempt: PastMockSession, event: Event) {
    event.stopPropagation();
    if (this._confirmingDelete || this.deletingAttemptId()) return;

    this._confirmingDelete = true;
    let confirmed = false;
    try {
      const scoreSummary = attempt.status === 'completed'
        ? ` (${Math.round((attempt.avgScore ?? 0) * 10)}%)`
        : ' (in progress)';
      confirmed = await miAlert({
        variant: 'warning',
        confirmVariant: 'danger',
        title: 'Delete mock attempt?',
        message: `Remove this ${attempt.mode} session${scoreSummary}? This action cannot be undone.`,
        confirmText: 'Delete',
        cancelText: 'Cancel',
        showCancel: true,
        sound: false,
      });
    } finally {
      this._confirmingDelete = false;
    }
    if (!confirmed) return;

    this.deletingAttemptId.set(attempt.id);
    this.http.delete<any>(`${this.appService.api.interview}/session/${attempt.id}`, { withCredentials: true }).pipe(
      finalize(() => this.deletingAttemptId.set(null)),
    ).subscribe({
      next: () => {
        this.recentAttempts.update(list => list.filter(s => s.id !== attempt.id));
        this.alertService.showAlert('Mock attempt deleted.', 'success');
      },
      error: () => {
        this.alertService.showAlert('Could not delete that attempt. Please try again.', 'error');
      },
    });
  }

  openAttempt(attempt: PastMockSession) {
    if (attempt.status === 'completed') {
      this._viewCompletedSession(attempt.id);
    } else {
      this._resumeSession(attempt.id);
    }
  }

  /** Selects a question on the Split Scorecard while keeping the compact mobile pill bar and detail visible together. */
  selectScorecardQuestion(index: number): void {
    this.selectedScorecardIndex.set(index);
    if (typeof window !== 'undefined' && window.innerWidth <= 780) {
      requestAnimationFrame(() => {
        this.hostRef.nativeElement.querySelector('.mi-sc-nav')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  private _viewCompletedSession(sessionId: string) {
    this.isLoading.set(true);
    this.error.set(null);
    this.http.get<any>(`${this.appService.api.interview}/session/${sessionId}`, { withCredentials: true })
      .subscribe({
        next: (res) => {
          const data = res?.data ?? res;
          this.isLoading.set(false);
          if (!data) return;
          this.sessionId.set(data.id);
          this.selectedMode.set((data.mode as Mode) ?? 'technical');
          this.questions.set(data.questions ?? []);
          this.answers.set(this._mapRawAnswers(data.answers ?? []));
          this.selectedScorecardIndex.set(0);
          this.phase.set('scorecard');
        },
        error: () => {
          this.isLoading.set(false);
          this.error.set('Could not load that session scorecard.');
        },
      });
  }

  private _mapRawAnswers(rawAnswers: any[]): AnswerRecord[] {
    return rawAnswers.map(a => ({
      questionIndex: a.questionIndex,
      question: a.question ?? '',
      answer: a.answer ?? '',
      score: a.skipped ? 0 : (a.score ?? 0),
      feedback: a.skipped ? 'Skipped.' : (a.feedback ?? ''),
      coveredKeyPoints: Array.isArray(a.coveredKeyPoints) ? a.coveredKeyPoints : [],
      missedKeyPoints: Array.isArray(a.missedKeyPoints) ? a.missedKeyPoints : [],
      improvements: Array.isArray(a.improvements) ? a.improvements : [],
      improvedAnswer: a.improvedAnswer ?? '',
      followUpQuestion: a.followUpQuestion ?? '',
      skipped: !!a.skipped,
    }));
  }

  /** Loads saved resumes from the shared Signal cache first to avoid duplicate GET /resume/mine calls. */
  private _loadSavedResumes() {
    const cached = this.analysisState.getCachedSavedResumes();
    if (cached) {
      this.savedResumes.set(cached);
      this.loadingResumes.set(false);
      if (cached.length > 0) {
        if (!this.selectedResumeId()) this.selectedResumeId.set(cached[0].id);
      } else if (!this._resumeId) {
        this.practiceSource.set('role');
      }
      return;
    }

    this.loadingResumes.set(true);
    this.aiChatService.listSavedResumes().subscribe({
      next: (list) => {
        const resumes = list ?? [];
        this.analysisState.setCachedSavedResumes(resumes);
        this.savedResumes.set(resumes);
        this.loadingResumes.set(false);
        if (resumes.length > 0) {
          if (!this.selectedResumeId()) {
            this.selectedResumeId.set(resumes[0].id);
          }
        } else if (!this._resumeId) {
          // No saved resumes yet → default smoothly to Role / Topic mode so user isn't blocked
          this.practiceSource.set('role');
        }
      },
      error: () => {
        this.loadingResumes.set(false);
        if (!this._resumeId) this.practiceSource.set('role');
      },
    });
  }

  pickRolePreset(role: string) {
    this.targetRole.set(role);
  }

  resumeLabel(r: SavedResumeSummary): string {
    const primary = r.name || r.fileName || 'Saved Resume';
    return r.fileName && r.name && r.name !== r.fileName ? `${r.name} (${r.fileName})` : primary;
  }

  /** Phase 16.x — resume an in-progress session where the user left off. */
  private _resumeSession(sessionId: string) {
    this.isLoading.set(true);
    this.http.get<any>(
      `${this.appService.api.interview}/session/${sessionId}`,
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        this.isLoading.set(false);
        if (!data || data.status === 'completed') return;   // nothing to resume → stay on setup

        this.sessionId.set(data.id);
        this.selectedMode.set(data.mode ?? 'technical');
        const questions: Question[] = data.questions ?? [];
        this.questions.set(questions);

        const rawAnswers: any[] = data.answers ?? [];
        this.answers.set(this._mapRawAnswers(rawAnswers));

        const served = new Set<number>(rawAnswers.map(a => a.questionIndex));
        this.servedCount.set(served.size);

        const next = questions.findIndex((_, i) => !served.has(i));
        if (next < 0) { this._finishSession(); return; }   // everything served → wrap up

        this.currentIndex.set(next);
        if (data.mode === 'coding' && questions[next]?.language) {
          this.codeLanguage.set(questions[next].language!);
        }
        this.answerText.set(this._initialAnswerFor(questions[next]));
        this.sessionComplete.set(false);
        this.nextIndex.set(null);
        this.phase.set('question');
        this._startTimer();
        this._askCurrentQuestion();
      },
      error: () => {
        this.isLoading.set(false);
        this.error.set('Could not resume that interview. Start a new one instead.');
      },
    });
  }

  /** Manual mic toggle (works in and out of voice mode; preserves existing answer in append mode). */
  toggleVoice() {
    if (this.voice.listening()) {
      this.voice.stopListening();
    } else {
      this.voice.startListening(
        spokenText => this.answerText.set(spokenText),
        undefined,
        this.answerText(),
      );
    }
  }

  /** In voice mode: speak the current question, then auto-open the mic to capture the answer. */
  private _askCurrentQuestion() {
    if (!this.voiceMode()) return;
    const questionText = this.currentQuestionText();
    if (!questionText) return;
    this.voice.speak(questionText, () => {
      if (this.voiceMode() && this.voice.asrSupported && this.phase() === 'question' && !this.isCodingQuestion()) {
        this.voice.startListening(
          spokenText => this.answerText.set(spokenText),
          undefined,
          this.answerText(),
        );
      }
    });
  }

  replayQuestion() { this._askCurrentQuestion(); }

  /** Milestone A.5 — run JS/TS code locally inside a sandboxed Web Worker (3s timeout). */
  async runCode() {
    const code = this.answerText().trim();
    const q = this.currentQuestion();
    if (!code || !q || this.isRunningCode()) return;
    this.isRunningCode.set(true);
    this.codeRunResult.set(null);
    this.error.set(null);
    try {
      const res = await this.codeRunner.run(code, this.codeLanguage(), q.testCases ?? []);
      this.codeRunResult.set(res);
    } finally {
      this.isRunningCode.set(false);
    }
  }

  /** Phase 14.2 — send the code in the editor to the AI code reviewer. */
  reviewCode() {
    const code = this.answerText().trim();
    const q = this.currentQuestion();
    const qText = this.getQuestionText(q);
    if (!code || !qText || this.isReviewing()) return;
    this.isReviewing.set(true);
    this.codeReview.set(null);
    this.error.set(null);
    const releaseLoader = this.loading.start('Reviewing your code & complexity…');
    this.aiChatService.reviewCode(qText, code, this.codeLanguage()).pipe(
      finalize(() => {
        this.isReviewing.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (r: CodeReview) => {
        this.codeReview.set(r);
      },
      error: (err: any) => {
        this.error.set(err?.error?.message ?? 'Code review failed. Please try again.');
      },
    });
  }

  selectMode(mode: Mode) {
    this.selectedMode.set(mode);
    // Smart pace defaults per mode (replaces manual Time-per-question picker)
    if (mode === 'coding') this.selectedTimer.set(900);
    else if (mode === 'system-design') this.selectedTimer.set(300);
    else this.selectedTimer.set(120);
  }

  submitFollowUpAnswer() {
    const sid = this.sessionId();
    const fb = this.lastFeedback();
    const ans = this.followUpDraft().trim();
    if (!sid || !fb?.followUpQuestion || !ans || this.isSubmittingFollowUp()) return;

    this.isSubmittingFollowUp.set(true);
    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/follow-up`,
      {
        questionIndex: fb.questionIndex,
        followUpQuestion: fb.followUpQuestion,
        answer: ans,
      },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        this.followUpResult.set(res?.data ?? res);
        this.isSubmittingFollowUp.set(false);
      },
      error: () => {
        this.error.set('Could not evaluate your follow-up answer right now.');
        this.isSubmittingFollowUp.set(false);
      },
    });
  }

  resetStarterCode() {
    const starter = this.currentQuestion()?.starterCode ?? '';
    this.answerText.set(starter);
  }

  getQuestionText(q?: Question | null): string {
    return q?.question?.trim() || q?.questionText?.trim() || '';
  }

  private _initialAnswerFor(q?: Question | null): string {
    if (!q) return '';
    const coding = q.type?.toLowerCase() === 'coding'
      || q.category?.toLowerCase() === 'coding'
      || this.selectedMode() === 'coding';
    return coding ? (q.starterCode ?? '') : '';
  }

  ngOnDestroy() { this._clearTimer(); this.voice.stopAll(); }

  // ── Setup ─────────────────────────────────────────────────────────────────

  startSession() {
    if (!this.canStartSession()) return;
    this.isLoading.set(true);
    this.error.set(null);
    const releaseLoader = this.loading.start(
      this.selectedMode() === 'coding'
        ? 'Generating coding arena challenges…'
        : 'Preparing your mock interview questions…'
    );

    const usingRole = this.practiceSource() === 'role';
    const effectiveResumeId = usingRole ? null : (this.selectedResumeId() ?? this._resumeId);
    const effectiveTargetRole = usingRole ? this.targetRole().trim() : undefined;

    this.http.post<any>(
      `${this.appService.api.interview}/session/start`,
      {
        resumeId:       effectiveResumeId,
        jobDescription: usingRole ? undefined : (this._jd || undefined),
        mode:           this.selectedMode(),
        language:       this.selectedMode() === 'coding' ? this.codeLanguage() : undefined,
        targetRole:     effectiveTargetRole,
      },
      { withCredentials: true },
    ).pipe(
      finalize(() => {
        this.isLoading.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        const list: Question[] = data.questions ?? [];
        this.sessionId.set(data.sessionId);
        this.questions.set(list);
        this.currentIndex.set(0);
        if (data.language) this.codeLanguage.set(data.language);
        else if (list[0]?.language) this.codeLanguage.set(list[0].language);
        this.answerText.set(this._initialAnswerFor(list[0]));
        this.answers.set([]);
        this._pendingEvals = [];
        this.followUpDraft.set('');
        this.followUpResult.set(null);
        this.selectedScorecardIndex.set(0);
        this.servedCount.set(0);
        this.sessionComplete.set(false);
        this.nextIndex.set(null);
        this.adaptNote.set(null);
        this.phase.set('question');
        this._startTimer();
        this._askCurrentQuestion();
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Failed to start session. Run the pipeline first.');
      },
    });
  }

  // ── Question flow ─────────────────────────────────────────────────────────

  submitAnswer() {
    this.voice.stopAll();
    const answer = this.answerText().trim();
    if (!answer || this.isSubmitting()) return;
    const sid = this.sessionId();
    if (!sid) return;

    this._clearTimer();
    this.error.set(null);
    const qIdx = this.currentIndex();
    const qText = this.currentQuestionText();

    // ── Exam Mode: zero wait between questions! Fire evaluation in background ─
    if (this.examMode()) {
      const nextLinearIdx = qIdx + 1;
      const isLast = nextLinearIdx >= this.questions().length;

      const evalPromise = new Promise<void>((resolve) => {
        this.http.post<any>(
          `${this.appService.api.interview}/session/${sid}/answer`,
          { questionIndex: qIdx, answer, strictMode: this.strictMode() },
          { withCredentials: true },
        ).subscribe({
          next: (res) => {
            const data = res.data ?? res;
            const record = this._toAnswerRecord(qIdx, qText, answer, data.evaluation);
            this.answers.update(list => [...list.filter(a => a.questionIndex !== qIdx), record]);
            resolve();
          },
          error: () => resolve(),
        });
      });
      this._pendingEvals.push(evalPromise);
      this.servedCount.update(n => n + 1);

      if (isLast) {
        this._finalizeExamSession();
      } else {
        this.currentIndex.set(nextLinearIdx);
        const nextQ = this.questions()[nextLinearIdx];
        if (nextQ?.language) this.codeLanguage.set(nextQ.language);
        this.answerText.set(this._initialAnswerFor(nextQ));
        this.timerExpired.set(false);
        this._startTimer();
        this._askCurrentQuestion();
      }
      return;
    }

    // ── Live Coach Mode: immediate feedback + covered/missed + follow-up probe ─
    this.isSubmitting.set(true);
    this.followUpDraft.set('');
    this.followUpResult.set(null);

    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/answer`,
      { questionIndex: qIdx, answer, strictMode: this.strictMode() },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        const record = this._toAnswerRecord(qIdx, qText, answer, data.evaluation);
        this.lastFeedback.set(record);
        this.answers.update(a => [...a.filter(x => x.questionIndex !== qIdx), record]);
        this.servedCount.update(n => n + 1);

        // Adaptive: server chose the next question by difficulty.
        this.sessionComplete.set(!!data.isComplete);
        this.nextIndex.set(data.nextIndex ?? null);
        this.adaptNote.set(
          data.adaptDirection && data.adaptDirection !== 'same' && data.nextDifficulty
            ? { direction: data.adaptDirection, difficulty: data.nextDifficulty }
            : null,
        );

        this.isSubmitting.set(false);
        this.phase.set('feedback');
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Evaluation failed. Please try again.');
        this.isSubmitting.set(false);
      },
    });
  }

  private _toAnswerRecord(qIdx: number, qText: string, answer: string, ev: any): AnswerRecord {
    return {
      questionIndex: qIdx,
      question: qText,
      answer,
      score: ev?.score ?? 0,
      feedback: ev?.feedback ?? '',
      coveredKeyPoints: Array.isArray(ev?.coveredKeyPoints) ? ev.coveredKeyPoints : [],
      missedKeyPoints: Array.isArray(ev?.missedKeyPoints) ? ev.missedKeyPoints : [],
      improvements: Array.isArray(ev?.improvements) ? ev.improvements : [],
      improvedAnswer: ev?.improvedAnswer ?? '',
      followUpQuestion: ev?.followUpQuestion ?? '',
    };
  }

  private async _finalizeExamSession() {
    this.isFinalizing.set(true);
    const releaseLoader = this.loading.start('Scoring your answers & preparing scorecard…');
    try {
      await Promise.all(this._pendingEvals);
    } finally {
      this._pendingEvals = [];
      this.isFinalizing.set(false);
      releaseLoader();
      this._finishSession();
    }
  }

  nextQuestion() {
    if (this.sessionComplete() || this.nextIndex() === null) {
      this._finishSession();
      return;
    }
    const idx = this.nextIndex()!;
    this.currentIndex.set(idx);
    const nextQ = this.questions()[idx];
    if (nextQ?.language) this.codeLanguage.set(nextQ.language);
    this.answerText.set(this._initialAnswerFor(nextQ));
    this.timerExpired.set(false);
    this.adaptNote.set(null);
    this.phase.set('question');
    this._startTimer();
    this._askCurrentQuestion();
  }

  skipQuestion() {
    this.voice.stopAll();
    const sid = this.sessionId();
    if (!sid || this.isSubmitting()) return;

    this._clearTimer();
    this.isSubmitting.set(true);
    this.error.set(null);

    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/skip`,
      { questionIndex: this.currentIndex(), answer: '' },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        this.servedCount.update(n => n + 1);
        this.isSubmitting.set(false);
        if (data.isComplete || data.nextIndex == null) { this._finishSession(); return; }
        this.currentIndex.set(data.nextIndex);
        const nextQ = this.questions()[data.nextIndex];
        if (nextQ?.language) this.codeLanguage.set(nextQ.language);
        this.answerText.set(this._initialAnswerFor(nextQ));
        this.timerExpired.set(false);
        this.adaptNote.set(null);
        this.phase.set('question');
        this._startTimer();
        this._askCurrentQuestion();
      },
      error: () => { this.isSubmitting.set(false); this._finishSession(); },
    });
  }

  private _finishSession() {
    this.voice.stopAll();
    const sid = this.sessionId();
    this.selectedScorecardIndex.set(0);
    if (!sid) { this.phase.set('scorecard'); return; }

    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/end`,
      {},
      { withCredentials: true },
    ).subscribe({
      next: () => {
        this.phase.set('scorecard');
        this._loadRecentAttempts();
      },
      error: ()  => this.phase.set('scorecard'),
    });
  }

  restartSetup() {
    this._clearTimer();
    this.voice.stopAll();
    this.sessionId.set(null);
    this.questions.set([]);
    this.answers.set([]);
    this.currentIndex.set(0);
    this.answerText.set('');
    this.lastFeedback.set(null);
    this.servedCount.set(0);
    this.sessionComplete.set(false);
    this.nextIndex.set(null);
    this.adaptNote.set(null);
    this.phase.set('setup');
  }

  goHome() {
    this.router.navigate(['/']);
  }

  // ── Timer ─────────────────────────────────────────────────────────────────

  private _startTimer() {
    this._clearTimer();
    const limit = this.selectedTimer();
    if (!limit) return;
    this.timeLeft.set(limit);
    this.timerExpired.set(false);
    this._timerHandle = setInterval(() => {
      this.timeLeft.update(t => {
        if (t <= 1) {
          this._clearTimer();
          this.timerExpired.set(true);
          return 0;
        }
        return t - 1;
      });
    }, 1000);
  }

  private _clearTimer() {
    if (this._timerHandle !== null) {
      clearInterval(this._timerHandle);
      this._timerHandle = null;
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  formatTime(s: number): string {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return m > 0 ? `${m}:${sec.toString().padStart(2, '0')}` : `${sec}s`;
  }

  scoreClass(score: number): string {
    if (score >= 8) return 'score--high';
    if (score >= 5) return 'score--mid';
    return 'score--low';
  }

  difficultyClass(d?: string): string {
    return `diff--${d ?? 'medium'}`;
  }
}
