import {
  Component, ChangeDetectionStrategy, Injector, OnInit,
  signal, computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { inject } from '@angular/core';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { ChatService } from 'src/app/core/services/chat.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

type CellStatus = 'have' | 'gap' | 'nice' | 'na';

interface JdCompareJob {
  label: string;
  matchScore: number;
  matchedCount: number;
  missingCount: number;
  summary: string;
}
interface JdCompareSkillRow {
  skill: string;
  statuses: CellStatus[];
  demand: number;
  haveCount: number;
  gapCount: number;
}
interface JdCompareResult {
  resumeId: string;
  resumeName?: string;
  jobs: JdCompareJob[];
  skills: JdCompareSkillRow[];
  avgMatchScore: number;
}

interface JdInput { label: string; text: string; }

/** A past analysis that carries a usable resumeId. */
interface ResumeOption { resumeId: string; label: string; }

@Component({
  selector: 'app-jd-compare',
  standalone: true,
  imports: [CommonModule, FormsModule, AuthRequiredComponent],
  templateUrl: './jd-compare.component.html',
  styleUrls: ['./jd-compare.component.scss'],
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
export class JdCompareComponent extends CommonApp implements OnInit {
  readonly chatService = inject(ChatService);

  readonly MAX_JDS = 5;

  readonly resumeOptions = signal<ResumeOption[]>([]);
  readonly selectedResumeId = signal<string>('');
  readonly jds = signal<JdInput[]>([{ label: '', text: '' }, { label: '', text: '' }]);

  readonly isLoading = signal(false);
  readonly error     = signal<string | null>(null);
  readonly result    = signal<JdCompareResult | null>(null);

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  readonly filledJds = computed(() => this.jds().filter(j => j.text.trim().length > 20));
  readonly canCompare = computed(() =>
    !!this.selectedResumeId() && this.filledJds().length >= 1 && !this.isLoading());

  constructor(override injector: Injector) { super(injector); }

  ngOnInit() {
    if (this.isAuthenticated()) {
      this.chatService.loadSessions().subscribe({
        next: () => this._buildResumeOptions(),
        error: () => this._buildResumeOptions(),
      });
    }
  }

  private _buildResumeOptions() {
    const seen = new Set<string>();
    const opts: ResumeOption[] = [];
    for (const s of this.chatService.chatSessions()) {
      if (!s.resumeId || seen.has(s.resumeId)) continue;
      seen.add(s.resumeId);
      opts.push({ resumeId: s.resumeId, label: s.title || 'Untitled analysis' });
    }
    this.resumeOptions.set(opts);
    if (opts.length && !this.selectedResumeId()) this.selectedResumeId.set(opts[0].resumeId);
  }

  // ── JD input management ────────────────────────────────────────────────────
  addJd() {
    if (this.jds().length >= this.MAX_JDS) return;
    this.jds.update(list => [...list, { label: '', text: '' }]);
  }
  removeJd(index: number) {
    this.jds.update(list => list.length <= 1 ? list : list.filter((_, i) => i !== index));
  }
  updateLabel(index: number, value: string) {
    this.jds.update(list => list.map((j, i) => i === index ? { ...j, label: value } : j));
  }
  updateText(index: number, value: string) {
    this.jds.update(list => list.map((j, i) => i === index ? { ...j, text: value } : j));
  }

  // ── Run comparison ─────────────────────────────────────────────────────────
  compare() {
    if (!this.canCompare()) return;
    const jobs = this.filledJds().map(j => ({
      label: j.label.trim() || undefined,
      jobDescription: j.text.trim(),
    }));
    this.isLoading.set(true);
    this.error.set(null);
    this.result.set(null);

    this.aiChatService.compareJds(this.selectedResumeId(), jobs).subscribe({
      next: (data: JdCompareResult) => { this.result.set(data); this.isLoading.set(false); },
      error: (err: any) => {
        if (err?.status === 402) {
          this.error.set('Multi-JD comparison is a Pro feature. Upgrade to compare job descriptions.');
        } else {
          this.error.set(err?.error?.message ?? 'Comparison failed. Please try again.');
        }
        this.isLoading.set(false);
      },
    });
  }

  reset() { this.result.set(null); this.error.set(null); }

  // ── View helpers ───────────────────────────────────────────────────────────
  scoreClass(score: number): string {
    if (score >= 75) return 'score--high';
    if (score >= 50) return 'score--mid';
    return 'score--low';
  }
  cellClass(status: CellStatus): string { return `cell--${status}`; }
  cellIcon(status: CellStatus): string {
    return status === 'have' ? 'check' : status === 'gap' ? 'priority_high' : status === 'nice' ? 'add' : '';
  }

  goHome() { this.router.navigate(['/']); }
}

export default JdCompareComponent;
