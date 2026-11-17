import { Component, Injector, Input, Output, EventEmitter, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { CommonApp } from 'src/app/core/services/common';
import { InterviewQuestion } from 'src/app/core/services/chat-api.service';
import { trigger, transition, style, animate } from '@angular/animations';

interface QuestionState {
  answer: string;
  isSubmitting: boolean;
  feedback: any | null;
  showFeedback: boolean;
  showHint: boolean;
}

@Component({
  selector: 'app-interview-section',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './interview-section.component.html',
  styleUrls: ['./interview-section.component.scss'],
  animations: [
    trigger('slideDown', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(-8px)' }),
        animate('200ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0, transform: 'translateY(-8px)' })),
      ]),
    ]),
  ],
})
export class InterviewSectionComponent extends CommonApp {

  @Input() isGuest = false;
  @Output() authGateRequested = new EventEmitter<void>();

  @Input() set questions(val: InterviewQuestion[]) {
    this._questions.set(val ?? []);
    // reset state when questions change
    this._state.set(this._buildState(val ?? []));
  }

  get questions() { return this._questions(); }

  readonly GUEST_LIMIT = 3;

  readonly _questions = signal<InterviewQuestion[]>([]);
  readonly _state = signal<QuestionState[]>([]);

  readonly activeIndex = signal<number | null>(null);
  readonly selectedCategory = signal<string>('all');

  readonly difficultyStats = computed(() => {
    const qs = this._questions();
    const easy   = qs.filter(q => q.difficulty === 'easy').length;
    const medium = qs.filter(q => q.difficulty === 'medium').length;
    const hard   = qs.filter(q => q.difficulty === 'hard').length;
    return { easy, medium, hard, total: qs.length };
  });

  readonly categories = computed(() => {
    const cats = this._questions()
      .map(q => q.category ?? '')
      .filter(Boolean);
    return ['all', ...new Set(cats)];
  });

  readonly filteredIndices = computed(() => {
    const cat = this.selectedCategory();
    return this._questions()
      .map((q, i) => ({ q, i }))
      .filter(({ q }) => cat === 'all' || q.category === cat)
      .map(({ i }) => i);
  });

  readonly answeredCount = computed(() =>
    this._state().filter(s => s.showFeedback).length
  );

  readonly totalCount = computed(() => this._questions().length);

  constructor(public override injector: Injector) {
    super(injector);
  }

  openAuthGate(): void {
    this.authGateRequested.emit();
  }

  toggle(index: number): void {
    this.activeIndex.update(i => i === index ? null : index);
  }

  updateAnswer(index: number, value: string): void {
    this._state.update(s => {
      const next = [...s];
      next[index] = { ...next[index], answer: value };
      return next;
    });
  }

  toggleHint(index: number): void {
    this._state.update(s => {
      const next = [...s];
      next[index] = { ...next[index], showHint: !next[index].showHint };
      return next;
    });
  }

  submitAnswer(index: number): void {
    const state = this._state()[index];
    if (!state?.answer?.trim() || state.isSubmitting) return;

    this._setState(index, { isSubmitting: true, feedback: null, showFeedback: false });

    this.aiChatService.evaluateAnswer({
      question: this._questions()[index].question,
      answer: state.answer,
    }).subscribe({
      next: (res: any) => {
        const feedback = res?.data ?? res;
        this._setState(index, { isSubmitting: false, feedback, showFeedback: true });
      },
      error: () => {
        this._setState(index, { isSubmitting: false });
      },
    });
  }

  scoreColor(score: number): string {
    if (score >= 8) return 'score-badge score--high';
    if (score >= 5) return 'score-badge score--mid';
    return 'score-badge score--low';
  }

  difficultyClass(d?: string): string {
    return `q-diff q-diff--${d ?? 'medium'}`;
  }

  wordCount(text: string): number {
    return text.trim().split(/\s+/).length;
  }

  private _buildState(qs: InterviewQuestion[]): QuestionState[] {
    return qs.map(() => ({
      answer: '',
      isSubmitting: false,
      feedback: null,
      showFeedback: false,
      showHint: false,
    }));
  }

  private _setState(index: number, patch: Partial<QuestionState>): void {
    this._state.update(s => {
      const next = [...s];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }
}