import {
  Component, OnInit, inject, signal, computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService, JobTrackerEntry, JobOutcomes } from 'src/app/core/services/chat-api.service';
import { OutreachDraftComponent } from 'src/app/shared/components/outreach-draft/outreach-draft.component';
import { AuthService } from 'src/app/auth/services/auth.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

const STATUSES = ['Saved', 'Applied', 'Recruiter Call', 'Phone Screen', 'Onsite', 'Offer', 'Rejected', 'Withdrew'];
const PRIORITIES = ['High', 'Medium', 'Low'];

@Component({
  selector: 'app-job-tracker',
  standalone: true,
  imports: [CommonModule, FormsModule, OutreachDraftComponent, AuthRequiredComponent],
  templateUrl: './job-tracker.component.html',
  styleUrls: ['./job-tracker.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate('240ms cubic-bezier(0.16,1,0.3,1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
    trigger('slideDown', [
      transition(':enter', [
        style({ opacity: 0, height: 0, overflow: 'hidden' }),
        animate('240ms ease-out', style({ opacity: 1, height: '*' })),
      ]),
      transition(':leave', [
        animate('180ms ease-in', style({ opacity: 0, height: 0, overflow: 'hidden' })),
      ]),
    ]),
  ],
})
export class JobTrackerComponent implements OnInit {
  private readonly api = inject(ChatApiService);
  private readonly authService = inject(AuthService);
  readonly router = inject(Router);

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  readonly jobs = signal<JobTrackerEntry[]>([]);
  readonly isLoading = signal(false);
  readonly activeStatusFilter = signal<string>('all');
  readonly activePriorityFilter = signal<string>('all');
  readonly openOutreachId = signal<string | null>(null);

  // Phase 15.1 — outcome analytics ("what got callbacks")
  readonly outcomes = signal<JobOutcomes | null>(null);
  readonly showOutcomes = signal(false);
  readonly hasOutcomes = computed(() => (this.outcomes()?.funnel.applied ?? 0) > 0);

  readonly statuses = STATUSES;
  readonly priorities = PRIORITIES;

  readonly filteredJobs = computed(() => {
    const s = this.activeStatusFilter();
    const p = this.activePriorityFilter();
    return this.jobs().filter(j =>
      (s === 'all' || j.status === s) &&
      (p === 'all' || j.priority === p)
    );
  });

  get resumeId(): string {
    return (this.authService.user() as any)?.latestResumeId ?? '';
  }

  ngOnInit(): void {
    if (this.isAuthenticated()) this._load();
  }

  private _load(): void {
    this.isLoading.set(true);
    this.api.getTrackerJobs().subscribe({
      next: jobs => {
        this.jobs.set(jobs);
        this.isLoading.set(false);
      },
      error: () => this.isLoading.set(false),
    });
    this._loadOutcomes();
  }

  private _loadOutcomes(): void {
    this.api.getJobOutcomes().subscribe({
      next: o => this.outcomes.set(o),
      error: () => {},
    });
  }

  toggleOutcomes(): void { this.showOutcomes.update(v => !v); }

  pct(rate: number): string { return `${Math.round((rate ?? 0) * 100)}%`; }
  rateClass(rate: number): string {
    const p = (rate ?? 0) * 100;
    return p >= 50 ? 'rate--high' : p >= 20 ? 'rate--mid' : 'rate--low';
  }

  setStatusFilter(s: string): void { this.activeStatusFilter.set(s); }
  setPriorityFilter(p: string): void { this.activePriorityFilter.set(p); }

  updateStatus(job: JobTrackerEntry, status: string): void {
    this.api.updateTrackerJob(job.id, { status }).subscribe({
      next: updated => {
        this.jobs.update(list => list.map(j => j.id === updated.id ? updated : j));
        this._loadOutcomes();   // status change shifts the funnel
      },
    });
  }

  deleteJob(id: string): void {
    if (!confirm('Remove this job from tracker?')) return;
    this.api.deleteTrackerJob(id).subscribe({
      next: () => this.jobs.update(list => list.filter(j => j.id !== id)),
    });
  }

  openJob(url?: string): void {
    if (url) window.open(url, '_blank', 'noopener');
  }

  toggleOutreach(jobId: string): void {
    this.openOutreachId.set(this.openOutreachId() === jobId ? null : jobId);
  }

  scoreClass(score?: number): string {
    if (!score) return '';
    if (score >= 70) return 'card--high';
    if (score >= 50) return 'card--mid';
    return 'card--low';
  }

  priorityClass(priority: string): string {
    if (priority === 'High') return 'priority--high';
    if (priority === 'Low') return 'priority--low';
    return 'priority--medium';
  }
}
