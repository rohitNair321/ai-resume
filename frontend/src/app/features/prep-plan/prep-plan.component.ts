import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { finalize } from 'rxjs';
import { trigger, transition, style, animate } from '@angular/animations';
import { MiDialog, MiSelect, miAlert, type MiSelectOption } from '@mimas-ui/angular';
import { CommonApp } from 'src/app/core/services/common';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import {
  PrepPlanConcept,
  PrepPlanDay,
  PrepPlanDetail,
  PrepPlanQuizAttempt,
  PrepPlanQuizQuestion,
  PrepPlanStudyGuide,
  PrepPlanSummary,
  SavedResumeSummary,
} from 'src/app/core/services/chat-api.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

interface WeekMeta {
  num: 1 | 2 | 3 | 4;
  title: string;
  subtitle: string;
}

type LessonPage =
  | { kind: 'overview'; title: string; overview: string; agenda: string[] }
  | { kind: 'concept'; title: string; index: number; concept: PrepPlanConcept }
  | { kind: 'code'; title: string; index: number; concept: PrepPlanConcept }
  | { kind: 'pitfalls'; title: string; pitfalls: string[]; practicePrompt: string };

interface PersistedDayProgress {
  planId: string;
  week: 1 | 2 | 3 | 4;
  dayIndex: number;
  currentPageIndex: number;
  visitedPages: number[];
  elapsedSeconds: number;
  updatedAt: number;
}

interface PracticePromptSegment {
  kind: 'text' | 'code';
  content: string;
}

const DAY_PROGRESS_STORAGE_KEY = 'prepai_prep_day_progress_v2';
const LAST_ACTIVE_DAY_STORAGE_KEY = 'prepai_prep_last_active_v2';
const MAX_STORED_DAYS = 40;
const TARGET_SESSION_SECONDS = 3600; // 60 minutes

@Component({
  selector: 'app-prep-plan',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    AuthRequiredComponent,
    MiSelect,
    MiDialog,
  ],
  templateUrl: './prep-plan.component.html',
  styleUrls: ['./prep-plan.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('240ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class PrepPlanComponent extends CommonApp implements OnInit, OnDestroy {
  private readonly analysisState = inject(AnalysisStateService);
  private readonly activatedRoute = inject(ActivatedRoute);
  readonly featureFlags = inject(FeatureFlagsService);
  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly isPremiumOrAdmin = computed(() => {
    if (this.featureFlags.isAdmin()) return true;
    const plan = (this.authService.user()?.plan ?? '').toLowerCase();
    return plan === 'pro' || plan === 'premium';
  });
  readonly maxActivePlans = computed(() => (this.isPremiumOrAdmin() ? 5 : 1));
  readonly isPlanLimitReached = computed(() => this.savedPlans().length >= this.maxActivePlans());

  // Quota-capped "Ask a Doubt" mentor panel inside the Focus Study Drawer
  readonly doubtOpen = signal(false);
  readonly doubtDraft = signal('');
  readonly isAskingDoubt = signal(false);
  readonly doubtError = signal<string | null>(null);
  readonly doubtReply = signal<{ answer: string; miniExample?: string; remainingToday: number; dailyLimit: number } | null>(null);

  readonly userFirstName = computed(() => {
    const u = this.authService.user();
    const raw = (u?.displayName || u?.name || '').trim();
    return raw ? raw.split(/\s+/)[0] : '';
  });

  // View state: 'dashboard' (plan cards) | 'create' (generator) | 'review' (4-week drag-reorder draft) | 'plan' (day-to-day study)
  readonly viewMode = signal<'dashboard' | 'create' | 'review' | 'plan'>('dashboard');

  // Data state
  readonly isBootstrapping = signal(false);
  readonly isGenerating = signal(false);
  readonly isConfirming = signal(false);
  readonly error = signal<string | null>(null);
  readonly savedResumes = signal<SavedResumeSummary[]>([]);
  readonly savedPlans = signal<PrepPlanSummary[]>([]);
  readonly activePlan = signal<PrepPlanDetail | null>(null);
  readonly draftPlan = signal<PrepPlanDetail | null>(null);

  // Drag-and-drop state for Review Before Starting
  readonly draggingItem = signal<{ week: 1 | 2 | 3 | 4; index: number } | null>(null);
  readonly dragOverItem = signal<{ week: 1 | 2 | 3 | 4; index: number } | null>(null);
  readonly editingDraftInput = signal(false);

  // Generator inputs
  readonly sourceMode = signal<'resume' | 'role'>('resume');
  readonly selectedResumeId = signal<string>('');
  readonly targetRole = signal<string>('');
  readonly focusSkills = signal<string>('');
  readonly yearsExperience = signal<number>(3);

  // Active workspace selection
  readonly activeWeek = signal<1 | 2 | 3 | 4>(1);
  readonly selectedDayIndex = signal<number>(0);
  readonly isLoadingSheet = signal(false);
  readonly isRegeneratingSheet = signal(false);
  readonly sheetError = signal<string | null>(null);
  readonly dismissedComeback = signal(false);

  // Guided Paginated Lesson + Circular 60-Min Countdown Timer + Paginated 10-Q Timed Quiz Modal
  readonly sessionStarted = signal(false);
  readonly reviewOnlyMode = signal(false);
  readonly elapsedSeconds = signal(0);
  readonly timerPaused = signal(false);
  readonly currentPageIndex = signal(0);
  readonly visitedPages = signal<number[]>([0]);
  readonly copiedPageIndex = signal<number | null>(null);
  readonly showQuizModal = signal(false);
  readonly isLoadingQuiz = signal(false);
  readonly isSubmittingQuiz = signal(false);
  readonly quizError = signal<string | null>(null);
  readonly quizPhase = signal<'taking' | 'celebrating' | 'reviewing'>('taking');
  readonly quizQuestionIndex = signal(0);
  readonly activeAttemptTab = signal<'new' | number>('new');
  readonly quizSelections = signal<Record<number, number>>({});
  readonly quizSubmitted = signal(false);
  readonly quizSecondsRemaining = signal(480);
  readonly quizTimedOut = signal(false);
  private _timerHandle: ReturnType<typeof setInterval> | null = null;
  private _quizTimerHandle: ReturnType<typeof setInterval> | null = null;
  private readonly _savedProgressRevision = signal(0);
  private readonly _onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      if (this.sessionStarted() && !this.reviewOnlyMode()) {
        this.timerPaused.set(true);
        this._persistDayProgress(true);
      }
    }
  };

  /** Saved mid-session progress for the currently selected day (if unfinished). */
  readonly selectedDaySavedProgress = computed<PersistedDayProgress | null>(() => {
    this._savedProgressRevision(); // reactive dependency on localStorage writes
    const plan = this.activePlan();
    if (!plan) return null;
    const week = this.activeWeek();
    const dayIdx = this.selectedDayIndex();
    if (this.isDayCompleted(week, dayIdx)) return null;
    return this._readDayProgress(plan.id, week, dayIdx);
  });

  /** Memoized practice-prompt segments (text vs code blocks) so regex parsing never re-runs on 1s timer ticks. */
  readonly practicePromptSegments = computed<PracticePromptSegment[]>(() => {
    const page = this.currentPage();
    if (!page || page.kind !== 'pitfalls') return [];
    return this.parsePracticePrompt(page.practicePrompt);
  });

  /** Formatted remaining countdown label (MM:SS) for a paused day resume CTA. */
  readonly savedDayRemainingLabel = computed(() => {
    const saved = this.selectedDaySavedProgress();
    if (!saved) return '60:00 left';
    const remaining = Math.max(0, TARGET_SESSION_SECONDS - (saved.elapsedSeconds || 0));
    const minutes = Math.floor(remaining / 60);
    const seconds = remaining % 60;
    return remaining > 0
      ? `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')} left`
      : '60m target reached';
  });

  readonly weeksMeta: WeekMeta[] = [
    { num: 1, title: 'Week 1', subtitle: 'Foundations & Internals' },
    { num: 2, title: 'Week 2', subtitle: 'Patterns & State' },
    { num: 3, title: 'Week 3', subtitle: 'Advanced & Performance' },
    { num: 4, title: 'Week 4', subtitle: 'System Design & Mock' },
  ];

  readonly experiencePresets = [
    { label: '0–1 yr (Fresher)', years: 1 },
    { label: '2–4 yrs (Mid)', years: 3 },
    { label: '5–8 yrs (Senior)', years: 6 },
    { label: '9+ yrs (Lead)', years: 10 },
  ];

  readonly rolePresets = [
    { label: 'Angular + .NET Full-Stack', skills: 'Angular, TypeScript, C#, .NET 8, SQL, RxJS' },
    { label: 'Frontend Angular Engineer', skills: 'Angular, TypeScript, Signals, RxJS, NgRx, Performance' },
    { label: 'Backend .NET Engineer', skills: 'C#, ASP.NET Core, EF Core, PostgreSQL, Caching, System Design' },
    { label: 'React + Node.js Full-Stack', skills: 'React, TypeScript, Node.js, REST APIs, PostgreSQL, Redis' },
    { label: 'Java Spring Boot Backend', skills: 'Java, Spring Boot, Microservices, Kafka, SQL, Docker' },
  ];

  /** Stack-aware suggestive topics under "Extra topics to emphasize" */
  readonly suggestedFocusTopics = computed<string[]>(() => {
    const base = [
      'System Design',
      'SQL Indexing',
      'Auth & Security',
      'Caching & Redis',
      'Performance Tuning',
      'Unit Testing',
    ];
    const selectedResume = this.savedResumes().find(r => r.id === this.selectedResumeId());
    const stackText = `${selectedResume?.skills?.join(' ') ?? ''} ${this.targetRole()}`.toLowerCase();
    const extra: string[] = [];

    if (stackText.includes('angular') || stackText.includes('rxjs') || stackText.includes('typescript')) {
      extra.push('Lifecycle & DI', 'Change Detection', 'RxJS & Signals', 'NgRx State');
    }
    if (stackText.includes('react') || stackText.includes('next')) {
      extra.push('Hooks & Reconciliation', 'State Management', 'SSR & Hydration');
    }
    if (stackText.includes('.net') || stackText.includes('c#') || stackText.includes('asp')) {
      extra.push('EF Core Optimization', 'Async & Concurrency', 'Middleware & DI');
    }
    if (stackText.includes('java') || stackText.includes('spring')) {
      extra.push('JVM & GC Tuning', 'Spring Security', 'Microservices & Kafka');
    }

    const merged: string[] = [];
    for (const t of [...extra, ...base]) {
      if (!merged.includes(t)) merged.push(t);
    }
    return merged.slice(0, 10);
  });

  readonly resumeOptions = computed<MiSelectOption[]>(() =>
    this.savedResumes().map(resume => ({
      value: resume.id,
      label: resume.fileName || resume.name || 'Saved Resume',
      description: resume.skills?.length ? resume.skills.slice(0, 5).join(', ') : (resume.seniorityLevel || 'Parsed resume'),
      badge: resume.skillCount ? `${resume.skillCount} skills` : undefined,
    }))
  );

  readonly canGenerate = computed(() => {
    if (this.isGenerating()) return false;
    if (this.sourceMode() === 'resume') return !!this.selectedResumeId();
    return this.targetRole().trim().length >= 3;
  });

  readonly currentWeekDays = computed<PrepPlanDay[]>(() => {
    const plan = this.activePlan();
    if (!plan) return [];
    const w = this.activeWeek();
    const list = w === 1 ? plan.week1 : w === 2 ? plan.week2 : w === 3 ? plan.week3 : plan.week4;
    return Array.isArray(list) ? list : [];
  });

  readonly selectedDay = computed<PrepPlanDay | null>(() => {
    const days = this.currentWeekDays();
    const idx = this.selectedDayIndex();
    return days[idx] ?? days[0] ?? null;
  });

  readonly activeStudyGuide = computed<PrepPlanStudyGuide | null>(() =>
    this.selectedDay()?.studyGuide ?? null
  );

  readonly lessonPages = computed<LessonPage[]>(() => {
    const guide = this.activeStudyGuide();
    const day = this.selectedDay();
    if (!guide || !day) return [];

    const pages: LessonPage[] = [
      {
        kind: 'overview',
        title: 'Overview & Agenda',
        overview: guide.overview,
        agenda: day.subtopics ?? [],
      },
    ];

    (guide.keyConcepts ?? []).forEach((concept, idx) => {
      pages.push({
        kind: 'concept',
        title: concept.title || `Concept ${idx + 1}`,
        index: idx + 1,
        concept,
      });
      if (concept.codeSnippet && concept.codeSnippet.trim().length > 0) {
        pages.push({
          kind: 'code',
          title: `${concept.title || `Concept ${idx + 1}`} — Hands-On Code`,
          index: idx + 1,
          concept,
        });
      }
    });

    pages.push({
      kind: 'pitfalls',
      title: 'Pitfalls & Drill',
      pitfalls: guide.commonPitfalls ?? [],
      practicePrompt: guide.practicePrompt,
    });

    return pages;
  });

  readonly currentPage = computed<LessonPage | null>(() => {
    const pages = this.lessonPages();
    return pages[this.currentPageIndex()] ?? pages[0] ?? null;
  });

  readonly allPagesVisited = computed(() => {
    const total = this.lessonPages().length;
    if (total === 0) return false;
    return new Set(this.visitedPages()).size >= total;
  });

  readonly dayQuizQuestions = computed<PrepPlanQuizQuestion[]>(() => {
    const guide = this.activeStudyGuide();
    if (guide?.quiz && guide.quiz.length > 0) return guide.quiz;
    return [];
  });

  readonly currentQuizQuestion = computed<PrepPlanQuizQuestion | null>(() => {
    const qs = this.dayQuizQuestions();
    return qs[this.quizQuestionIndex()] ?? qs[0] ?? null;
  });

  readonly quizAttempts = computed<PrepPlanQuizAttempt[]>(() =>
    this.activeStudyGuide()?.quizAttempts ?? []
  );

  readonly activeSavedAttempt = computed<PrepPlanQuizAttempt | null>(() => {
    const tab = this.activeAttemptTab();
    if (tab === 'new') return null;
    return this.quizAttempts()[tab] ?? null;
  });

  readonly answeredQuizCount = computed(() => {
    const qs = this.dayQuizQuestions();
    const sel = this.quizSelections();
    return qs.filter((_, i) => sel[i] !== undefined).length;
  });

  readonly allQuizAnswered = computed(() => {
    const qs = this.dayQuizQuestions();
    if (qs.length === 0) return false;
    return this.answeredQuizCount() >= qs.length;
  });

  readonly quizScore = computed(() => {
    const saved = this.activeSavedAttempt();
    if (saved) {
      return { correct: saved.score, total: saved.total };
    }
    const qs = this.dayQuizQuestions();
    const sel = this.quizSelections();
    let correct = 0;
    qs.forEach((q, i) => {
      if (sel[i] === q.correctIndex) correct++;
    });
    return { correct, total: qs.length };
  });

  readonly quizScorePct = computed(() => {
    const { correct, total } = this.quizScore();
    return total > 0 ? Math.round((correct / total) * 100) : 0;
  });

  /**
   * Zero-token Strong vs. Brush-Up concept summary computed deterministically from each
   * quiz question's `conceptTag` and the user's selections (with direct jump links to concept pages).
   */
  readonly quizConceptBreakdown = computed(() => {
    const questions = this.dayQuizQuestions();
    if (questions.length === 0) return { strong: [] as string[], brushUp: [] as Array<{ label: string; pageIndex: number | null }> };

    const stats = new Map<string, { right: number; wrong: number }>();
    questions.forEach((question, qIdx) => {
      const tag = (question.conceptTag || '').trim();
      if (!tag) return;
      const picked = this.selectedOptionForReview(qIdx);
      const entry = stats.get(tag) ?? { right: 0, wrong: 0 };
      if (picked === question.correctIndex) entry.right++;
      else entry.wrong++;
      stats.set(tag, entry);
    });

    const pages = this.lessonPages();
    const strong: string[] = [];
    const brushUp: Array<{ label: string; pageIndex: number | null }> = [];

    for (const [label, counts] of stats.entries()) {
      if (counts.wrong === 0 && counts.right > 0) {
        strong.push(label);
      } else if (counts.wrong > 0) {
        const lower = label.toLowerCase();
        const matchIdx = pages.findIndex(page =>
          page.kind === 'concept' &&
          (page.concept.title.toLowerCase() === lower
            || page.concept.title.toLowerCase().includes(lower)
            || lower.includes(page.concept.title.toLowerCase()))
        );
        brushUp.push({ label, pageIndex: matchIdx >= 0 ? matchIdx : null });
      }
    }

    return { strong, brushUp };
  });

  /** Next unfinished day in the active 4-week plan (powers "Continue to Day N+1 →"). */
  readonly nextPendingDay = computed<{ week: 1 | 2 | 3 | 4; dayIndex: number; label: string } | null>(() => {
    const plan = this.activePlan();
    if (!plan) return null;
    const done = this.completedSet();
    const curWeek = this.activeWeek();
    const curDay = this.selectedDayIndex();

    for (const week of [1, 2, 3, 4] as const) {
      for (let dayIdx = 0; dayIdx < 5; dayIdx++) {
        if (week === curWeek && dayIdx === curDay) continue;
        if (!done.has(`${week}-${dayIdx}`)) {
          // Only advance into a week that is unlocked
          if (week > 1 && this.weekCompletedCount((week - 1) as 1 | 2 | 3 | 4) < 5) return null;
          return { week, dayIndex: dayIdx, label: `Week ${week}, Day ${dayIdx + 1}` };
        }
      }
    }
    return null;
  });

  /** Honest, encouraging 3-tier quiz feedback: Mastered (>=80%), Completed/Brush-Up (50-79%), Retry (<50%). */
  readonly quizFeedbackBanner = computed(() => {
    const { correct, total } = this.quizScore();
    const dayNum = this.selectedDay()?.day ?? 1;
    const pct = this.quizScorePct();
    if (pct >= 80) {
      return {
        tier: 'high' as const,
        icon: 'emoji_events',
        headline: `Outstanding work! ${correct}/${total} (${pct}%) — Day ${dayNum} Mastered!`,
        sub: 'You have a sharp, interview-ready command of this topic. Carry this momentum straight into your next session.',
      };
    }
    if (pct >= 50) {
      return {
        tier: 'mid' as const,
        icon: 'verified',
        headline: `Day ${dayNum} Completed — Brush Up Suggested (${correct}/${total})`,
        sub: 'You cleared the core ideas (50%+), so Day ' + dayNum + ' is marked complete. Review the highlighted brush-up topics below to lock in full mastery.',
      };
    }
    return {
      tier: 'warm' as const,
      icon: 'auto_awesome',
      headline: `Good Practice Run (${correct}/${total}) — Score 50%+ to Complete Day ${dayNum}`,
      sub: 'No pressure — every missed question just exposed an interview blind spot early. Brush up on the weak concepts below and retake anytime.',
    };
  });

  readonly quizDurationSeconds = computed(() => {
    const raw = this.activeStudyGuide()?.quizDurationSeconds;
    if (typeof raw === 'number' && raw >= 120) return raw;
    return Math.max(360, Math.max(10, this.dayQuizQuestions().length) * 48);
  });

  readonly formattedQuizDuration = computed(() => `${Math.round(this.quizDurationSeconds() / 60)} min`);

  readonly formattedQuizCountdown = computed(() => {
    const sec = Math.max(0, this.quizSecondsRemaining());
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  });

  // Circular 60-minute countdown ring (counts down 60:00 -> 00:00, then +MM:SS overtime)
  readonly timerRingCircumference = 2 * Math.PI * 22;

  readonly timerRemainingSeconds = computed(() =>
    Math.max(0, TARGET_SESSION_SECONDS - this.elapsedSeconds())
  );

  readonly overTargetMinutes = computed(() => this.elapsedSeconds() >= TARGET_SESSION_SECONDS);

  readonly formattedCircularTimer = computed(() => {
    const elapsed = this.elapsedSeconds();
    if (elapsed < TARGET_SESSION_SECONDS) {
      const rem = TARGET_SESSION_SECONDS - elapsed;
      const m = Math.floor(rem / 60);
      const s = rem % 60;
      return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
    }
    const over = elapsed - TARGET_SESSION_SECONDS;
    const m = Math.floor(over / 60);
    const s = over % 60;
    return `+${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  });

  readonly timerRingDashOffset = computed(() => {
    const ratioRemaining = this.timerRemainingSeconds() / TARGET_SESSION_SECONDS;
    return this.timerRingCircumference * (1 - ratioRemaining);
  });

  readonly isActiveWeekLocked = computed(() => this.isWeekLocked(this.activeWeek()));

  readonly completedSet = computed<Set<string>>(() => {
    const set = new Set<string>();
    for (const p of this.activePlan()?.progress ?? []) {
      set.add(`${p.week}-${p.taskIndex}`);
    }
    return set;
  });

  readonly overallProgressPct = computed(() => {
    const plan = this.activePlan();
    if (!plan || !plan.totalCount) return 0;
    return Math.min(100, Math.round((this.completedSet().size / plan.totalCount) * 100));
  });

  /**
   * Guilt-free "Welcome Back" detector: if the user took a 3+ day break after completing
   * at least 1 session (and hasn't finished all 20 yet), offer a 2-minute recap of their
   * last completed day OR jump straight to the next pending day.
   */
  readonly comebackContext = computed(() => {
    if (this.dismissedComeback()) return null;
    const plan = this.activePlan();
    if (!plan || !plan.progress?.length || plan.completedCount >= plan.totalCount) return null;

    const dated = plan.progress
      .filter(p => !!p.completedAt)
      .map(p => ({ ...p, ts: Date.parse(p.completedAt!) }))
      .filter(p => !Number.isNaN(p.ts))
      .sort((a, b) => b.ts - a.ts);

    if (dated.length === 0) return null;
    const latest = dated[0];
    const daysSince = Math.floor((Date.now() - latest.ts) / (1000 * 60 * 60 * 24));
    if (daysSince < 3) return null;

    const lastWeekArr = latest.week === 1 ? plan.week1 : latest.week === 2 ? plan.week2 : latest.week === 3 ? plan.week3 : plan.week4;
    const lastDayObj = lastWeekArr?.[latest.taskIndex];

    // Find next incomplete day in order
    let nextWeek: 1 | 2 | 3 | 4 = 1;
    let nextIdx = 0;
    const done = this.completedSet();
    outer: for (const w of [1, 2, 3, 4] as const) {
      for (let i = 0; i < 5; i++) {
        if (!done.has(`${w}-${i}`)) {
          nextWeek = w;
          nextIdx = i;
          break outer;
        }
      }
    }

    return {
      daysSince,
      lastWeek: latest.week as 1 | 2 | 3 | 4,
      lastIdx: latest.taskIndex,
      lastTopic: lastDayObj?.topic || `Week ${latest.week} Day ${latest.taskIndex + 1}`,
      nextWeek,
      nextIdx,
    };
  });

  constructor(override injector: Injector) {
    super(injector);
  }

  ngOnInit(): void {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }
    if (!this.isAuthenticated()) return;
    this._bootstrap();
  }

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibilityChange);
    }
    this._persistDayProgress(this.sessionStarted() && !this.reviewOnlyMode());
    this._stopTimer();
    this._stopQuizTimer();
  }

  private _bootstrap(): void {
    this.isBootstrapping.set(true);
    this.error.set(null);

    const queryParams = this.activatedRoute.snapshot.queryParamMap;
    const isFromAssessment = queryParams.get('fromAssessment') === '1';
    const requestedResumeId = isFromAssessment ? queryParams.get('resumeId') : null;
    const requestedRoleOnly = isFromAssessment && !requestedResumeId && !!queryParams.get('targetRole');

    const applySavedResumes = (safeList: SavedResumeSummary[]) => {
      this.savedResumes.set(safeList);
      if (requestedRoleOnly) {
        this.sourceMode.set('role');
        return;
      }
      if (requestedResumeId && safeList.some(item => item.id === requestedResumeId)) {
        this.selectedResumeId.set(requestedResumeId);
        this.sourceMode.set('resume');
        return;
      }
      if (safeList.length) {
        if (!this.selectedResumeId()) this.selectedResumeId.set(safeList[0].id);
        if (!isFromAssessment) this.sourceMode.set('resume');
      } else {
        this.sourceMode.set('role');
      }
    };

    const cachedResumes = this.analysisState.getCachedSavedResumes();
    if (cachedResumes) {
      applySavedResumes(cachedResumes);
    } else {
      this.aiChatService.listSavedResumes().subscribe({
        next: (resumes) => {
          const safeList = resumes ?? [];
          this.analysisState.setCachedSavedResumes(safeList);
          applySavedResumes(safeList);
        },
        error: () => {
          if (!requestedResumeId) this.sourceMode.set('role');
        },
      });
    }

    this.aiChatService.getUserPrepPlans().subscribe({
      next: ({ plans, activePlan }) => {
        this.savedPlans.set(plans ?? []);
        this.activePlan.set(activePlan ?? null);

        const queryParams = this.activatedRoute.snapshot.queryParamMap;

        // Deep-link from Assessment Scorecard ("Build 4-Week Prep Plan for Gaps")
        if (queryParams.get('fromAssessment') === '1') {
          const qpResumeId = queryParams.get('resumeId');
          const qpFocus = queryParams.get('focusSkills');
          const qpRole = queryParams.get('targetRole');
          if (qpFocus) this.focusSkills.set(qpFocus);
          if (qpRole) this.targetRole.set(qpRole);
          if (qpResumeId) {
            this.selectedResumeId.set(qpResumeId);
            this.sourceMode.set('resume');
          } else if (qpRole) {
            this.sourceMode.set('role');
          }

          this.isBootstrapping.set(false);
          if ((plans?.length ?? 0) >= this.maxActivePlans()) {
            this.viewMode.set('dashboard');
            void this._showPlanLimitAlert(qpFocus || undefined);
          } else {
            this.viewMode.set('create');
          }
          return;
        }

        // Deep-link from /home "Continue Session" banner (?planId=...&week=...&day=...)
        const qpPlanId = queryParams.get('planId');
        const qpWeek = Number(queryParams.get('week') ?? 0);
        const qpDay = Number(queryParams.get('day') ?? -1);
        if (qpPlanId && plans?.some(plan => plan.id === qpPlanId)) {
          const openTarget = (fullPlan: PrepPlanDetail) => {
            this.activePlan.set(fullPlan);
            if (qpWeek >= 1 && qpWeek <= 4) this.activeWeek.set(qpWeek as 1 | 2 | 3 | 4);
            if (qpDay >= 0 && qpDay < 5) this.selectedDayIndex.set(qpDay);
            this._resetLessonView();
            this.viewMode.set('plan');
            this.isBootstrapping.set(false);
          };
          if (activePlan && activePlan.id === qpPlanId) {
            openTarget(activePlan);
            return;
          }
          this.aiChatService.getPrepPlanById(qpPlanId).subscribe({
            next: fullPlan => openTarget(fullPlan),
            error: () => {
              this.viewMode.set(plans.length > 0 ? 'dashboard' : 'create');
              this.isBootstrapping.set(false);
            },
          });
          return;
        }

        // If user navigated away mid-session (e.g. clicked Core Analysis or closed tab) and returned, restore cleanly
        const lastActive = this._readLastActiveDayProgress();
        if (lastActive && plans?.some(plan => plan.id === lastActive.planId)) {
          if (activePlan && activePlan.id === lastActive.planId) {
            this._restoreIntoPlan(activePlan, lastActive);
            this.isBootstrapping.set(false);
            return;
          }
          this.aiChatService.getPrepPlanById(lastActive.planId).subscribe({
            next: (fullPlan) => {
              this._restoreIntoPlan(fullPlan, lastActive);
              this.isBootstrapping.set(false);
            },
            error: () => {
              this.viewMode.set(plans.length > 0 ? 'dashboard' : 'create');
              this.isBootstrapping.set(false);
            },
          });
          return;
        }

        // Default landing: Plan Cards Dashboard if user has plans, else Create New Plan builder
        this.viewMode.set(plans && plans.length > 0 ? 'dashboard' : 'create');
        this.isBootstrapping.set(false);
      },
      error: (err) => {
        this.isBootstrapping.set(false);
        this.viewMode.set('create');
        this.error.set(err?.error?.message || 'Could not load your prep plans.');
      },
    });
  }

  /**
   * Restores an unfinished mid-session day back onto its Plan + Week + Day card
   * without force-popping the centered Study Reader dialog on route entry.
   * The Day card surfaces a 1-click "Resume Session (Page N · MM:SS left)" button.
   */
  private _restoreIntoPlan(plan: PrepPlanDetail, saved: PersistedDayProgress): void {
    this.activePlan.set(plan);
    this.activeWeek.set(saved.week);
    this.selectedDayIndex.set(saved.dayIndex);
    this._resetLessonView();
    this.viewMode.set('plan');
  }

  // ── Dashboard & Navigation ──────────────────────────────────────────────────

  openDashboard(): void {
    this._persistDayProgress(false);
    this._clearLastActivePointer();
    this._stopTimer();
    this._stopQuizTimer();
    this.draftPlan.set(null);
    this.viewMode.set('dashboard');
  }

  openNewPlanForm(): void {
    if (this.isPlanLimitReached()) {
      void this._showPlanLimitAlert();
      return;
    }
    this._stopTimer();
    this._stopQuizTimer();
    this.draftPlan.set(null);
    this.error.set(null);
    this.viewMode.set('create');
  }

  private async _showPlanLimitAlert(assessmentFocus?: string): Promise<void> {
    const focusNote = assessmentFocus
      ? ` Detected focus areas (${assessmentFocus}) are ready whenever you replace your active plan.`
      : '';
    await miAlert({
      variant: 'warning',
      confirmVariant: 'warning',
      title: this.isPremiumOrAdmin() ? 'Maximum 5 active plans reached' : '1 active Prep Plan limit reached',
      message: this.isPremiumOrAdmin()
        ? `You can keep up to 5 active 4-week prep plans at once. Delete an older plan card on your dashboard to create a new one.${focusNote}`
        : `Free accounts can keep 1 active 4-week prep plan at a time. Delete your current plan card first if you want to generate a fresh schedule.${focusNote}`,
      confirmText: 'Got it',
      showCancel: false,
      sound: false,
    });
  }

  openPlanCard(planId: string): void {
    this.draftPlan.set(null);
    this.dismissedComeback.set(false);
    if (this.activePlan()?.id === planId) {
      this.activeWeek.set(1);
      this.selectedDayIndex.set(0);
      this._resetLessonView();
      this.viewMode.set('plan');
      return;
    }
    this.isBootstrapping.set(true);
    this._stopTimer();
    this.aiChatService.getPrepPlanById(planId).subscribe({
      next: (plan) => {
        this.activePlan.set(plan);
        this.activeWeek.set(1);
        this.selectedDayIndex.set(0);
        this._resetLessonView();
        this.viewMode.set('plan');
        this.isBootstrapping.set(false);
      },
      error: () => {
        this.isBootstrapping.set(false);
        this.alertService.showAlert('Could not load that prep plan.', 'error');
      },
    });
  }

  planProgressPct(p: PrepPlanSummary): number {
    if (!p.totalCount) return 0;
    return Math.min(100, Math.round((p.completedCount / p.totalCount) * 100));
  }

  // ── Generator Helpers ───────────────────────────────────────────────────────

  applyRolePreset(preset: { label: string; skills: string }): void {
    this.targetRole.set(preset.label);
    this.focusSkills.set(preset.skills);
  }

  isFocusTopicSelected(topic: string): boolean {
    const items = this.focusSkills().split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    return items.includes(topic.toLowerCase());
  }

  toggleFocusTopic(topic: string): void {
    const items = this.focusSkills().split(',').map(s => s.trim()).filter(Boolean);
    const idx = items.findIndex(s => s.toLowerCase() === topic.toLowerCase());
    if (idx >= 0) items.splice(idx, 1);
    else items.push(topic);
    this.focusSkills.set(items.join(', '));
  }

  // ── Step 1 → Step 2: Generate Draft + Drag-and-Drop Reorder ────────────────

  generateDraft(): void {
    if (!this.canGenerate()) return;
    this.isGenerating.set(true);
    this.error.set(null);
    const releaseLoader = this.loading.start('Designing your personalized 4-week study plan…');

    const payload = this.sourceMode() === 'resume'
      ? {
          resumeId: this.selectedResumeId(),
          targetRole: this.targetRole().trim() || undefined,
          yearsExperience: this.yearsExperience(),
          focusSkills: this.focusSkills().trim() || undefined,
          previewOnly: true,
        }
      : {
          targetRole: this.targetRole().trim(),
          yearsExperience: this.yearsExperience(),
          focusSkills: this.focusSkills().trim() || undefined,
          previewOnly: true,
        };

    this.aiChatService.generatePrepPlan(payload).pipe(
      finalize(() => {
        this.isGenerating.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (draft) => {
        this.draftPlan.set(draft);
        this.viewMode.set('review');
      },
      error: (err) => {
        this.error.set(err?.error?.message || 'Could not generate your prep plan draft. Please try again.');
      },
    });
  }

  draftDaysForWeek(weekNum: 1 | 2 | 3 | 4): PrepPlanDay[] {
    const d = this.draftPlan();
    if (!d) return [];
    return weekNum === 1 ? d.week1 : weekNum === 2 ? d.week2 : weekNum === 3 ? d.week3 : d.week4;
  }

  updateDraftTopic(weekNum: 1 | 2 | 3 | 4, idx: number, topic: string): void {
    const d = this.draftPlan();
    if (!d) return;
    const key = `week${weekNum}` as 'week1' | 'week2' | 'week3' | 'week4';
    const next = d[key].map((day, i) => i === idx ? { ...day, topic } : day);
    this.draftPlan.set({ ...d, [key]: next });
  }

  onDraftDragStart(week: 1 | 2 | 3 | 4, index: number, event: DragEvent): void {
    this.draggingItem.set({ week, index });
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', `${week}:${index}`);
    }
  }

  onDraftDragOver(week: 1 | 2 | 3 | 4, index: number, event: DragEvent): void {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    const cur = this.dragOverItem();
    if (!cur || cur.week !== week || cur.index !== index) {
      this.dragOverItem.set({ week, index });
    }
  }

  onDraftDrop(targetWeek: 1 | 2 | 3 | 4, targetIndex: number, event: DragEvent): void {
    event.preventDefault();
    const src = this.draggingItem();
    this.draggingItem.set(null);
    this.dragOverItem.set(null);
    if (!src) return;
    if (src.week === targetWeek && src.index === targetIndex) return;

    const d = this.draftPlan();
    if (!d) return;

    if (src.week === targetWeek) {
      const key = `week${targetWeek}` as 'week1' | 'week2' | 'week3' | 'week4';
      const copy = [...d[key]];
      const [moved] = copy.splice(src.index, 1);
      copy.splice(targetIndex, 0, moved);
      const reindexed = copy.map((item, i) => ({ ...item, day: i + 1 }));
      this.draftPlan.set({ ...d, [key]: reindexed });
    } else {
      // Cross-week swap so both weeks keep 5 focused daily sessions!
      const srcKey = `week${src.week}` as 'week1' | 'week2' | 'week3' | 'week4';
      const dstKey = `week${targetWeek}` as 'week1' | 'week2' | 'week3' | 'week4';
      const srcCopy = [...d[srcKey]];
      const dstCopy = [...d[dstKey]];
      const temp = srcCopy[src.index];
      srcCopy[src.index] = dstCopy[targetIndex];
      dstCopy[targetIndex] = temp;
      this.draftPlan.set({
        ...d,
        [srcKey]: srcCopy.map((item, i) => ({ ...item, day: i + 1 })),
        [dstKey]: dstCopy.map((item, i) => ({ ...item, day: i + 1 })),
      });
    }
  }

  onDraftDragEnd(): void {
    this.draggingItem.set(null);
    this.dragOverItem.set(null);
  }

  confirmDraftPlan(): void {
    const d = this.draftPlan();
    if (!d || this.isConfirming()) return;
    this.isConfirming.set(true);
    this.error.set(null);

    this.aiChatService.confirmPrepPlan({
      resumeId: d.resumeId,
      targetRole: d.targetRole,
      domain: d.domain,
      matchedSkills: d.matchedSkills,
      week1: d.week1,
      week2: d.week2,
      week3: d.week3,
      week4: d.week4,
    }).subscribe({
      next: (plan) => {
        this.draftPlan.set(null);
        this.activePlan.set(plan);
        this.savedPlans.update(list => [
          {
            id: plan.id,
            resumeId: plan.resumeId,
            domain: plan.domain,
            targetRole: plan.targetRole,
            completedCount: plan.completedCount,
            totalCount: plan.totalCount,
            createdAt: plan.createdAt,
          },
          ...list.filter(p => p.id !== plan.id),
        ]);
        this.activeWeek.set(1);
        this.selectedDayIndex.set(0);
        this._resetLessonView();
        this.viewMode.set('plan');
        this.isConfirming.set(false);
        this.alertService.showAlert('4-Week Prep Plan confirmed and saved!', 'success');
      },
      error: (err) => {
        this.isConfirming.set(false);
        this.error.set(err?.error?.message || 'Could not save your confirmed plan. Please try again.');
      },
    });
  }

  discardDraft(): void {
    this.draftPlan.set(null);
    this.error.set(null);
    this.viewMode.set('create');
  }

  // ── Comeback Actions ────────────────────────────────────────────────────────

  quickRecapLastDay(): void {
    const ctx = this.comebackContext();
    if (!ctx) return;
    this.dismissedComeback.set(true);
    this.activeWeek.set(ctx.lastWeek);
    this.selectedDayIndex.set(ctx.lastIdx);
    this._resetLessonView();
    this.startDaySession(true);
  }

  continueToNextDay(): void {
    const ctx = this.comebackContext();
    if (!ctx) return;
    this.dismissedComeback.set(true);
    this.activeWeek.set(ctx.nextWeek);
    this.selectedDayIndex.set(ctx.nextIdx);
    this._resetLessonView();
  }

  // ── Active Study Workspace ──────────────────────────────────────────────────

  selectWeek(week: 1 | 2 | 3 | 4): void {
    this._persistDayProgress(false);
    this._clearLastActivePointer();
    this.activeWeek.set(week);
    this.selectedDayIndex.set(0);
    this._resetLessonView();
  }

  selectDay(index: number): void {
    // Save & pause current day progress before switching so accidental clicks never wipe progress,
    // and clear last-active hijack pointer since the user intentionally chose another day.
    this._persistDayProgress(false);
    this._clearLastActivePointer();
    this.selectedDayIndex.set(index);
    this._resetLessonView();
  }

  isWeekLocked(week: 1 | 2 | 3 | 4): boolean {
    if (week <= 1) return false;
    return this.weekCompletedCount((week - 1) as 1 | 2 | 3 | 4) < 5;
  }

  previousWeekFor(week: 1 | 2 | 3 | 4): 1 | 2 | 3 | 4 {
    return Math.max(1, week - 1) as 1 | 2 | 3 | 4;
  }

  /**
   * Starts or resumes a day's 60-minute study session.
   * When `freshTimer` is false and saved per-day progress exists in localStorage, restores the exact
   * page, green visited dots, and remaining countdown instead of resetting to Page 1.
   */
  startDaySession(reviewMode = false, freshTimer = false): void {
    const plan = this.activePlan();
    const week = this.activeWeek();
    const idx = this.selectedDayIndex();
    if (!plan || this.isLoadingSheet() || this.isWeekLocked(week)) return;

    // Never re-call AI if this day's lesson is already cached!
    const existing = this.activeStudyGuide();
    if (existing && (existing.keyConcepts?.length || existing.overview)) {
      this._enterLessonReader(reviewMode, freshTimer);
      return;
    }

    this.isLoadingSheet.set(true);
    this.sheetError.set(null);
    const releaseLoader = this.loading.start('Preparing your 60-minute study session & code walkthrough…');

    this.aiChatService.getPrepPlanStudySheet(plan.id, week, idx).pipe(
      finalize(() => {
        this.isLoadingSheet.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: ({ studyGuide }) => {
        this._attachStudyGuideLocally(week, idx, studyGuide);
        this._enterLessonReader(reviewMode, freshTimer);
      },
      error: (err) => {
        this.sheetError.set(err?.error?.message || 'Could not prepare this study session. Please try again.');
      },
    });
  }

  /**
   * Safely splits a hands-on exercise prompt into plain-text and formatted code segments
   * (zero `innerHTML`, XSS-safe) so inline or fenced code snippets render in styled code blocks.
   */
  parsePracticePrompt(prompt: string): PracticePromptSegment[] {
    const text = (prompt || '').trim();
    if (!text) return [];

    const segments: PracticePromptSegment[] = [];
    // Match fenced code blocks (```lang\n...\n```) OR longer inline backtick snippets (>= 18 chars)
    const tokenPattern = /```(?:\w+)?\s*\n?([\s\S]*?)```|`([^`]{18,})`/g;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = tokenPattern.exec(text)) !== null) {
      if (match.index > cursor) {
        const prose = text.slice(cursor, match.index).trim();
        if (prose) segments.push({ kind: 'text', content: prose });
      }
      const codeContent = (match[1] ?? match[2] ?? '').trim();
      if (codeContent) segments.push({ kind: 'code', content: codeContent });
      cursor = match.index + match[0].length;
    }

    if (cursor < text.length) {
      const tail = text.slice(cursor).trim();
      if (tail) segments.push({ kind: 'text', content: tail });
    }

    return segments.length > 0 ? segments : [{ kind: 'text', content: text }];
  }

  copySnippet(code: string, pageIdx: number): void {
    if (!code) return;
    navigator.clipboard?.writeText(code).then(() => {
      this.copiedPageIndex.set(pageIdx);
      setTimeout(() => {
        if (this.copiedPageIndex() === pageIdx) this.copiedPageIndex.set(null);
      }, 2000);
    }).catch(() => { /* clipboard denied */ });
  }

  goToPage(idx: number): void {
    const total = this.lessonPages().length;
    if (idx < 0 || idx >= total) return;
    this.currentPageIndex.set(idx);
    this.visitedPages.update(list => list.includes(idx) ? list : [...list, idx]);
    this.doubtOpen.set(false);
    this.doubtDraft.set('');
    this.doubtError.set(null);
    this.doubtReply.set(null);
    this._persistDayProgress(true);
  }

  /** Regenerates the active day's study sheet with the strict topic-language prompt (quota-capped). */
  regenerateCurrentLesson(): void {
    const plan = this.activePlan();
    const week = this.activeWeek();
    const idx = this.selectedDayIndex();
    if (!plan || this.isLoadingSheet() || this.isRegeneratingSheet() || this.isWeekLocked(week)) return;

    this.isRegeneratingSheet.set(true);
    this.sheetError.set(null);
    const releaseLoader = this.loading.start('Refreshing lesson with stack-matched examples…');

    this.aiChatService.getPrepPlanStudySheet(plan.id, week, idx, true).pipe(
      finalize(() => {
        this.isRegeneratingSheet.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: ({ studyGuide }) => {
        this._attachStudyGuideLocally(week, idx, studyGuide);
        // Guard against async day/plan switching while the regeneration request was in-flight
        const stillViewingSameDay =
          this.activePlan()?.id === plan.id &&
          this.activeWeek() === week &&
          this.selectedDayIndex() === idx;
        if (stillViewingSameDay) {
          this.currentPageIndex.set(0);
          const totalPages = this.lessonPages().length;
          const keepAllVisited = this.reviewOnlyMode() || this.isDayCompleted(week, idx);
          this.visitedPages.set(
            keepAllVisited ? Array.from({ length: totalPages }, (_, pageIdx) => pageIdx) : [0]
          );
          this.doubtOpen.set(false);
          this.doubtReply.set(null);
          if (!keepAllVisited) {
            this._persistDayProgress(true);
          }
        }
        this.alertService.showAlert('Lesson refreshed with updated stack-matched examples.', 'success');
      },
      error: (err) => {
        const msg = err?.error?.message || 'Could not refresh this lesson right now. Please try again.';
        this.sheetError.set(msg);
        // Avoid duplicate toast when authInterceptor already surfaced an HTTP 4xx/5xx notification
        if (!err?.status || err.status < 400) {
          this.alertService.showAlert(msg, 'warning');
        }
      },
    });
  }

  /** Closes the centered Mimas UI Focus Study Reader dialog while auto-pausing & saving exact page + remaining time. */
  closeStudyReader(): void {
    if (!this.sessionStarted()) return;
    this._persistDayProgress(false);
    this._clearLastActivePointer();
    this._stopTimer();
    this.timerPaused.set(true);
    this.sessionStarted.set(false);
    this.reviewOnlyMode.set(false);
    this.doubtOpen.set(false);
  }

  toggleDoubtBox(): void {
    this.doubtOpen.update(open => !open);
    this.doubtError.set(null);
  }

  /** Sends a focused plain-English doubt about the current concept to the quota-capped backend mentor. */
  submitConceptDoubt(): void {
    const plan = this.activePlan();
    const page = this.currentPage();
    const question = this.doubtDraft().trim();
    if (!plan || !page || (page.kind !== 'concept' && page.kind !== 'code') || question.length < 4 || this.isAskingDoubt()) {
      return;
    }

    this.isAskingDoubt.set(true);
    this.doubtError.set(null);
    this.aiChatService.askPrepPlanDoubt(
      plan.id,
      this.activeWeek(),
      this.selectedDayIndex(),
      page.concept.title,
      question,
    ).subscribe({
      next: (reply) => {
        this.doubtReply.set(reply);
        this.doubtDraft.set('');
        this.isAskingDoubt.set(false);
      },
      error: (err) => {
        this.isAskingDoubt.set(false);
        this.doubtError.set(err?.error?.message || 'Could not answer your doubt right now. Please try again.');
      },
    });
  }

  /** Closes the quiz modal and jumps straight to the matching concept page inside the Focus Study Drawer. */
  jumpToConceptPage(pageIndex: number | null): void {
    if (pageIndex === null) return;
    this._stopQuizTimer();
    this.showQuizModal.set(false);
    if (!this.sessionStarted()) {
      const completed = this.isDayCompleted(this.activeWeek(), this.selectedDayIndex());
      this._enterLessonReader(completed, false);
    } else if (!this.reviewOnlyMode() && !this.isDayCompleted(this.activeWeek(), this.selectedDayIndex())) {
      this._resumeTimerFromElapsed();
    }
    this.goToPage(pageIndex);
  }

  prevPage(): void { this.goToPage(this.currentPageIndex() - 1); }
  nextPage(): void { this.goToPage(this.currentPageIndex() + 1); }

  toggleTimerPause(): void {
    this.timerPaused.update(p => !p);
  }

  openDayQuiz(viewHistoryFirst = false): void {
    const plan = this.activePlan();
    const week = this.activeWeek();
    const idx = this.selectedDayIndex();
    if (!plan || this.isWeekLocked(week)) return;

    this.quizError.set(null);
    this.showQuizModal.set(true);

    // Pause the 60-min study ring while inside the Day Quiz modal
    this.timerPaused.set(true);

    // Reuse cached 10-question quiz if already present (0 AI tokens!)
    const existingQuiz = this.activeStudyGuide()?.quiz;
    if (existingQuiz && existingQuiz.length >= 8) {
      if (viewHistoryFirst && this.quizAttempts().length > 0) {
        this.viewQuizAttemptTab(0);
      } else {
        this._launchFreshQuizAttempt();
      }
      return;
    }

    // Dedicated cached 10-question quiz call on first launch
    this.isLoadingQuiz.set(true);
    const releaseLoader = this.loading.start('Building your 10-question day assessment…');
    this.aiChatService.getPrepPlanDayQuiz(plan.id, week, idx).pipe(
      finalize(() => {
        this.isLoadingQuiz.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: ({ quiz, quizDurationSeconds, quizAttempts }) => {
        this._patchStudyGuideQuizLocally(week, idx, quiz, quizDurationSeconds, quizAttempts);
        if (viewHistoryFirst && (quizAttempts?.length ?? 0) > 0) {
          this.viewQuizAttemptTab(0);
        } else {
          this._launchFreshQuizAttempt();
        }
      },
      error: (err) => {
        this.quizError.set(err?.error?.message || 'Could not prepare the 10-question assessment. Please try again.');
      },
    });
  }

  retryLoadDayQuiz(): void {
    this.openDayQuiz(false);
  }

  closeQuizModal(advanceToNext = false): void {
    this._stopQuizTimer();
    this.showQuizModal.set(false);
    this.isLoadingQuiz.set(false);
    this.isSubmittingQuiz.set(false);

    const dayCompleted = this.isDayCompleted(this.activeWeek(), this.selectedDayIndex());

    // If the user passed/completed this day's quiz, stop the 60-min timer cleanly and optionally advance to Day N+1
    if (dayCompleted) {
      this._stopTimer();
      this._clearCurrentDayProgress();
      this.sessionStarted.set(false);
      this.reviewOnlyMode.set(false);
      this.timerPaused.set(false);

      if (advanceToNext) {
        const next = this.nextPendingDay();
        if (next) {
          this.activeWeek.set(next.week);
          this.selectedDayIndex.set(next.dayIndex);
          this._resetLessonView();
        }
      }
    } else if (this.sessionStarted() && !this.reviewOnlyMode()) {
      this._resumeTimerFromElapsed();
    }
  }

  viewQuizAttemptTab(attemptIdx: number): void {
    this._stopQuizTimer();
    this.activeAttemptTab.set(attemptIdx);
    this.quizSubmitted.set(true);
    this.quizTimedOut.set(Boolean(this.quizAttempts()[attemptIdx]?.timedOut));
    this.quizPhase.set('reviewing');
  }

  startNewQuizAttemptTab(): void {
    this._launchFreshQuizAttempt();
  }

  goToQuizQuestion(idx: number): void {
    const total = this.dayQuizQuestions().length;
    if (idx < 0 || idx >= total) return;
    this.quizQuestionIndex.set(idx);
  }

  prevQuizQuestion(): void { this.goToQuizQuestion(this.quizQuestionIndex() - 1); }
  nextQuizQuestion(): void { this.goToQuizQuestion(this.quizQuestionIndex() + 1); }

  selectQuizOption(qIdx: number, optIdx: number): void {
    if (this.quizSubmitted() || this.quizPhase() !== 'taking') return;
    this.quizSelections.update(map => ({ ...map, [qIdx]: optIdx }));
  }

  selectedOptionForReview(qIdx: number): number {
    const saved = this.activeSavedAttempt();
    if (saved) return saved.selections?.[qIdx] ?? -1;
    return this.quizSelections()[qIdx] ?? -1;
  }

  openReviewAnswers(): void {
    this.quizPhase.set('reviewing');
  }

  submitDayQuiz(fromTimeout = false): void {
    if ((!this.allQuizAnswered() && !fromTimeout) || this.quizSubmitted() || this.isSubmittingQuiz()) return;
    const plan = this.activePlan();
    if (!plan) return;

    const week = this.activeWeek();
    const idx = this.selectedDayIndex();
    const total = this.dayQuizQuestions().length;
    const selMap = this.quizSelections();
    const selectionsArr = Array.from({ length: total }, (_, i) => selMap[i] ?? -1);

    this._stopQuizTimer();
    this.timerPaused.set(true);
    this.isSubmittingQuiz.set(true);
    this.quizTimedOut.set(fromTimeout);

    const wasAlreadyCompleted = this.isDayCompleted(week, idx);

    this.aiChatService.recordPrepPlanQuizAttempt(plan.id, week, idx, selectionsArr, fromTimeout).subscribe({
      next: ({ quizAttempts, completed }) => {
        this._patchStudyGuideAttemptsLocally(week, idx, quizAttempts);
        this.activeAttemptTab.set(0); // Point at the authoritative latest saved attempt
        this.quizSubmitted.set(true);
        this.isSubmittingQuiz.set(false);
        this.quizPhase.set('celebrating');

        // Only stop timer & clear mid-session progress when the day is actually completed (>= 50%)
        if (completed) {
          this._stopTimer();
          this._clearCurrentDayProgress();
          if (!wasAlreadyCompleted) {
            this._applyDayCompletedLocally(week, idx);
          }
        }
      },
      error: () => {
        this.quizSubmitted.set(true);
        this.isSubmittingQuiz.set(false);
        this.quizPhase.set('celebrating');
        if (this.quizScorePct() >= 50) {
          this._stopTimer();
          this._clearCurrentDayProgress();
          if (!wasAlreadyCompleted) {
            this._markDayCompleted(week, idx, true);
          }
        }
      },
    });
  }

  retakeDayQuiz(): void {
    this._launchFreshQuizAttempt();
  }

  isDayCompleted(week: number, taskIndex: number): boolean {
    return this.completedSet().has(`${week}-${taskIndex}`);
  }

  weekCompletedCount(week: 1 | 2 | 3 | 4): number {
    let count = 0;
    const set = this.completedSet();
    for (let i = 0; i < 5; i++) {
      if (set.has(`${week}-${i}`)) count++;
    }
    return count;
  }

  /** Prompts via Mimas UI `miAlert` and deletes a saved 4-week prep plan when confirmed. */
  async requestDeletePlan(plan: PrepPlanSummary, event: Event): Promise<void> {
    event.stopPropagation();
    const confirmed = await miAlert({
      variant: 'warning',
      confirmVariant: 'danger',
      title: 'Delete prep plan?',
      message: `"${plan.targetRole}" and all its saved daily progress will be permanently deleted.`,
      confirmText: 'Delete',
      cancelText: 'Keep it',
      showCancel: true,
      sound: false,
    });
    if (!confirmed) return;

    this.aiChatService.deletePrepPlan(plan.id).subscribe({
      next: () => {
        const remaining = this.savedPlans().filter(item => item.id !== plan.id);
        this.savedPlans.set(remaining);
        if (this.activePlan()?.id === plan.id) {
          this._stopTimer();
          this._clearPlanProgress(plan.id);
          this.activePlan.set(null);
          this.viewMode.set(remaining.length > 0 ? 'dashboard' : 'create');
        }
        this.alertService.showAlert('Prep plan deleted.', 'success');
      },
      error: () => {
        this.alertService.showAlert('Could not delete prep plan.', 'error');
      },
    });
  }

  // ── Internal Session & Timer Helpers ────────────────────────────────────────

  private _enterLessonReader(reviewMode = false, freshTimer = false): void {
    const plan = this.activePlan();
    const week = this.activeWeek();
    const dayIdx = this.selectedDayIndex();
    const saved = !reviewMode && plan ? this._readDayProgress(plan.id, week, dayIdx) : null;

    this.sessionStarted.set(true);
    this.reviewOnlyMode.set(reviewMode);
    const total = this.lessonPages().length;
    const maxPage = Math.max(0, total - 1);

    if (saved) {
      this.currentPageIndex.set(Math.min(saved.currentPageIndex, maxPage));
      const validVisited = (saved.visitedPages ?? []).filter(page => page >= 0 && page < total);
      this.visitedPages.set(validVisited.length > 0 ? validVisited : [0]);
      this.elapsedSeconds.set(freshTimer ? 0 : (saved.elapsedSeconds || 0));
    } else {
      this.currentPageIndex.set(0);
      this.visitedPages.set(reviewMode ? Array.from({ length: total }, (_, i) => i) : [0]);
      this.elapsedSeconds.set(0);
    }

    this.showQuizModal.set(false);
    this.quizSubmitted.set(false);
    this.quizSelections.set({});
    if (reviewMode) {
      this._stopTimer();
    } else {
      this._resumeTimerFromElapsed();
      this._persistDayProgress(true);
    }
  }

  private _launchFreshQuizAttempt(): void {
    this._stopQuizTimer();
    this.activeAttemptTab.set('new');
    this.quizPhase.set('taking');
    this.quizQuestionIndex.set(0);
    this.quizSubmitted.set(false);
    this.quizTimedOut.set(false);
    this.quizSelections.set({});
    this.quizSecondsRemaining.set(this.quizDurationSeconds());
    this.showQuizModal.set(true);

    this._quizTimerHandle = setInterval(() => {
      const next = this.quizSecondsRemaining() - 1;
      this.quizSecondsRemaining.set(next);
      if (next <= 0) {
        this.submitDayQuiz(true);
      }
    }, 1000);
  }

  /** Resets the visible lesson reader state without erasing saved per-day localStorage progress. */
  private _resetLessonView(): void {
    this._stopTimer();
    this._stopQuizTimer();
    this.sessionStarted.set(false);
    this.reviewOnlyMode.set(false);
    this.elapsedSeconds.set(0);
    this.timerPaused.set(false);
    this.currentPageIndex.set(0);
    this.visitedPages.set([0]);
    this.copiedPageIndex.set(null);
    this.showQuizModal.set(false);
    this.quizSubmitted.set(false);
    this.quizTimedOut.set(false);
    this.quizSelections.set({});
    this.sheetError.set(null);
  }

  private _resumeTimerFromElapsed(): void {
    this._stopTimer();
    this.timerPaused.set(false);
    this._timerHandle = setInterval(() => {
      if (!this.timerPaused()) {
        this.elapsedSeconds.update(seconds => seconds + 1);
        if (this.elapsedSeconds() % 5 === 0) {
          this._persistDayProgress(true);
        }
      }
    }, 1000);
  }

  private _stopTimer(): void {
    if (this._timerHandle) {
      clearInterval(this._timerHandle);
      this._timerHandle = null;
    }
  }

  private _stopQuizTimer(): void {
    if (this._quizTimerHandle) {
      clearInterval(this._quizTimerHandle);
      this._quizTimerHandle = null;
    }
  }

  private _dayProgressKey(planId: string, week: number, dayIndex: number): string {
    return `${planId}:${week}:${dayIndex}`;
  }

  private _readAllDayProgress(): Record<string, PersistedDayProgress> {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(DAY_PROGRESS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, PersistedDayProgress>) : {};
    } catch {
      return {};
    }
  }

  private _writeAllDayProgress(map: Record<string, PersistedDayProgress>): void {
    try {
      if (typeof localStorage === 'undefined') return;
      // Keep storage bounded to the most recent MAX_STORED_DAYS entries
      const entries = Object.entries(map)
        .sort(([, a], [, b]) => (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, MAX_STORED_DAYS);
      localStorage.setItem(DAY_PROGRESS_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
      this._savedProgressRevision.update(rev => rev + 1);
    } catch { /* storage unavailable or quota exceeded */ }
  }

  /** Saves the active day's page, visited dots, and elapsed timer into per-day localStorage. */
  private _persistDayProgress(markAsLastActive: boolean): void {
    const plan = this.activePlan();
    if (!plan || !this.sessionStarted() || this.reviewOnlyMode() || this.viewMode() !== 'plan') return;
    const week = this.activeWeek();
    const dayIndex = this.selectedDayIndex();
    if (this.isDayCompleted(week, dayIndex)) return;

    const key = this._dayProgressKey(plan.id, week, dayIndex);
    const map = this._readAllDayProgress();
    map[key] = {
      planId: plan.id,
      week,
      dayIndex,
      currentPageIndex: this.currentPageIndex(),
      visitedPages: this.visitedPages(),
      elapsedSeconds: this.elapsedSeconds(),
      updatedAt: Date.now(),
    };
    this._writeAllDayProgress(map);

    if (markAsLastActive) {
      try { localStorage.setItem(LAST_ACTIVE_DAY_STORAGE_KEY, key); } catch { /* ignore */ }
    }
  }

  private _readDayProgress(planId: string, week: number, dayIndex: number): PersistedDayProgress | null {
    const key = this._dayProgressKey(planId, week, dayIndex);
    return this._readAllDayProgress()[key] ?? null;
  }

  private _readLastActiveDayProgress(): PersistedDayProgress | null {
    try {
      if (typeof localStorage === 'undefined') return null;
      const key = localStorage.getItem(LAST_ACTIVE_DAY_STORAGE_KEY);
      if (!key) return null;
      return this._readAllDayProgress()[key] ?? null;
    } catch {
      return null;
    }
  }

  private _clearLastActivePointer(): void {
    try { localStorage?.removeItem(LAST_ACTIVE_DAY_STORAGE_KEY); } catch { /* ignore */ }
  }

  private _clearCurrentDayProgress(): void {
    const plan = this.activePlan();
    if (!plan) return;
    const key = this._dayProgressKey(plan.id, this.activeWeek(), this.selectedDayIndex());
    const map = this._readAllDayProgress();
    if (key in map) {
      delete map[key];
      this._writeAllDayProgress(map);
    }
    this._clearLastActivePointer();
  }

  private _clearPlanProgress(planId: string): void {
    const map = this._readAllDayProgress();
    let changed = false;
    for (const key of Object.keys(map)) {
      if (key.startsWith(`${planId}:`)) {
        delete map[key];
        changed = true;
      }
    }
    if (changed) this._writeAllDayProgress(map);
    this._clearLastActivePointer();
  }

  private _markDayCompleted(week: number, taskIndex: number, completed: boolean): void {
    const plan = this.activePlan();
    if (!plan) return;

    const nextProgress = completed
      ? [...plan.progress.filter(p => !(p.week === week && p.taskIndex === taskIndex)), { week, taskIndex, completedAt: new Date().toISOString() }]
      : plan.progress.filter(p => !(p.week === week && p.taskIndex === taskIndex));

    this.activePlan.set({ ...plan, progress: nextProgress, completedCount: nextProgress.length });
    this.savedPlans.update(list =>
      list.map(p => p.id === plan.id ? { ...p, completedCount: nextProgress.length } : p)
    );

    const unlockedNextWeek = completed && week < 4 && this.weekCompletedCount(week as 1 | 2 | 3 | 4) === 5;

    this.aiChatService.markRoadmapProgress(plan.id, week, taskIndex, completed).subscribe({
      next: () => {
        this.alertService.showAlert(
          unlockedNextWeek
            ? `Week ${week} complete — Week ${week + 1} is now unlocked!`
            : `Day ${taskIndex + 1} completed and recorded!`,
          'success');
      },
      error: () => {
        this.activePlan.set(plan);
        this.savedPlans.update(list =>
          list.map(p => p.id === plan.id ? { ...p, completedCount: plan.completedCount } : p)
        );
        this.alertService.showAlert('Could not save completion progress. Please try again.', 'error');
      },
    });
  }

  private _applyDayCompletedLocally(week: number, taskIndex: number): void {
    const plan = this.activePlan();
    if (!plan) return;
    const nextProgress = [
      ...plan.progress.filter(p => !(p.week === week && p.taskIndex === taskIndex)),
      { week, taskIndex, completedAt: new Date().toISOString() },
    ];
    this.activePlan.set({ ...plan, progress: nextProgress, completedCount: nextProgress.length });
    this.savedPlans.update(list =>
      list.map(p => p.id === plan.id ? { ...p, completedCount: nextProgress.length } : p)
    );
    const unlockedNextWeek = week < 4 && this.weekCompletedCount(week as 1 | 2 | 3 | 4) === 5;
    this.alertService.showAlert(
      unlockedNextWeek
        ? `Week ${week} complete — Week ${week + 1} is now unlocked!`
        : `Day ${taskIndex + 1} completed and recorded!`,
      'success');
  }

  private _attachStudyGuideLocally(week: 1 | 2 | 3 | 4, idx: number, guide: PrepPlanStudyGuide): void {
    const plan = this.activePlan();
    if (!plan) return;
    const key = week === 1 ? 'week1' : week === 2 ? 'week2' : week === 3 ? 'week3' : 'week4';
    const updatedDays = (plan[key] ?? []).map((d, i) => i === idx ? { ...d, studyGuide: guide } : d);
    this.activePlan.set({ ...plan, [key]: updatedDays });
  }

  private _patchStudyGuideQuizLocally(
    week: 1 | 2 | 3 | 4,
    idx: number,
    quiz: PrepPlanQuizQuestion[],
    quizDurationSeconds: number,
    quizAttempts: PrepPlanQuizAttempt[],
  ): void {
    const plan = this.activePlan();
    if (!plan) return;
    const key = week === 1 ? 'week1' : week === 2 ? 'week2' : week === 3 ? 'week3' : 'week4';
    const updatedDays = (plan[key] ?? []).map((d, i) => {
      if (i !== idx) return d;
      const base: PrepPlanStudyGuide = d.studyGuide ?? {
        overview: '',
        keyConcepts: [],
        commonPitfalls: [],
        practicePrompt: '',
      };
      return {
        ...d,
        studyGuide: { ...base, quiz, quizDurationSeconds, quizAttempts: quizAttempts ?? base.quizAttempts ?? [] },
      };
    });
    this.activePlan.set({ ...plan, [key]: updatedDays });
  }

  private _patchStudyGuideAttemptsLocally(week: 1 | 2 | 3 | 4, idx: number, quizAttempts: PrepPlanQuizAttempt[]): void {
    const plan = this.activePlan();
    if (!plan) return;
    const key = week === 1 ? 'week1' : week === 2 ? 'week2' : week === 3 ? 'week3' : 'week4';
    const updatedDays = (plan[key] ?? []).map((d, i) => {
      if (i !== idx || !d.studyGuide) return d;
      return { ...d, studyGuide: { ...d.studyGuide, quizAttempts } };
    });
    this.activePlan.set({ ...plan, [key]: updatedDays });
  }
}

export default PrepPlanComponent;
