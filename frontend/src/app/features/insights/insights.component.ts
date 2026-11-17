import {
  Component, ChangeDetectionStrategy, Injector, OnInit,
  signal, computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { OutcomeRec } from 'src/app/core/services/chat-api.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

interface TrendPoint { date: string; value: number; }

interface DashboardData {
  readiness: { current: number; delta: number; analyses: number };
  stats: {
    totalAnalyses: number; totalMocks: number;
    avgMatchScore: number; bestMatchScore: number;
    questionsPracticed: number; avgAnswerScore: number;
  };
  trends: { matchScore: TrendPoint[]; readiness: TrendPoint[]; mockScore: TrendPoint[]; };
  topGaps: { skill: string; count: number; priority: string }[];
}

interface Chart {
  line: string;
  area: string;
  dots: { x: number; y: number }[];
  last: number | null;
  count: number;
}

/** SVG geometry for the inline trend charts (viewBox 0 0 300 90). */
const CW = 300, CH = 90, PAD_X = 6, PAD_TOP = 10, PAD_BOTTOM = 12;

function buildChart(points: TrendPoint[], max: number): Chart {
  const n = points.length;
  if (n === 0) return { line: '', area: '', dots: [], last: null, count: 0 };

  const usableW = CW - PAD_X * 2;
  const usableH = CH - PAD_TOP - PAD_BOTTOM;
  const x = (i: number) => n === 1 ? CW / 2 : PAD_X + (i / (n - 1)) * usableW;
  const y = (v: number) => PAD_TOP + (1 - Math.min(v, max) / max) * usableH;

  const dots = points.map((p, i) => ({ x: +x(i).toFixed(1), y: +y(p.value).toFixed(1) }));
  const line = dots.map((d, i) => `${i === 0 ? 'M' : 'L'}${d.x} ${d.y}`).join(' ');
  const area = n === 1
    ? ''
    : `${line} L${dots[n - 1].x} ${CH - PAD_BOTTOM} L${dots[0].x} ${CH - PAD_BOTTOM} Z`;

  return { line, area, dots, last: points[n - 1].value, count: n };
}

@Component({
  selector: 'app-insights',
  standalone: true,
  imports: [CommonModule, AuthRequiredComponent],
  templateUrl: './insights.component.html',
  styleUrls: ['./insights.component.scss'],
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
export class InsightsComponent extends CommonApp implements OnInit {
  private readonly http = inject(HttpClient);

  readonly data      = signal<DashboardData | null>(null);
  readonly isLoading = signal(false);
  readonly error     = signal<string | null>(null);
  readonly recommendations = signal<OutcomeRec[]>([]);   // Phase 15.2

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  // Ring geometry for the readiness hero (r = 52)
  readonly ringR = 52;
  readonly ringC = 2 * Math.PI * 52;
  readonly ringDash = computed(() => {
    const score = this.data()?.readiness.current ?? 0;
    return `${(score / 100) * this.ringC} ${this.ringC}`;
  });

  readonly matchChart     = computed(() => buildChart(this.data()?.trends.matchScore ?? [], 100));
  readonly readinessChart = computed(() => buildChart(this.data()?.trends.readiness ?? [], 100));
  readonly mockChart      = computed(() => buildChart(this.data()?.trends.mockScore ?? [], 10));

  readonly hasAnyData = computed(() => {
    const d = this.data();
    if (!d) return false;
    return d.stats.totalAnalyses > 0 || d.stats.totalMocks > 0 || d.readiness.analyses > 0;
  });

  constructor(override injector: Injector) { super(injector); }

  ngOnInit() {
    if (this.isAuthenticated()) this._load();
  }

  private _load() {
    this.isLoading.set(true);
    this.error.set(null);
    this.http.get<any>(`${this.appService.api.base}/insights/dashboard`, { withCredentials: true })
      .subscribe({
        next: (res) => { this.data.set(res.data ?? null); this.isLoading.set(false); },
        error: (err) => {
          this.error.set(err?.error?.message ?? 'Failed to load insights.');
          this.isLoading.set(false);
        },
      });
    // Outcome-driven recommendations (Phase 15.2) — best-effort, non-blocking.
    this.aiChatService.getJobRecommendations().subscribe({
      next: (r) => this.recommendations.set(r?.recommendations ?? []),
      error: () => this.recommendations.set([]),
    });
  }

  reload() { this._load(); }

  scoreClass(score: number, max = 100): string {
    const pct = (score / max) * 100;
    if (pct >= 75) return 'score--high';
    if (pct >= 50) return 'score--mid';
    return 'score--low';
  }

  ringClass = computed(() => this.scoreClass(this.data()?.readiness.current ?? 0));

  priorityClass(priority: string): string {
    if (priority === 'critical') return 'gap--critical';
    if (priority === 'high')     return 'gap--high';
    return 'gap--medium';
  }

  deltaLabel(delta: number): string {
    if (delta > 0) return `+${delta}`;
    return `${delta}`;
  }

  goHome() { this.router.navigate(['/']); }
}

export default InsightsComponent;
