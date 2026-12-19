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
import { RouterModule } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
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
import { ConfirmModalComponent } from 'src/app/shared/components/confirm-modal/confirm-modal.component';
import { CustomSelectComponent, SelectOption } from 'src/app/shared/components/ui/custom-select/custom-select.component';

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

interface PersistedPrepSession {
  planId: string;
  week: 1 | 2 | 3 | 4;
  dayIndex: number;
  sessionStarted: boolean;
  reviewOnlyMode: boolean;
  currentPageIndex: number;
  visitedPages: number[];
  elapsedSeconds: number;
}

const SESSION_STORAGE_KEY = 'prepai_active_prep_session_v1';
const TARGET_SESSION_SECONDS = 3600; // 60 minutes

@Component({
  selector: 'app-prep-plan',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    AuthRequiredComponent,
    ConfirmModalComponent,
    CustomSelectComponent,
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
  readonly featureFlags = inject(FeatureFlagsService);
  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly isPremiumOrAdmin = computed(() => {
    if (this.featureFlags.isAdmin()) return true;
    const plan = (this.authService.user()?.plan ?? '').toLowerCase();
    return plan === 'pro' || plan === 'premium';
  });
  readonly maxActivePlans = computed(() => (this.isPremiumOrAdmin() ? 5 : 1));
  readonly isPlanLimitReached = computed(() => this.savedPlans().length >= this.maxActivePlans());
  readonly showPlanLimitModal = signal(false);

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

  // Delete confirmation modal
  readonly confirmDeleteTarget = signal<PrepPlanSummary | null>(null);
  readonly confirmDeleteMessage = computed(() => {
    const t = this.confirmDeleteTarget();
    return t ? `"${t.targetRole}" and all its saved daily progress will be permanently deleted.` : '';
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

  readonly resumeOptions = computed<SelectOption<string>[]>(() =>
    this.savedResumes().map(r => ({
      value: r.id,
      label: r.fileName || r.name || 'Saved Resume',
      sublabel: r.skills?.length ? r.skills.slice(0, 5).join(', ') : (r.seniorityLevel || 'Parsed resume'),
      badge: r.skillCount ? `${r.skillCount} skills` : undefined,
      icon: 'description',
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

  /** Warm, encouraging feedback even when a learner misses several questions */
  readonly quizFeedbackBanner = computed(() => {
    const { correct, total } = this.quizScore();
    const dayNum = this.selectedDay()?.day ?? 1;
    const pct = this.quizScorePct();
    if (pct >= 80) {
      return {
        tier: 'high' as const,
        icon: 'emoji_events',
        headline: `Outstanding work! ${correct}/${total} (${pct}%) — Day ${dayNum} mastered!`,
        sub: 'You have a sharp, interview-ready command of this topic. Carry this momentum straight into your next session.',
      };
    }
    if (pct >= 50) {
      return {
        tier: 'mid' as const,
        icon: 'verified',
        headline: `Great progress — Day ${dayNum} completed (${correct}/${total})!`,
        sub: 'You nailed the core ideas today. Review the explanations below to lock down the remaining senior-level nuances.',
      };
    }
    return {
      tier: 'warm' as const,
      icon: 'auto_awesome',
      headline: `Congratulations on completing Day ${dayNum}! (${correct}/${total})`,
      sub: 'Every missed question just uncovered a real interview blind spot early — read the explanations and retake anytime to boost your score!',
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
    if (!this.isAuthenticated()) return;
    this._bootstrap();
  }

  ngOnDestroy(): void {
    this._persistSessionState();
    this._stopTimer();
    this._stopQuizTimer();
  }

  private _bootstrap(): void {
    this.isBootstrapping.set(true);
    this.error.set(null);

    this.aiChatService.listSavedResumes().subscribe({
      next: (resumes) => {
        this.savedResumes.set(resumes ?? []);
        if (resumes?.length) {
          this.selectedResumeId.set(resumes[0].id);
          this.sourceMode.set('resume');
        } else {
          this.sourceMode.set('role');
        }
      },
      error: () => {
        this.sourceMode.set('role');
      },
    });

    this.aiChatService.getUserPrepPlans().subscribe({
      next: ({ plans, activePlan }) => {
        this.savedPlans.set(plans ?? []);
        this.activePlan.set(activePlan ?? null);

        // If user navigated away mid-session (e.g. checked another tab) and came back, restore seamlessly!
        const restored = this._readPersistedSession();
        if (restored && plans?.some(p => p.id === restored.planId)) {
          if (activePlan && activePlan.id === restored.planId) {
            this._restoreIntoPlan(activePlan, restored);
            this.isBootstrapping.set(false);
            return;
          }
          this.aiChatService.getPrepPlanById(restored.planId).subscribe({
            next: (full) => {
              this._restoreIntoPlan(full, restored);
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

  private _restoreIntoPlan(plan: PrepPlanDetail, saved: PersistedPrepSession): void {
    this.activePlan.set(plan);
    this.activeWeek.set(saved.week);
    this.selectedDayIndex.set(saved.dayIndex);
    this.viewMode.set('plan');

    const weekArr = saved.week === 1 ? plan.week1 : saved.week === 2 ? plan.week2 : saved.week === 3 ? plan.week3 : plan.week4;
    const day = weekArr?.[saved.dayIndex];
    if (saved.sessionStarted && day?.studyGuide && !this.isWeekLocked(saved.week)) {
      this.sessionStarted.set(true);
      this.reviewOnlyMode.set(saved.reviewOnlyMode);
      const maxPage = Math.max(0, this.lessonPages().length - 1);
      this.currentPageIndex.set(Math.min(saved.currentPageIndex, maxPage));
      this.visitedPages.set(saved.visitedPages?.length ? saved.visitedPages : [0]);
      this.elapsedSeconds.set(saved.elapsedSeconds || 0);
      if (!saved.reviewOnlyMode) {
        this._resumeTimerFromElapsed();
      }
    }
  }

  // ── Dashboard & Navigation ──────────────────────────────────────────────────

  openDashboard(): void {
    this._stopTimer();
    this._stopQuizTimer();
    this._clearPersistedSession();
    this.draftPlan.set(null);
    this.viewMode.set('dashboard');
  }

  openNewPlanForm(): void {
    if (this.isPlanLimitReached()) {
      this.showPlanLimitModal.set(true);
      return;
    }
    this._stopTimer();
    this._stopQuizTimer();
    this.draftPlan.set(null);
    this.error.set(null);
    this.viewMode.set('create');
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

    this.aiChatService.generatePrepPlan(payload).subscribe({
      next: (draft) => {
        this.draftPlan.set(draft);
        this.viewMode.set('review');
        this.isGenerating.set(false);
      },
      error: (err) => {
        this.isGenerating.set(false);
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
    this.activeWeek.set(week);
    this.selectedDayIndex.set(0);
    this._resetLessonView();
  }

  selectDay(index: number): void {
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

  startDaySession(reviewMode = false): void {
    const plan = this.activePlan();
    const week = this.activeWeek();
    const idx = this.selectedDayIndex();
    if (!plan || this.isLoadingSheet() || this.isWeekLocked(week)) return;

    // Never re-call AI if this day's lesson is already cached!
    const existing = this.activeStudyGuide();
    if (existing && (existing.keyConcepts?.length || existing.overview)) {
      this._enterLessonReader(reviewMode);
      return;
    }

    this.isLoadingSheet.set(true);
    this.sheetError.set(null);

    this.aiChatService.getPrepPlanStudySheet(plan.id, week, idx).subscribe({
      next: ({ studyGuide }) => {
        this._attachStudyGuideLocally(week, idx, studyGuide);
        this.isLoadingSheet.set(false);
        this._enterLessonReader(reviewMode);
      },
      error: (err) => {
        this.isLoadingSheet.set(false);
        this.sheetError.set(err?.error?.message || 'Could not prepare this study session. Please try again.');
      },
    });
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
    this._persistSessionState();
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
    this.aiChatService.getPrepPlanDayQuiz(plan.id, week, idx).subscribe({
      next: ({ quiz, quizDurationSeconds, quizAttempts }) => {
        this._patchStudyGuideQuizLocally(week, idx, quiz, quizDurationSeconds, quizAttempts);
        this.isLoadingQuiz.set(false);
        if (viewHistoryFirst && (quizAttempts?.length ?? 0) > 0) {
          this.viewQuizAttemptTab(0);
        } else {
          this._launchFreshQuizAttempt();
        }
      },
      error: (err) => {
        this.isLoadingQuiz.set(false);
        this.quizError.set(err?.error?.message || 'Could not prepare the 10-question assessment. Please try again.');
      },
    });
  }

  retryLoadDayQuiz(): void {
    this.openDayQuiz(false);
  }

  closeQuizModal(): void {
    this._stopQuizTimer();
    this.showQuizModal.set(false);
    this.isLoadingQuiz.set(false);
    this.isSubmittingQuiz.set(false);

    // If the user finished/completed this day's quiz, cleanly stop the 60-min timer & show Completed state!
    if (this.quizSubmitted() || this.isDayCompleted(this.activeWeek(), this.selectedDayIndex())) {
      this._stopTimer();
      this._clearPersistedSession();
      this.sessionStarted.set(false);
      this.reviewOnlyMode.set(false);
      this.timerPaused.set(false);
    } else if (this.sessionStarted() && !this.reviewOnlyMode()) {
      this.timerPaused.set(false);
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
    this._stopTimer();
    this._clearPersistedSession();
    this.isSubmittingQuiz.set(true);
    this.quizTimedOut.set(fromTimeout);

    const wasAlreadyCompleted = this.isDayCompleted(week, idx);

    this.aiChatService.recordPrepPlanQuizAttempt(plan.id, week, idx, selectionsArr, fromTimeout).subscribe({
      next: ({ quizAttempts }) => {
        this._patchStudyGuideAttemptsLocally(week, idx, quizAttempts);
        this.activeAttemptTab.set(0); // Point at the authoritative latest saved attempt
        this.quizSubmitted.set(true);
        this.isSubmittingQuiz.set(false);
        this.quizPhase.set('celebrating');

        // Reflect server-persisted day completion locally (without making a second HTTP call)
        if (!wasAlreadyCompleted) {
          this._applyDayCompletedLocally(week, idx);
        }
      },
      error: () => {
        // Fallback: still show local celebration & mark completion cleanly so learner never loses work
        this.quizSubmitted.set(true);
        this.isSubmittingQuiz.set(false);
        this.quizPhase.set('celebrating');
        if (!wasAlreadyCompleted) {
          this._markDayCompleted(week, idx, true);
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

  practiceTopicInMock(): void {
    this._persistSessionState();
    const plan = this.activePlan();
    const day = this.selectedDay();
    const queryParams: Record<string, string> = { mode: 'technical' };
    if (plan?.resumeId) queryParams['resumeId'] = plan.resumeId;
    if (day?.topic) queryParams['topic'] = day.topic;
    this.router.navigate(['/interview'], { queryParams });
  }

  requestDeletePlan(plan: PrepPlanSummary, event: Event): void {
    event.stopPropagation();
    this.confirmDeleteTarget.set(plan);
  }

  confirmDeletePlan(): void {
    const target = this.confirmDeleteTarget();
    if (!target) return;
    this.confirmDeleteTarget.set(null);

    this.aiChatService.deletePrepPlan(target.id).subscribe({
      next: () => {
        const remaining = this.savedPlans().filter(p => p.id !== target.id);
        this.savedPlans.set(remaining);
        if (this.activePlan()?.id === target.id) {
          this._stopTimer();
          this._clearPersistedSession();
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

  cancelDeletePlan(): void {
    this.confirmDeleteTarget.set(null);
  }

  // ── Internal Session & Timer Helpers ────────────────────────────────────────

  private _enterLessonReader(reviewMode = false): void {
    this.sessionStarted.set(true);
    this.reviewOnlyMode.set(reviewMode);
    this.currentPageIndex.set(0);
    const total = this.lessonPages().length;
    this.visitedPages.set(reviewMode ? Array.from({ length: total }, (_, i) => i) : [0]);
    this.showQuizModal.set(false);
    this.quizSubmitted.set(false);
    this.quizSelections.set({});
    if (reviewMode) {
      this._stopTimer();
    } else {
      this.elapsedSeconds.set(0);
      this._resumeTimerFromElapsed();
    }
    this._persistSessionState();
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
    this._clearPersistedSession();
  }

  private _resumeTimerFromElapsed(): void {
    this._stopTimer();
    this.timerPaused.set(false);
    this._timerHandle = setInterval(() => {
      if (!this.timerPaused()) {
        this.elapsedSeconds.update(s => s + 1);
        if (this.elapsedSeconds() % 5 === 0) {
          this._persistSessionState();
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

  private _persistSessionState(): void {
    try {
      const plan = this.activePlan();
      if (!plan || !this.sessionStarted() || this.viewMode() !== 'plan') return;
      const payload: PersistedPrepSession = {
        planId: plan.id,
        week: this.activeWeek(),
        dayIndex: this.selectedDayIndex(),
        sessionStarted: true,
        reviewOnlyMode: this.reviewOnlyMode(),
        currentPageIndex: this.currentPageIndex(),
        visitedPages: this.visitedPages(),
        elapsedSeconds: this.elapsedSeconds(),
      };
      sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch { /* storage unavailable */ }
  }

  private _readPersistedSession(): PersistedPrepSession | null {
    try {
      const raw = sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as PersistedPrepSession;
    } catch {
      return null;
    }
  }

  private _clearPersistedSession(): void {
    try { sessionStorage.removeItem(SESSION_STORAGE_KEY); } catch { /* ignore */ }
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
