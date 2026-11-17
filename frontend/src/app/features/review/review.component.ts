import {
  Component, ChangeDetectionStrategy, Injector, OnInit,
  signal, computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

interface ReviewItem {
  question: string;
  skill: string | null;
  lastScore: number;
  lastAttemptedAt: string;
  daysAgo: number;
  lastFeedback: string | null;
  source: string;
}
interface ReviewQueue {
  days: number;
  threshold: number;
  dueCount: number;
  upcomingCount: number;
  items: ReviewItem[];
}
/** Per-card UI state for the re-attempt flow. */
interface CardState {
  answer: string;
  submitting: boolean;
  result: { score: number; feedback: string; improvedAnswer: string | null; mastered: boolean } | null;
}

const DAY_OPTIONS = [1, 3, 7, 14];

@Component({
  selector: 'app-review',
  standalone: true,
  imports: [CommonModule, FormsModule, AuthRequiredComponent],
  templateUrl: './review.component.html',
  styleUrls: ['./review.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('260ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class ReviewComponent extends CommonApp implements OnInit {
  readonly DAY_OPTIONS = DAY_OPTIONS;

  readonly days      = signal(3);
  readonly queue     = signal<ReviewQueue | null>(null);
  readonly isLoading = signal(false);
  readonly error     = signal<string | null>(null);

  /** question → card state */
  readonly cards      = signal<Record<string, CardState>>({});
  readonly expandedKey = signal<string | null>(null);
  /** questions the user just mastered this session — hidden from the list */
  readonly mastered   = signal<Set<string>>(new Set());

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  readonly visibleItems = computed(() => {
    const done = this.mastered();
    return (this.queue()?.items ?? []).filter(i => !done.has(i.question));
  });

  constructor(override injector: Injector) { super(injector); }

  ngOnInit() {
    if (this.isAuthenticated()) this._load();
  }

  setDays(d: number) {
    if (d === this.days()) return;
    this.days.set(d);
    this._load();
  }

  private _load() {
    this.isLoading.set(true);
    this.error.set(null);
    this.mastered.set(new Set());
    this.expandedKey.set(null);
    this.aiChatService.getReviewQueue(this.days()).subscribe({
      next: (data: ReviewQueue) => {
        this.queue.set(data);
        const map: Record<string, CardState> = {};
        for (const it of data.items) map[it.question] = { answer: '', submitting: false, result: null };
        this.cards.set(map);
        this.isLoading.set(false);
      },
      error: (err: any) => {
        this.error.set(err?.error?.message ?? 'Failed to load your review queue.');
        this.isLoading.set(false);
      },
    });
  }

  reload() { this._load(); }

  toggle(question: string) {
    this.expandedKey.set(this.expandedKey() === question ? null : question);
  }

  updateAnswer(question: string, value: string) {
    this.cards.update(c => ({ ...c, [question]: { ...c[question], answer: value } }));
  }

  submit(item: ReviewItem) {
    const state = this.cards()[item.question];
    if (!state || !state.answer.trim() || state.submitting) return;

    this.cards.update(c => ({ ...c, [item.question]: { ...c[item.question], submitting: true } }));

    this.aiChatService.submitReviewAttempt(item.question, item.skill, state.answer.trim()).subscribe({
      next: (data: any) => {
        this.cards.update(c => ({
          ...c,
          [item.question]: { ...c[item.question], submitting: false, result: data },
        }));
        if (data?.mastered) {
          // Mastered → fade it out of the due list after a short beat.
          setTimeout(() => {
            this.mastered.update(s => new Set(s).add(item.question));
            if (this.expandedKey() === item.question) this.expandedKey.set(null);
          }, 2200);
        }
      },
      error: (err: any) => {
        this.cards.update(c => ({ ...c, [item.question]: { ...c[item.question], submitting: false } }));
        this.error.set(err?.error?.message ?? 'Could not evaluate your answer.');
      },
    });
  }

  cardState(question: string): CardState {
    return this.cards()[question] ?? { answer: '', submitting: false, result: null };
  }

  scoreClass(score: number): string {
    if (score >= 7.5) return 'score--high';
    if (score >= 5)   return 'score--mid';
    return 'score--low';
  }

  sourceLabel(source: string): string {
    return source === 'gap' ? 'Gap practice' : source === 'mock' ? 'Mock interview' : 'Review';
  }

  goPractice() { this.router.navigate(['/interview']); }
}

export default ReviewComponent;
