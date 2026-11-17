import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  HostListener,
  Input,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';

/** Interval in ms between cards during auto-play.  2200 = medium speed. */
const AUTO_PLAY_INTERVAL = 2200;

// ── Types ─────────────────────────────────────────────────────────────────────

export type VisualType =
  | 'upload'
  | 'parse'
  | 'extract'
  | 'match'
  | 'questions'
  | 'roadmap'
  | 'results';

export interface WorkflowStage {
  id: number;
  step: string;
  title: string;
  icon: string;
  description: string;
  tags: string[];
  visualType: VisualType;
}

// ── Stage data ────────────────────────────────────────────────────────────────

export const STAGE_DATA: WorkflowStage[] = [
  {
    id: 1,
    step: 'Step 01',
    icon: '📄',
    title: 'Resume received',
    description: 'Drop your PDF or DOCX. Up to 5 MB. Your file goes directly to your private account — no third-party storage, no sharing.',
    tags: ['PDF & DOCX', 'Private to you', '5 MB max'],
    visualType: 'upload',
  },
  {
    id: 2,
    step: 'Step 02',
    icon: '🔍',
    title: 'Every section read',
    description: 'The document is parsed carefully — section by section, preserving column order and layout. Even scanned or image-heavy resumes are handled.',
    tags: ['Section detection', 'Layout-aware', 'Scanned pages'],
    visualType: 'parse',
  },
  {
    id: 3,
    step: 'Step 03',
    icon: '🧬',
    title: 'Profile structured',
    description: 'Skills, experience, education, seniority and contact details are extracted and organised into a clean structured profile.',
    tags: ['Skills mapped', 'Experience read', 'Contact extracted'],
    visualType: 'extract',
  },
  {
    id: 4,
    step: 'Step 04',
    icon: '🎯',
    title: 'Matched to the role',
    description: 'Your profile is compared to the job description. You get a match score, a list of strengths, and the gaps you need to close.',
    tags: ['Match score', 'Strengths identified', 'Gaps flagged'],
    visualType: 'match',
  },
  {
    id: 5,
    step: 'Step 05',
    icon: '❓',
    title: '20 questions written for you',
    description: 'Interview questions are generated from your actual profile — not a generic template. Each includes a difficulty level and expected answer guide.',
    tags: ['20 questions', 'Tailored to you', 'Answer guide'],
    visualType: 'questions',
  },
  {
    id: 6,
    step: 'Step 06',
    icon: '🗺️',
    title: 'Learning plan built',
    description: 'For each skill gap, a week-by-week plan is created — with free resources, a mini-project to prove the skill, and interview prep for it.',
    tags: ['Week-by-week plan', 'Free resources', 'Gap-focused'],
    visualType: 'roadmap',
  },
  {
    id: 7,
    step: 'Step 07',
    icon: '🚀',
    title: "You're ready",
    description: 'Everything in one place — tailored resume, cover letter, ATS score, mock interviews, job search, and your prep roadmap.',
    tags: ['All-in-one', 'Export ready', 'Revisit anytime'],
    visualType: 'results',
  },
];

// ── Component ─────────────────────────────────────────────────────────────────

@Component({
  selector: 'app-workflow-animation',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './workflow-animation.component.html',
  styleUrl: './workflow-animation.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkflowAnimationComponent implements OnInit, OnDestroy {
  private cdr = inject(ChangeDetectorRef);

  /** When true the animation starts automatically on init (used by the FAB modal). */
  @Input() autoStart = false;

  /** ms between cards during auto-play. Default medium speed; the first-time
   *  onboarding walkthrough passes a slower value so users can read each card. */
  @Input() autoPlayInterval = AUTO_PLAY_INTERVAL;

  readonly STAGES = STAGE_DATA;
  readonly totalCards = STAGE_DATA.length;

  // ── State signals ──────────────────────────────────────────────────────────

  readonly currentIndex = signal(0);
  readonly isAnimating = signal(false);
  readonly isTransitioning = signal(false);
  readonly hasStarted = signal(false);
  readonly isComplete = signal(false);
  readonly prefersReduced = signal(false);

  // ── Computed ───────────────────────────────────────────────────────────────

  readonly currentStage = computed(() => STAGE_DATA[this.currentIndex()]);
  readonly progress = computed(() =>
    Math.round(((this.currentIndex() + 1) / this.totalCards) * 100)
  );

  readonly cardClasses = computed(() => {
    const cur = this.currentIndex();
    return STAGE_DATA.map((_, i) => {
      if (i === cur) return 'active';
      if (i === cur + 1) return 'behind-1';
      if (i === cur + 2) return 'behind-2';
      if (i === cur + 3) return 'behind-3';
      if (i < cur) return 'exiting';
      return 'entering';
    });
  });

  private autoTimer: ReturnType<typeof setInterval> | null = null;

  // ── Touch support ──────────────────────────────────────────────────────────

  private touchStartX = 0;

  onTouchStart(e: TouchEvent): void {
    this.touchStartX = e.touches[0].clientX;
  }

  onTouchEnd(e: TouchEvent): void {
    const diff = this.touchStartX - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 48) {
      diff > 0 ? this.nextCard() : this.prevCard();
    }
  }

  // ── Keyboard support ───────────────────────────────────────────────────────

  @HostListener('keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if (e.key === 'ArrowRight') this.nextCard();
    if (e.key === 'ArrowLeft') this.prevCard();
  }

  // ── Lifecycle ──────────────────────────────────────────────────────────────

  ngOnInit(): void {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.prefersReduced.set(mq.matches);
    mq.addEventListener('change', e => {
      this.prefersReduced.set(e.matches);
      this.cdr.markForCheck();
    });
    if (this.autoStart) this.startAnimation();
  }

  ngOnDestroy(): void {
    this._clearTimer();
  }

  // ── Actions ────────────────────────────────────────────────────────────────

  startAnimation(): void {
    if (this.isAnimating()) return;
    this.hasStarted.set(true);
    this.isAnimating.set(true);
    this.isComplete.set(false);
    this.currentIndex.set(0);
    this.cdr.markForCheck();

    if (this.prefersReduced()) {
      this.currentIndex.set(this.totalCards - 1);
      this._finishAnimation();
      return;
    }

    this.autoTimer = setInterval(() => {
      const next = this.currentIndex() + 1;
      if (next >= this.totalCards) {
        this._finishAnimation();
      } else {
        this.currentIndex.set(next);
        this.cdr.markForCheck();
      }
    }, this.autoPlayInterval);
  }

  nextCard(): void {
    if (this.isTransitioning()) return;
    if (this.currentIndex() >= this.totalCards - 1) return;
    this._clearTimer();
    this.isAnimating.set(false);
    this._transition(() => {
      this.currentIndex.update(n => n + 1);
    });
  }

  prevCard(): void {
    if (this.isTransitioning()) return;
    if (this.currentIndex() <= 0) return;
    this._clearTimer();
    this.isAnimating.set(false);
    this._transition(() => {
      this.currentIndex.update(n => n - 1);
    });
  }

  jumpToCard(index: number): void {
    if (this.isTransitioning()) return;
    this._clearTimer();
    this.isAnimating.set(false);
    this.isComplete.set(false);
    this._transition(() => {
      this.currentIndex.set(index);
    });
  }

  replay(): void {
    this.isComplete.set(false);
    this.currentIndex.set(0);
    this.hasStarted.set(false);
    this.cdr.markForCheck();
  }

  cardClass(index: number): string {
    return this.cardClasses()[index] ?? 'entering';
  }

  isCardActive(index: number): boolean {
    return this.currentIndex() === index;
  }

  // ── Private ────────────────────────────────────────────────────────────────

  private _finishAnimation(): void {
    this._clearTimer();
    this.isAnimating.set(false);
    this.isComplete.set(true);
    this.cdr.markForCheck();
  }

  private _clearTimer(): void {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
  }

  private _transition(fn: () => void): void {
    this.isTransitioning.set(true);
    fn();
    this.cdr.markForCheck();
    setTimeout(() => {
      this.isTransitioning.set(false);
      this.cdr.markForCheck();
    }, 720);
  }
}
