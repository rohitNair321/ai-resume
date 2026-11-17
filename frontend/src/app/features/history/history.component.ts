import {
  Component, ChangeDetectionStrategy, Injector, OnInit,
  signal, computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
import { ChatService } from 'src/app/core/services/chat.service';
import { trigger, transition, style, animate } from '@angular/animations';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

type Tab = 'pipeline' | 'interview';

interface InterviewSessionSummary {
  id: string;
  mode: string;
  avgScore: number;
  completedCount: number;
  status: string;
  resumeId: string | null;
  startedAt: string;
  endedAt: string | null;
  createdAt: string;
}

@Component({
  selector: 'app-history',
  standalone: true,
  imports: [CommonModule, AuthRequiredComponent],
  templateUrl: './history.component.html',
  styleUrls: ['./history.component.scss'],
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
export class HistoryComponent extends CommonApp implements OnInit {
  private readonly http        = inject(HttpClient);
  readonly chatService         = inject(ChatService);

  readonly activeTab           = signal<Tab>('pipeline');
  readonly interviewSessions   = signal<InterviewSessionSummary[]>([]);
  readonly isLoadingInterview  = signal(false);
  readonly interviewError      = signal<string | null>(null);

  readonly pipelineSessions = computed(() => this.chatService.chatSessions());

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  constructor(override injector: Injector) { super(injector); }

  ngOnInit() {
    if (this.isAuthenticated()) {
      this.chatService.loadSessions().subscribe();
      this._loadInterviewSessions();
    }
  }

  switchTab(tab: Tab) {
    this.activeTab.set(tab);
    if (tab === 'interview' && !this.interviewSessions().length && !this.isLoadingInterview()) {
      this._loadInterviewSessions();
    }
  }

  private _loadInterviewSessions() {
    this.isLoadingInterview.set(true);
    this.interviewError.set(null);

    this.http.get<any>(
      `${this.appService.api.interview}/sessions`,
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        this.interviewSessions.set(res.data ?? []);
        this.isLoadingInterview.set(false);
      },
      error: (err) => {
        this.interviewError.set(err?.error?.message ?? 'Failed to load sessions.');
        this.isLoadingInterview.set(false);
      },
    });
  }

  openPipelineSession(sessionId: string) {
    this.chatService.selectSession(sessionId);
    this.router.navigate(['/']);
  }

  startMockInterview() {
    this.router.navigate(['/interview']);
  }

  goToMockInterview(session: InterviewSessionSummary) {
    this.router.navigate(['/interview'], {
      queryParams: { resumeId: session.resumeId ?? undefined },
    });
  }

  /** Resume an in-progress session where the user left off. */
  resumeMockInterview(session: InterviewSessionSummary) {
    this.router.navigate(['/interview'], {
      queryParams: { sessionId: session.id, resumeId: session.resumeId ?? undefined },
    });
  }

  formatDate(d: string): string {
    return new Date(d).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
    });
  }

  modeLabel(mode: string): string {
    const map: Record<string, string> = {
      technical:     'Technical',
      behavioral:    'Behavioural',
      'system-design': 'System Design',
    };
    return map[mode] ?? mode;
  }

  modeIcon(mode: string): string {
    const map: Record<string, string> = {
      technical:     'code',
      behavioral:    'psychology',
      'system-design': 'hub',
    };
    return map[mode] ?? 'quiz';
  }

  scoreClass(score: number): string {
    if (score >= 7.5) return 'score--high';
    if (score >= 5)   return 'score--mid';
    return 'score--low';
  }

  matchClass(score: number): string {
    if (score >= 70) return 'score--high';
    if (score >= 50) return 'score--mid';
    return 'score--low';
  }
}
