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
import { trigger, transition, style, animate } from '@angular/animations';
import { GapAnalysisData, BlockingSkill, NiceToHaveSkill } from 'src/app/core/services/chat-api.service';
import { SidebarService } from 'src/app/core/services/sidebar.service';

@Component({
  selector: 'app-gap-analysis',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './gap-analysis.component.html',
  styleUrls: ['./gap-analysis.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(12px)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class GapAnalysisComponent implements OnChanges {
  @Input() gapAnalysis: GapAnalysisData | null = null;
  @Input() isLoading = false;
  /** Emitted when user clicks "Start Practice" */
  @Output() startPractice = new EventEmitter<string>();

  private readonly sidebarService = inject(SidebarService);

  readonly expandedSkill = signal<string | null>(null);

  // ── Computed views ──────────────────────────────────────────────────────────

  readonly blocking = computed<BlockingSkill[]>(() => {
    const gap = this.gapData();
    return gap?.blocking ?? [];
  });

  readonly niceToHave = computed<NiceToHaveSkill[]>(() => {
    const gap = this.gapData();
    return gap?.niceToHave ?? [];
  });

  readonly readinessScore = computed<number>(() => this.gapData()?.readinessScore ?? 0);
  readonly summary         = computed<string>(() => this.gapData()?.summary ?? '');
  readonly hasPractice     = computed<boolean>(() => !!this.gapData()?.practiceSession?.id);
  readonly practiceSessionId = computed<string | null>(() =>
    this.gapData()?.practiceSession?.id ?? null
  );

  readonly scoreColor = computed<string>(() => {
    const s = this.readinessScore();
    if (s >= 70) return 'var(--color-success, #22c55e)';
    if (s >= 40) return 'var(--color-warning, #f59e0b)';
    return 'var(--color-danger, #ef4444)';
  });

  readonly scoreDashOffset = computed<number>(() => {
    // SVG ring: circumference = 2π × 44 ≈ 276.46
    const c = 276.46;
    return c - (this.readinessScore() / 100) * c;
  });

  // Reactive wrapper so computed() tracks the @Input
  private gapData = signal<GapAnalysisData | null>(null);

  ngOnChanges(changes: SimpleChanges): void {
    if ('gapAnalysis' in changes) {
      this.gapData.set(changes['gapAnalysis'].currentValue);
    }
  }

  // ── Interactions ────────────────────────────────────────────────────────────

  toggleSkill(skill: string): void {
    this.expandedSkill.update(v => v === skill ? null : skill);
  }

  onStartPractice(): void {
    const id = this.gapData()?.id;
    if (!id) return;
    this.startPractice.emit(id);
    // Navigate to practice panel
    this.sidebarService.setSubNav('practice');
  }

  onContinuePractice(): void {
    this.sidebarService.setSubNav('practice');
  }

  priorityClass(priority: string): string {
    switch (priority) {
      case 'critical': return 'priority--critical';
      case 'high':     return 'priority--high';
      default:         return 'priority--medium';
    }
  }

  priorityLabel(priority: string): string {
    switch (priority) {
      case 'critical': return 'Must-have';
      case 'high':     return 'High priority';
      default:         return 'Important';
    }
  }
}
