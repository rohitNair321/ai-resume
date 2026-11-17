import {
  Component,
  Input,
  Output,
  EventEmitter,
  signal,
  computed,
  OnChanges,
  SimpleChanges,
  inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import {
  GapAnalysisData,
  GapPracticeSessionData,
  GapPracticeQuestion,
  GapAnswerResult,
} from 'src/app/core/services/chat-api.service';
import { ChatApiService } from 'src/app/core/services/chat-api.service';

type PracticePhase = 'loading' | 'question' | 'feedback' | 'complete';

interface AnswerRecord {
  questionIndex: number;
  question: string;
  skill: string;
  answer: string;
  score: number;
  feedback: string;
  improvedAnswer?: string;
}

@Component({
  selector: 'app-gap-practice',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './gap-practice.component.html',
  styleUrls: ['./gap-practice.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(12px)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
    trigger('slideIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateX(20px)' }),
        animate('240ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class GapPracticeComponent implements OnChanges {
  /** Full gap analysis with nested practiceSession */
  @Input() gapAnalysis: GapAnalysisData | null = null;
  /** Pre-fetched session — overrides gapAnalysis.practiceSession if provided */
  @Input() practiceSession: GapPracticeSessionData | null = null;

  @Output() practiceComplete = new EventEmitter<{ avgScore: number }>();

  private readonly api = inject(ChatApiService);

  // ── State ───────────────────────────────────────────────────────────────────

  readonly phase            = signal<PracticePhase>('loading');
  readonly currentIndex     = signal<number>(0);
  readonly answerText       = signal<string>('');
  readonly isSubmitting     = signal<boolean>(false);
  readonly isStarting       = signal<boolean>(false);
  readonly answers          = signal<AnswerRecord[]>([]);
  readonly currentFeedback  = signal<AnswerRecord | null>(null);
  readonly errorMsg         = signal<string | null>(null);

  // Internal reactive session wrapper
  private _session = signal<GapPracticeSessionData | null>(null);
  private _gapData = signal<GapAnalysisData | null>(null);

  readonly questions = computed<GapPracticeQuestion[]>(() =>
    this._session()?.questions ?? []
  );

  readonly totalQuestions = computed<number>(() => this.questions().length);

  readonly currentQuestion = computed<GapPracticeQuestion | null>(() =>
    this.questions()[this.currentIndex()] ?? null
  );

  readonly progressPct = computed<number>(() => {
    const total = this.totalQuestions();
    if (!total) return 0;
    return Math.round((this.answers().length / total) * 100);
  });

  readonly avgScore = computed<number>(() => {
    const list = this.answers();
    if (!list.length) return 0;
    return Math.round((list.reduce((s, a) => s + a.score, 0) / list.length) * 10) / 10;
  });

  readonly sessionId = computed<string | null>(() => this._session()?.id ?? null);

  readonly canSubmit = computed<boolean>(() =>
    !!this.answerText().trim() && !this.isSubmitting()
  );

  readonly scoreColor = computed<string>(() => {
    const s = this.avgScore();
    if (s >= 8) return 'var(--color-success, #22c55e)';
    if (s >= 5) return 'var(--color-warning, #f59e0b)';
    return 'var(--color-danger, #ef4444)';
  });

  // ── Lifecycle ───────────────────────────────────────────────────────────────

  ngOnChanges(changes: SimpleChanges): void {
    if ('gapAnalysis' in changes) {
      this._gapData.set(changes['gapAnalysis'].currentValue);
    }

    if ('practiceSession' in changes && changes['practiceSession'].currentValue) {
      const session = changes['practiceSession'].currentValue as GapPracticeSessionData;
      this._initFromSession(session);
      return;
    }

    // If gapAnalysis has an embedded practiceSession, use it
    const gap     = this._gapData();
    const session = gap?.practiceSession;
    if (session?.id) {
      this._initFromSession(session as GapPracticeSessionData);
    } else if (gap?.id) {
      // No session yet — start one automatically
      this._startSession(gap.id);
    }
  }

  // ── Actions ─────────────────────────────────────────────────────────────────

  submitAnswer(): void {
    const sid = this.sessionId();
    const q   = this.currentQuestion();
    if (!sid || !q || !this.canSubmit()) return;

    this.isSubmitting.set(true);
    this.errorMsg.set(null);

    this.api.submitGapAnswer(sid, this.currentIndex(), this.answerText()).subscribe({
      next: (result: GapAnswerResult) => {
        const record: AnswerRecord = {
          questionIndex: this.currentIndex(),
          question:      q.question,
          skill:         q.skill,
          answer:        this.answerText(),
          score:         result.score,
          feedback:      result.feedback,
          improvedAnswer: result.improvedAnswer,
        };
        this.answers.update(a => [...a, record]);
        this.currentFeedback.set(record);
        this.answerText.set('');
        this.isSubmitting.set(false);
        this.phase.set('feedback');
      },
      error: () => {
        this.errorMsg.set('Failed to evaluate answer. Please try again.');
        this.isSubmitting.set(false);
      },
    });
  }

  nextQuestion(): void {
    const next = this.currentIndex() + 1;
    if (next >= this.totalQuestions()) {
      this.phase.set('complete');
      this.practiceComplete.emit({ avgScore: this.avgScore() });
    } else {
      this.currentIndex.set(next);
      this.currentFeedback.set(null);
      this.phase.set('question');
    }
  }

  skipQuestion(): void {
    this.nextQuestion();
  }

  restart(): void {
    this.currentIndex.set(0);
    this.answers.set([]);
    this.currentFeedback.set(null);
    this.answerText.set('');
    this.phase.set('question');
  }

  onTextareaInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }

  scoreLabel(score: number): string {
    if (score >= 9) return 'Excellent';
    if (score >= 7) return 'Good';
    if (score >= 5) return 'Adequate';
    if (score >= 3) return 'Needs work';
    return 'Poor';
  }

  scoreClass(score: number): string {
    if (score >= 7) return 'score--good';
    if (score >= 5) return 'score--ok';
    return 'score--poor';
  }

  // ── Private ─────────────────────────────────────────────────────────────────

  private _startSession(gapAnalysisId: string): void {
    this.isStarting.set(true);
    this.phase.set('loading');

    this.api.startGapPractice(gapAnalysisId).subscribe({
      next: (session) => {
        this._initFromSession(session);
        this.isStarting.set(false);
      },
      error: () => {
        this.errorMsg.set('Failed to start practice session. Please try again.');
        this.isStarting.set(false);
        this.phase.set('loading');
      },
    });
  }

  private _initFromSession(session: GapPracticeSessionData): void {
    this._session.set(session);

    if (session.status === 'completed') {
      // Restore completed answers
      const restored: AnswerRecord[] = session.answers.map((a, i) => ({
        questionIndex: i,
        question:      session.questions[i]?.question ?? a.question,
        skill:         a.skill,
        answer:        a.answer,
        score:         a.score,
        feedback:      a.feedback,
        improvedAnswer: a.improvedAnswer,
      }));
      this.answers.set(restored);
      this.phase.set('complete');
    } else if (session.completedCount > 0 && session.completedCount < session.questions.length) {
      // Resume in-progress session
      this.currentIndex.set(session.completedCount);
      this.phase.set('question');
    } else {
      this.phase.set('question');
    }
  }
}
