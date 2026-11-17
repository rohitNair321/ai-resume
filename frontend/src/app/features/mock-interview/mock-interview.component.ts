import {
  Component, ChangeDetectionStrategy, Injector, OnInit, OnDestroy,
  signal, computed, effect,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { CommonApp } from 'src/app/core/services/common';
import { VoiceService } from 'src/app/core/services/voice.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';
import { CodeEditorComponent } from 'src/app/shared/components/code-editor/code-editor.component';
import { CodeReview } from 'src/app/core/services/chat-api.service';
import { trigger, transition, style, animate } from '@angular/animations';

type Mode = 'technical' | 'behavioral' | 'system-design';
type Phase = 'setup' | 'question' | 'feedback' | 'scorecard';

interface Question {
  id: number;
  category?: string;
  question: string;
  difficulty?: string;
  type?: string;
  followUp?: string;
  expectedKeyPoints?: string[];
}

interface AnswerRecord {
  questionIndex: number;
  question: string;
  answer: string;
  score: number;
  feedback: string;
  improvements: string[];
  improvedAnswer: string;
}

const TIMER_OPTIONS = [
  { label: '45 s', seconds: 45 },
  { label: '2 min', seconds: 120 },
  { label: '5 min', seconds: 300 },
  { label: 'No limit', seconds: 0 },
];

const MODES: { id: Mode; label: string; icon: string; desc: string }[] = [
  { id: 'technical',     label: 'Technical',     icon: 'code',         desc: 'Data structures, algorithms, system concepts' },
  { id: 'behavioral',    label: 'Behavioural',   icon: 'psychology',   desc: 'STAR method, teamwork, leadership' },
  { id: 'system-design', label: 'System Design', icon: 'hub',          desc: 'Architecture, scalability, trade-offs' },
];

@Component({
  selector: 'app-mock-interview',
  standalone: true,
  imports: [CommonModule, FormsModule, AuthRequiredComponent, CodeEditorComponent],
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
  readonly voice          = inject(VoiceService);
  // private readonly route  = inject(ActivatedRoute);

  // ── Setup options (exposed to template) ──────────────────────────────────
  readonly modes       = MODES;
  readonly timerOptions = TIMER_OPTIONS;

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  // ── Signals ───────────────────────────────────────────────────────────────
  readonly phase          = signal<Phase>('setup');
  readonly selectedMode   = signal<Mode>('technical');
  readonly selectedTimer  = signal(120);           // seconds; 0 = unlimited
  readonly isLoading      = signal(false);
  readonly isSubmitting   = signal(false);
  readonly error          = signal<string | null>(null);

  // Voice (Phase 14.1) — TTS + ASR via VoiceService
  readonly voiceMode      = signal(false);   // hands-free: speak question → auto-listen

  // Coding pane (Phase 14.2)
  readonly codeLanguages  = ['javascript', 'typescript', 'python', 'java', 'csharp', 'cpp', 'go', 'rust', 'sql'];
  readonly codeLanguage   = signal('javascript');
  readonly codeReview     = signal<CodeReview | null>(null);
  readonly isReviewing    = signal(false);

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
  readonly isCodingQuestion = computed(() => this.currentQuestion()?.type === 'coding');
  readonly questionNumber  = computed(() => this.servedCount() + 1);
  readonly progressPct     = computed(() => {
    const t = this.questions().length;
    return t ? Math.round((this.servedCount() / t) * 100) : 0;
  });
  readonly avgScore        = computed(() => {
    const a = this.answers();
    if (!a.length) return 0;
    return Math.round(a.reduce((s, r) => s + r.score, 0) / a.length * 10) / 10;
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
    // Clear a stale code review whenever the question changes (Phase 14.2).
    effect(() => { this.currentIndex(); this.codeReview.set(null); });
  }

  ngOnInit() {
    const params = this.route.snapshot.queryParams;
    this._resumeId = params['resumeId'] ?? null;
    this._jd       = params['jd']       ?? '';
    const sessionId = params['sessionId'];
    if (sessionId) this._resumeSession(sessionId);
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
        this.answers.set(rawAnswers.filter(a => !a.skipped).map(a => ({
          questionIndex: a.questionIndex,
          question: a.question ?? '',
          answer: a.answer ?? '',
          score: a.score ?? 0,
          feedback: a.feedback ?? '',
          improvements: a.improvements ?? [],
          improvedAnswer: a.improvedAnswer ?? '',
        })));

        const served = new Set<number>(rawAnswers.map(a => a.questionIndex));
        this.servedCount.set(served.size);

        const next = questions.findIndex((_, i) => !served.has(i));
        if (next < 0) { this._finishSession(); return; }   // everything served → wrap up

        this.currentIndex.set(next);
        this.answerText.set('');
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

  /** Manual mic toggle (works in and out of voice mode). */
  toggleVoice() {
    if (this.voice.listening()) this.voice.stopListening();
    else this.voice.startListening(text => this.answerText.set(text));
  }

  /** In voice mode: speak the current question, then auto-open the mic to capture the answer. */
  private _askCurrentQuestion() {
    if (!this.voiceMode()) return;
    const q = this.currentQuestion();
    if (!q?.question) return;
    this.voice.speak(q.question, () => {
      if (this.voiceMode() && this.voice.asrSupported && this.phase() === 'question') {
        this.voice.startListening(text => this.answerText.set(text));
      }
    });
  }

  replayQuestion() { this._askCurrentQuestion(); }

  /** Phase 14.2 — send the code in the editor to the AI code reviewer. */
  reviewCode() {
    const code = this.answerText().trim();
    const q = this.currentQuestion();
    if (!code || !q || this.isReviewing()) return;
    this.isReviewing.set(true);
    this.codeReview.set(null);
    this.error.set(null);
    this.aiChatService.reviewCode(q.question, code, this.codeLanguage()).subscribe({
      next: (r: CodeReview) => { this.codeReview.set(r); this.isReviewing.set(false); },
      error: (err: any) => {
        this.error.set(err?.error?.message ?? 'Code review failed. Please try again.');
        this.isReviewing.set(false);
      },
    });
  }

  ngOnDestroy() { this._clearTimer(); this.voice.stopAll(); }

  // ── Setup ─────────────────────────────────────────────────────────────────

  startSession() {
    if (this.isLoading()) return;
    this.isLoading.set(true);
    this.error.set(null);

    this.http.post<any>(
      `${this.appService.api.interview}/session/start`,
      {
        resumeId:       this._resumeId,
        jobDescription: this._jd || undefined,
        mode:           this.selectedMode(),
      },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        this.sessionId.set(data.sessionId);
        this.questions.set(data.questions ?? []);
        this.currentIndex.set(0);
        this.answerText.set('');
        this.answers.set([]);
        this.servedCount.set(0);
        this.sessionComplete.set(false);
        this.nextIndex.set(null);
        this.adaptNote.set(null);
        this.isLoading.set(false);
        this.phase.set('question');
        this._startTimer();
        this._askCurrentQuestion();
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Failed to start session. Run the pipeline first.');
        this.isLoading.set(false);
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
    this.isSubmitting.set(true);
    this.error.set(null);

    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/answer`,
      { questionIndex: this.currentIndex(), answer },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        const data = res.data ?? res;
        const record: AnswerRecord = {
          questionIndex:  this.currentIndex(),
          question:       this.currentQuestion()?.question ?? '',
          answer,
          score:          data.evaluation?.score        ?? 0,
          feedback:       data.evaluation?.feedback     ?? '',
          improvements:   data.evaluation?.improvements ?? [],
          improvedAnswer: data.evaluation?.improvedAnswer ?? '',
        };
        this.lastFeedback.set(record);
        this.answers.update(a => [...a, record]);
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

  nextQuestion() {
    if (this.sessionComplete() || this.nextIndex() === null) {
      this._finishSession();
      return;
    }
    this.currentIndex.set(this.nextIndex()!);
    this.answerText.set('');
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
        this.answerText.set('');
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
    if (!sid) { this.phase.set('scorecard'); return; }

    this.http.post<any>(
      `${this.appService.api.interview}/session/${sid}/end`,
      {},
      { withCredentials: true },
    ).subscribe({
      next: () => this.phase.set('scorecard'),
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
