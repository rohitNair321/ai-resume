import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService } from 'src/app/core/services/chat-api.service';

type FeedbackRating = 'parsingAccuracyRating' | 'questionRelevanceRating' | 'overallSatisfaction';

@Component({
  selector: 'app-feedback-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './feedback-modal.component.html',
  styleUrls: ['./feedback-modal.component.scss'],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [style({ opacity: 0 }), animate('200ms ease-out', style({ opacity: 1 }))]),
      transition(':leave', [animate('150ms ease-in', style({ opacity: 0 }))]),
    ]),
    trigger('slideUp', [
      transition(':enter', [style({ opacity: 0, transform: 'translateY(24px) scale(.98)' }), animate('250ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' }))]),
      transition(':leave', [animate('160ms ease-in', style({ opacity: 0, transform: 'translateY(12px)' }))]),
    ]),
  ],
})
export class FeedbackModalComponent {
  private readonly api = inject(ChatApiService);

  @Input() visible = false;
  @Input() cacheKey = 'prepai_feedback_submitted';
  @Input() guestSession = false;
  @Output() closed = new EventEmitter<void>();

  readonly parsingAccuracyRating = signal(0);
  readonly questionRelevanceRating = signal(0);
  readonly overallSatisfaction = signal(0);
  readonly frictionComments = signal('');
  readonly targetMissingFeatures = signal('');
  readonly isSubmitting = signal(false);
  readonly isThankYou = signal(false);
  readonly submitError = signal('');

  setRating(field: FeedbackRating, value: number): void {
    if (Number.isInteger(value) && value >= 1 && value <= 5) this[field].set(value);
  }

  ratingValue(field: FeedbackRating): number {
    return this[field]();
  }

  submit(): void {
    if (this.isSubmitting() || !this.parsingAccuracyRating() || !this.questionRelevanceRating() || !this.overallSatisfaction()) return;
    this.isSubmitting.set(true);
    this.submitError.set('');
    this.api.submitFeedback({
      parsingAccuracyRating: this.parsingAccuracyRating(),
      questionRelevanceRating: this.questionRelevanceRating(),
      overallSatisfaction: this.overallSatisfaction(),
      frictionComments: this.frictionComments().trim(),
      targetMissingFeatures: this.targetMissingFeatures().trim(),
      page: typeof location !== 'undefined' ? location.pathname : undefined,
    }).subscribe({
      next: () => {
        this._markSubmitted();
        this.isThankYou.set(true);
        setTimeout(() => {
          this.isSubmitting.set(false);
          this.closed.emit();
        }, 1600);
      },
      error: () => {
        this.isSubmitting.set(false);
        this.submitError.set('Feedback could not be sent right now. Please try again.');
      },
    });
  }

  dismiss(): void {
    this._markSubmitted();
    this.closed.emit();
  }

  private _markSubmitted(): void {
    try {
      const storage = this.guestSession ? sessionStorage : localStorage;
      storage.setItem(this.cacheKey, '1');
    } catch { /* Storage may be disabled; the parent still prevents repeat prompts in memory. */ }
  }
}
