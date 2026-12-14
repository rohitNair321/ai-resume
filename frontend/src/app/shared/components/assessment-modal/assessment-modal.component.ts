import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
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
import {
  AssessmentAnswerInput,
  AssessmentAttempt,
  AssessmentGradedAnswer,
  ChatApiService,
  InterviewQuestion,
} from 'src/app/core/services/chat-api.service';

type ModalPhase = 'active' | 'submitting' | 'scorecard';

const MCQ_SECONDS = 45;
const TEXT_SECONDS = 90;

@Component({
  selector: 'app-assessment-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './assessment-modal.component.html',
  styleUrls: ['./assessment-modal.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssessmentModalComponent implements OnChanges, OnDestroy {
  private readonly api = inject(ChatApiService);

  @Input() visible = false;
  @Input() questions: InterviewQuestion[] = [];
  @Input() resumeId: string | null = null;
  @Input() questionSetId: string | null = null;
  @Input() isAuthenticated = false;
  /** When provided, opens directly in Two-Column Split Scorecard replay mode. */
  @Input() viewAttempt: AssessmentAttempt | null = null;

  @Output() closed = new EventEmitter<void>();
  @Output() completed = new EventEmitter<AssessmentAttempt>();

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

  readonly currentMaxTime = computed(() => this.currentType() === 'text' ? TEXT_SECONDS : MCQ_SECONDS);
  readonly timerPct = computed(() => Math.round((this.timeLeft() / this.currentMaxTime()) * 100));
  readonly isLastQuestion = computed(() => this.currentIndex() >= this.questions.length - 1);
  readonly progressPct = computed(() =>
    this.questions.length ? Math.round(((this.currentIndex() + 1) / this.questions.length) * 100) : 0
  );

  readonly selectedReviewItem = computed<AssessmentGradedAnswer | null>(() => {
    const r = this.result();
    if (!r?.answers?.length) return null;
    return r.answers[this.selectedReviewIndex()] ?? r.answers[0] ?? null;
  });

  readonly ringCircumference = 2 * Math.PI * 42;
  readonly ringDash = computed(() => {
    const pct = this.result()?.percentage ?? 0;
    return `${(pct / 100) * this.ringCircumference} ${this.ringCircumference}`;
  });

  ngOnChanges(changes: SimpleChanges): void {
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
      this.result.set(localAttempt);
      this.selectedReviewIndex.set(0);
      this.phase.set('scorecard');
      this.completed.emit(localAttempt);
      return;
    }

    this.phase.set('submitting');
    this.api.submitAssessment({
      resumeId: this.resumeId,
      questionSetId: this.questionSetId,
      questions: this.questions,
      answers,
      durationSeconds,
      tabSwitches: this.tabSwitches(),
    }).subscribe({
      next: (attempt) => {
        this.result.set(attempt);
        this.selectedReviewIndex.set(0);
        this.phase.set('scorecard');
        this.completed.emit(attempt);
      },
      error: (err) => {
        this.submitError.set(err?.error?.message ?? 'Could not save assessment right now. Showing local results.');
        const fallback = this._gradeLocallyForGuest(answers, durationSeconds);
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
