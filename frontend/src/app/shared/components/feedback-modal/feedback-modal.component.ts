import { CommonModule } from '@angular/common';
import { Component, EventEmitter, Input, Output, inject, signal, computed } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService } from 'src/app/core/services/chat-api.service';

interface FeedbackPayload {
  rating: number;
  features: string[];
  suggestions: string;
  recommend: 'yes' | 'not-sure' | 'no';
  ts: number;
}

@Component({
  selector: 'app-feedback-modal',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './feedback-modal.component.html',
  styleUrls: ['./feedback-modal.component.scss'],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('200ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('slideUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(32px) scale(0.97)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('180ms ease-in', style({ opacity: 0, transform: 'translateY(16px)' })),
      ]),
    ]),
  ],
})
export class FeedbackModalComponent {
  private readonly api = inject(ChatApiService);

  @Input() visible = false;
  @Output() closed = new EventEmitter<void>();

  readonly step = signal<1 | 2 | 3 | 4>(1);
  readonly rating = signal<number>(0);
  readonly hoveredRating = signal<number>(0);
  readonly selectedFeatures = signal<string[]>([]);
  readonly suggestions = signal<string>('');
  readonly recommend = signal<'yes' | 'not-sure' | 'no' | null>(null);
  readonly isSubmitting = signal<boolean>(false);
  readonly isThankYou = signal<boolean>(false);

  readonly featureOptions = [
    'Resume Analysis',
    'Interview Questions',
    'ATS Score',
    'Job Matching',
    'Resume Builder',
    'Mock Interview',
  ];

  readonly canProceed = computed(() => {
    if (this.step() === 1) return this.rating() > 0;
    if (this.step() === 2) return this.selectedFeatures().length > 0;
    if (this.step() === 3) return true; // suggestions optional
    if (this.step() === 4) return this.recommend() !== null;
    return false;
  });

  setRating(r: number): void {
    this.rating.set(r);
  }

  setHoveredRating(r: number): void {
    this.hoveredRating.set(r);
  }

  clearHoveredRating(): void {
    this.hoveredRating.set(0);
  }

  displayRating(): number {
    return this.hoveredRating() || this.rating();
  }

  toggleFeature(feature: string): void {
    const current = this.selectedFeatures();
    if (current.includes(feature)) {
      this.selectedFeatures.set(current.filter(f => f !== feature));
    } else {
      this.selectedFeatures.set([...current, feature]);
    }
  }

  isFeatureSelected(feature: string): boolean {
    return this.selectedFeatures().includes(feature);
  }

  setRecommend(value: 'yes' | 'not-sure' | 'no'): void {
    this.recommend.set(value);
  }

  nextStep(): void {
    const s = this.step();
    if (s < 4) {
      this.step.set((s + 1) as 1 | 2 | 3 | 4);
    } else {
      this.submit();
    }
  }

  submit(): void {
    if (this.isSubmitting()) return;
    this.isSubmitting.set(true);

    const payload: FeedbackPayload = {
      rating: this.rating(),
      features: this.selectedFeatures(),
      suggestions: this.suggestions(),
      recommend: this.recommend() ?? 'not-sure',
      ts: Date.now(),
    };

    // Persist to the backend (Phase 15.3); also stamp localStorage so we don't re-prompt.
    // Fire-and-forget — the thank-you shows regardless so a network hiccup never blocks the UX.
    this.api.submitFeedback({
      rating: payload.rating,
      features: payload.features,
      suggestions: payload.suggestions,
      recommend: payload.recommend,
      page: typeof location !== 'undefined' ? location.pathname : undefined,
    }).subscribe({ next: () => {}, error: () => {} });

    localStorage.setItem('prepai_feedback_done', JSON.stringify(payload));
    this.isThankYou.set(true);

    setTimeout(() => {
      this.isSubmitting.set(false);
      this.closed.emit();
    }, 2000);
  }

  dismiss(): void {
    localStorage.setItem('prepai_feedback_done', 'dismissed');
    this.closed.emit();
  }

  stepLabel(): string {
    switch (this.step()) {
      case 1: return "How's your experience so far?";
      case 2: return "What's most valuable to you?";
      case 3: return 'Any suggestions?';
      case 4: return 'Would you recommend PrepAI?';
      default: return '';
    }
  }

  nextLabel(): string {
    return this.step() === 4 ? 'Submit' : 'Next';
  }
}
