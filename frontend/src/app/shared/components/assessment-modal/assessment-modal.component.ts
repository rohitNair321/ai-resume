import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import {
  MiCheckbox,
  MiRadioGroup,
  MiTabs,
  type MiRadioOption,
  type MiTabItem,
} from '@mimas-ui/angular';
import {
  AssessmentAnswerInput,
  AssessmentAttempt,
  AssessmentGradedAnswer,
  ChatApiService,
  InterviewQuestion,
} from 'src/app/core/services/chat-api.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';

type ModalPhase = 'active' | 'submitting' | 'scorecard';

const MCQ_SECONDS = 45;
const TEXT_SECONDS = 90;

@Component({
  selector: 'app-assessment-modal',
  standalone: true,
  imports: [CommonModule, FormsModule, MiRadioGroup, MiCheckbox, MiTabs],
  templateUrl: './assessment-modal.component.html',
  styleUrls: ['./assessment-modal.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssessmentModalComponent implements OnChanges, OnDestroy {
  private readonly api = inject(ChatApiService);
  private readonly router = inject(Router);
  readonly featureFlags = inject(FeatureFlagsService);
  private readonly hostRef = inject(ElementRef<HTMLElement>);

  @Input() visible = false;
  @Input() questions: InterviewQuestion[] = [];
  @Input() resumeId: string | null = null;
  @Input() chatSessionId: string | null = null;
  @Input() targetRole: string | null = null;
  @Input() questionSetId: string | null = null;
  @Input() isAuthenticated = false;
  /** When true, guest retakes are locked and prompt the user to log in. */
  @Input() retakeRequiresLogin = false;
  /** Recorded attempts for this analysis (newest first) shown as rolling latest-3 tabs inside the modal. */
  @Input() attempts: AssessmentAttempt[] = [];
  /** When provided, opens directly in Two-Column Split Scorecard replay mode. */
  @Input() viewAttempt: AssessmentAttempt | null = null;

  @Output() closed = new EventEmitter<void>();
  @Output() completed = new EventEmitter<AssessmentAttempt>();
  @Output() guestRetakeBlocked = new EventEmitter<void>();

  readonly phase = signal<ModalPhase>('active');
  readonly currentIndex = signal(0);
  readonly selectedOptions = signal<Record<number, number[]>>({});
  readonly textAnswers = signal<Record<number, string>>({});
  readonly timeLeft = signal(MCQ_SECONDS);
  readonly totalDurationSeconds = signal(0);
  readonly tabSwitches = signal(0);
  readonly copyWarning = signal(false);
  readonly confirmExit = signal(false);
  readonly submitError = signal<string | null>(null);

  // Scorecard state
  readonly result = signal<AssessmentAttempt | null>(null);
  readonly selectedReviewIndex = signal(0);
  private readonly _attemptsSignal = signal<AssessmentAttempt[]>([]);

  private _questionTimer: ReturnType<typeof setInterval> | null = null;
  private _startedAtMs = 0;
  private _copyWarningTimeout: ReturnType<typeof setTimeout> | null = null;

  readonly currentQuestion = computed(() => this.questions[this.currentIndex()] ?? null);
  readonly currentType = computed<'single' | 'multi' | 'text'>(() => {
    const q = this.currentQuestion();
    if (!q) return 'single';
    const raw = (q.questionType || '').toLowerCase();
    if (raw === 'text' || raw === 'multi' || raw === 'single') return raw;
    if ((q.options?.length ?? 0) === 0) return 'text';
    return (q.correctOptionIndices?.length ?? 0) > 1 ? 'multi' : 'single';
  });

  readonly currentRadioOptions = computed<MiRadioOption[]>(() => {
    const q = this.currentQuestion();
    return (q?.options ?? []).map((opt, idx) => ({
      value: String(idx),
      label: `${this.optionLetter(idx)}. ${opt}`,
    }));
  });

  readonly currentRadioValue = computed<string>(() => {
    const picked = this.selectedOptions()[this.currentIndex()] ?? [];
    return picked.length > 0 ? String(picked[0]) : '';
  });

  /** Rolling latest 3 attempts for clean tab navigation inside the scorecard modal. */
  readonly visibleAttempts = computed<AssessmentAttempt[]>(() => {
    const merged: AssessmentAttempt[] = [];
    const active = this.result();
    const list = this._attemptsSignal();
    const source = active && !list.some(a => a.id === active.id) ? [active, ...list] : list;
    for (const item of source) {
      if (!merged.some(m => m.id === item.id)) merged.push(item);
      if (merged.length >= 3) break;
    }
    return merged;
  });

  readonly totalRecordedAttempts = computed(() => {
    const active = this.result();
    const list = this._attemptsSignal();
    if (!active) return list.length;
    return list.some(a => a.id === active.id) ? list.length : list.length + 1;
  });

  readonly bestAttemptPercentage = computed(() => {
    const all = this._attemptsSignal();
    const active = this.result();
    const scores = all.map(a => a.percentage);
    if (active) scores.push(active.percentage);
    return scores.length ? Math.max(...scores) : 0;
  });

  readonly attemptTabs = computed<MiTabItem[]>(() => {
    const total = this.totalRecordedAttempts();
    return this.visibleAttempts().map((attempt, idx) => ({
      id: attempt.id,
      label: `#${Math.max(1, total - idx)}`,
      badge: `${attempt.percentage}%`,
    }));
  });

  readonly activeAttemptId = computed(() => this.result()?.id ?? this.visibleAttempts()[0]?.id ?? '');

  readonly currentMaxTime = computed(() => this.currentType() === 'text' ? TEXT_SECONDS : MCQ_SECONDS);
  readonly timerPct = computed(() => Math.round((this.timeLeft() / this.currentMaxTime()) * 100));
  readonly isLastQuestion = computed(() => this.currentIndex() >= this.questions.length - 1);
  readonly progressPct = computed(() =>
    this.questions.length ? Math.round(((this.currentIndex() + 1) / this.questions.length) * 100) : 0
  );

  readonly selectedReviewItem = computed<AssessmentGradedAnswer | null>(() => {
    const r = this.result();
    if (!r?.answers?.length) return null;
    return r.answers[this.selectedReviewIndex()] ?? r.answers[0];
  });

  /** Distinct weak skills extracted from missed assessment answers (zero extra AI tokens). */
  readonly detectedWeakTopics = computed<string[]>(() => {
    const attempt = this.result();
    if (!attempt?.answers?.length) return [];
    const missed = attempt.answers
      .filter(ans => !ans.isCorrect || ans.score < 7)
      .map(ans => (ans.targetSkill || '').trim())
      .filter(Boolean);
    return Array.from(new Set(missed)).slice(0, 6);
  });

  /** Navigates from Core Analysis Assessment Scorecard into a pre-filled 4-Week Prep Plan builder. */
  launchTargetedPrepPlan(): void {
    const queryParams: Record<string, string> = { fromAssessment: '1' };
    if (this.resumeId) queryParams['resumeId'] = this.resumeId;
    const cleanRole = (this.targetRole ?? '').trim();
    if (cleanRole && !/^resume analysis report$/i.test(cleanRole)) {
      queryParams['targetRole'] = cleanRole;
    }
    const weakTopics = this.detectedWeakTopics();
    if (weakTopics.length > 0) queryParams['focusSkills'] = weakTopics.join(', ');
    this.closeModal();
    this.router.navigate(['/prep-plan'], { queryParams });
  }

  /** Navigates high-scoring candidates (>=80%) directly to a Strict Mock Interview challenge. */
  launchStrictMock(): void {
    const queryParams: Record<string, string> = { mode: 'technical', strict: '1' };
    if (this.resumeId) queryParams['resumeId'] = this.resumeId;
    this.closeModal();
    this.router.navigate(['/interview'], { queryParams });
  }

  readonly ringCircumference = 2 * Math.PI * 42;
  readonly ringDash = computed(() => {
    const pct = this.result()?.percentage ?? 0;
    return `${(pct / 100) * this.ringCircumference} ${this.ringCircumference}`;
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['attempts']) {
      this._attemptsSignal.set(Array.isArray(this.attempts) ? [...this.attempts] : []);
    }
    if (changes['visible'] || changes['viewAttempt']) {
      if (this.visible) {
        if (this.viewAttempt) {
          this._clearTimers();
          this.result.set(this.viewAttempt);
          this.selectedReviewIndex.set(0);
          this.phase.set('scorecard');
        } else if (this.questions.length > 0) {
          this._startFreshAssessment();
        }
      } else {
        this._clearTimers();
      }
    }
  }

  ngOnDestroy(): void {
    this._clearTimers();
  }

  // ── Anti-copy & focus tracking ──────────────────────────────────────────────

  @HostListener('document:visibilitychange')
  onVisibilityChange(): void {
    if (!this.visible || this.phase() !== 'active') return;
    if (document.hidden) {
      this.tabSwitches.update(n => n + 1);
    }
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: KeyboardEvent): void {
    if (!this.visible) return;
    if (event.defaultPrevented || (typeof document !== 'undefined' && document.querySelector('mi-alert[open]'))) {
      return;
    }
    if (this.phase() === 'active') {
      // Locked during active assessment — prevent accidental Escape dismiss
      event.preventDefault();
      event.stopPropagation();
    } else if (this.phase() === 'scorecard') {
      this.closeModal();
    }
  }

  blockCopy(event: Event): void {
    if (this.phase() !== 'active') return;
    event.preventDefault();
    this.copyWarning.set(true);
    if (this._copyWarningTimeout) clearTimeout(this._copyWarningTimeout);
    this._copyWarningTimeout = setTimeout(() => this.copyWarning.set(false), 2600);
  }

  // ── Assessment flow ─────────────────────────────────────────────────────────

  private _startFreshAssessment(): void {
    this._clearTimers();
    this.phase.set('active');
    this.currentIndex.set(0);
    this.selectedOptions.set({});
    this.textAnswers.set({});
    this.tabSwitches.set(0);
    this.copyWarning.set(false);
    this.confirmExit.set(false);
    this.submitError.set(null);
    this.result.set(null);
    this.selectedReviewIndex.set(0);
    this._startedAtMs = Date.now();
    this._startQuestionTimer();
  }

  private _startQuestionTimer(): void {
    this._clearTimers();
    const limit = this.currentMaxTime();
    this.timeLeft.set(limit);
    this._questionTimer = setInterval(() => {
      const next = this.timeLeft() - 1;
      if (next <= 0) {
        this._clearTimers();
        this.timeLeft.set(0);
        // Strict timer: auto-advance or submit on timeout
        if (this.isLastQuestion()) {
          this.submitAssessment();
        } else {
          this.nextQuestion();
        }
        return;
      }
      this.timeLeft.set(next);
    }, 1000);
  }

  private _clearTimers(): void {
    if (this._questionTimer) {
      clearInterval(this._questionTimer);
      this._questionTimer = null;
    }
    if (this._copyWarningTimeout) {
      clearTimeout(this._copyWarningTimeout);
      this._copyWarningTimeout = null;
    }
  }

  isOptionSelected(optionIndex: number): boolean {
    const list = this.selectedOptions()[this.currentIndex()] ?? [];
    return list.includes(optionIndex);
  }

  onRadioSelect(event: CustomEvent<{ value: string; option: MiRadioOption }>): void {
    const idx = Number(event?.detail?.value);
    if (!Number.isInteger(idx) || idx < 0) return;
    this.selectedOptions.update(map => ({ ...map, [this.currentIndex()]: [idx] }));
  }

  setCheckboxOption(optionIndex: number, checked: boolean): void {
    const qIdx = this.currentIndex();
    this.selectedOptions.update(map => {
      const cur = map[qIdx] ?? [];
      const next = checked
        ? Array.from(new Set([...cur, optionIndex])).sort((a, b) => a - b)
        : cur.filter(i => i !== optionIndex);
      return { ...map, [qIdx]: next };
    });
  }

  onAttemptTabChange(event: CustomEvent<{ value: string; tab: MiTabItem }>): void {
    const id = event?.detail?.value;
    if (!id) return;
    const found = this.visibleAttempts().find(a => a.id === id);
    if (found) {
      this.result.set(found);
      this.selectedReviewIndex.set(0);
    }
  }

  /** True when a guest has used their free assessment attempt and retaking requires logging in. */
  get isRetakeLocked(): boolean {
    return !this.isAuthenticated && (this.retakeRequiresLogin || this.totalRecordedAttempts() > 0);
  }

  retakeFromScorecard(): void {
    if (!this.questions.length) return;
    if (this.isRetakeLocked) {
      this.guestRetakeBlocked.emit();
      return;
    }
    this._startFreshAssessment();
  }

  /** Selects a review question while keeping the compact mobile pill bar and detail visible together. */
  selectReviewQuestion(index: number): void {
    this.selectedReviewIndex.set(index);
    if (typeof window !== 'undefined' && window.innerWidth <= 820) {
      requestAnimationFrame(() => {
        this.hostRef.nativeElement.querySelector('.am-q-nav')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  }

  /** Clear human-readable status pill replacing confusing 10/10 vs 7/10 numeric labels. */
  answerStatusLabel(ans: AssessmentGradedAnswer): string {
    if (ans.questionType === 'text') {
      return ans.isCorrect ? `Passed (${ans.score}/10)` : `Review (${ans.score}/10)`;
    }
    if (ans.isCorrect) return 'Correct';
    if (ans.questionType === 'multi' && ans.score > 0) {
      const totalRight = ans.correctOptionIndices?.length ?? 2;
      const hits = (ans.selectedOptionIndices ?? []).filter(i => ans.correctOptionIndices?.includes(i)).length;
      return `Partial (${hits}/${totalRight})`;
    }
    return 'Incorrect';
  }

  answerStatusTone(ans: AssessmentGradedAnswer): 'ok' | 'mid' | 'wrong' {
    if (ans.isCorrect) return 'ok';
    if (ans.score > 0) return 'mid';
    return 'wrong';
  }

  toggleOption(optionIndex: number): void {
    const qIdx = this.currentIndex();
    if (this.currentType() === 'single') {
      this.selectedOptions.update(map => ({ ...map, [qIdx]: [optionIndex] }));
      return;
    }
    this.selectedOptions.update(map => {
      const cur = map[qIdx] ?? [];
      const next = cur.includes(optionIndex)
        ? cur.filter(i => i !== optionIndex)
        : [...cur, optionIndex].sort((a, b) => a - b);
      return { ...map, [qIdx]: next };
    });
  }

  currentTextAnswer(): string {
    return this.textAnswers()[this.currentIndex()] ?? '';
  }

  updateTextAnswer(val: string): void {
    const qIdx = this.currentIndex();
    this.textAnswers.update(map => ({ ...map, [qIdx]: val }));
  }

  hasCurrentAnswer(): boolean {
    const qIdx = this.currentIndex();
    if (this.currentType() === 'text') {
      return (this.textAnswers()[qIdx] ?? '').trim().length > 0;
    }
    return (this.selectedOptions()[qIdx]?.length ?? 0) > 0;
  }

  nextQuestion(): void {
    if (this.isLastQuestion()) {
      this.submitAssessment();
      return;
    }
    this.currentIndex.update(i => i + 1);
    this._startQuestionTimer();
  }

  requestEarlyExit(): void {
    this.confirmExit.set(true);
  }

  cancelEarlyExit(): void {
    this.confirmExit.set(false);
  }

  submitAssessment(): void {
    this._clearTimers();
    this.confirmExit.set(false);
    this.submitError.set(null);

    const durationSeconds = Math.max(1, Math.round((Date.now() - this._startedAtMs) / 1000));
    this.totalDurationSeconds.set(durationSeconds);

    const answers: AssessmentAnswerInput[] = this.questions.map((_, idx) => ({
      questionIndex: idx,
      selectedOptionIndices: this.selectedOptions()[idx] ?? [],
      textAnswer: (this.textAnswers()[idx] ?? '').trim(),
    }));

    if (!this.isAuthenticated) {
      // Guest fallback: grade MCQs locally so guests still see a clean split scorecard
      const localAttempt = this._gradeLocallyForGuest(answers, durationSeconds);
      this._attemptsSignal.update(list => [localAttempt, ...list.filter(a => a.id !== localAttempt.id)]);
      this.result.set(localAttempt);
      this.selectedReviewIndex.set(0);
      this.phase.set('scorecard');
      this.completed.emit(localAttempt);
      return;
    }

    this.phase.set('submitting');
    this.api.submitAssessment({
      resumeId: this.resumeId,
      chatSessionId: this.chatSessionId,
      questionSetId: this.questionSetId,
      questions: this.questions,
      answers,
      durationSeconds,
      tabSwitches: this.tabSwitches(),
    }).subscribe({
      next: (attempt) => {
        this._attemptsSignal.update(list => [attempt, ...list.filter(a => a.id !== attempt.id)]);
        this.result.set(attempt);
        this.selectedReviewIndex.set(0);
        this.phase.set('scorecard');
        this.completed.emit(attempt);
      },
      error: (err) => {
        this.submitError.set(err?.error?.message ?? 'Could not save assessment right now. Showing local results.');
        const fallback = this._gradeLocallyForGuest(answers, durationSeconds);
        this._attemptsSignal.update(list => [fallback, ...list.filter(a => a.id !== fallback.id)]);
        this.result.set(fallback);
        this.selectedReviewIndex.set(0);
        this.phase.set('scorecard');
      },
    });
  }

  private _gradeLocallyForGuest(answers: AssessmentAnswerInput[], durationSeconds: number): AssessmentAttempt {
    const graded: AssessmentGradedAnswer[] = this.questions.map((q, idx) => {
      const input = answers[idx];
      const options = q.options ?? [];
      const rawType = (q.questionType || '').toLowerCase();
      const qType: 'single' | 'multi' | 'text' =
        rawType === 'text' || options.length === 0 ? 'text' : rawType === 'multi' ? 'multi' : 'single';
      const correctIndices = q.correctOptionIndices?.length
        ? [...q.correctOptionIndices].sort((a, b) => a - b)
        : (q.correctOptionIndex != null && q.correctOptionIndex >= 0 ? [q.correctOptionIndex] : []);
      const selected = [...(input?.selectedOptionIndices ?? [])].sort((a, b) => a - b);
      const criteria = Array.isArray(q.evaluationCriteria) ? q.evaluationCriteria : (q.expectedKeyPoints ?? []);

      let score = 0;
      let isCorrect = false;
      let feedback = '';
      if (qType === 'text') {
        const hasText = !!(input?.textAnswer?.trim());
        score = hasText ? 7 : 0;
        isCorrect = hasText;
        feedback = hasText
          ? 'Sign in to unlock full AI rubric grading and persisted attempt history for written answers.'
          : 'No written response submitted.';
      } else if (selected.length === 0) {
        feedback = 'No option selected before time expired.';
      } else if (qType === 'multi') {
        const exact = selected.length === correctIndices.length && selected.every((v, i) => v === correctIndices[i]);
        const hits = selected.filter(v => correctIndices.includes(v)).length;
        const wrong = selected.filter(v => !correctIndices.includes(v)).length;
        if (exact) { score = 10; isCorrect = true; feedback = 'All correct options selected.'; }
        else if (hits > 0 && wrong === 0) { score = 5; feedback = `Partially correct (${hits}/${correctIndices.length} right).`; }
        else { feedback = 'Incorrect selection — review the criteria below.'; }
      } else {
        isCorrect = selected.length === 1 && correctIndices.length > 0 && selected[0] === correctIndices[0];
        score = isCorrect ? 10 : 0;
        feedback = isCorrect ? 'Correct — strong production judgment.' : 'Not quite — review the resume evidence & criteria.';
      }

      return {
        questionIndex: idx,
        questionType: qType,
        question: q.questionText || q.question,
        targetSkill: q.targetSkill || q.category,
        difficulty: q.difficulty || 'medium',
        sourceClaim: q.sourceClaim,
        evaluationCriteria: criteria,
        options,
        selectedOptionIndices: selected,
        correctOptionIndices: correctIndices,
        answer: qType === 'text' ? (input?.textAnswer ?? '') : selected.map(i => options[i]).filter(Boolean).join(' | '),
        textAnswer: input?.textAnswer ?? '',
        isCorrect,
        score,
        feedback,
        improvedAnswer: qType === 'text'
          ? (criteria.length ? `Key criteria: ${criteria.join('; ')}` : '')
          : correctIndices.map(i => options[i]).filter(Boolean).join(' | '),
      };
    });

    const totalQuestions = graded.length;
    const correctCount = graded.filter(g => g.isCorrect).length;
    const avgScore = totalQuestions > 0
      ? Math.round((graded.reduce((sum, g) => sum + g.score, 0) / totalQuestions) * 10) / 10
      : 0;

    return {
      id: `local-${Date.now()}`,
      resumeId: this.resumeId,
      avgScore,
      percentage: Math.round(avgScore * 10),
      correctCount,
      totalQuestions,
      durationSeconds,
      tabSwitches: this.tabSwitches(),
      completedAt: new Date().toISOString(),
      answers: graded,
    };
  }

  closeModal(): void {
    this._clearTimers();
    this.closed.emit();
  }

  formatDuration(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m > 0 ? `${m}m ${s.toString().padStart(2, '0')}s` : `${s}s`;
  }

  optionLetter(idx: number): string {
    return String.fromCharCode(65 + idx);
  }

  scoreBand(pct: number): 'high' | 'mid' | 'low' {
    if (pct >= 75) return 'high';
    if (pct >= 50) return 'mid';
    return 'low';
  }
}
