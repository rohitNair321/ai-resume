import { ChangeDetectionStrategy, Component, Input, OnChanges, signal, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JobMatchData, ResumeData, ChatApiService, JobListing, JobTrackerEntry } from 'src/app/core/services/chat-api.service';
import { trigger, transition, style, animate } from '@angular/animations';

export { JobListing };

@Component({
  selector: 'app-job-section',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './job-section.component.html',
  styleUrls: ['./job-section.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('220ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class JobSectionComponent implements OnChanges {
  @Input() jobMatch: JobMatchData | null = null;
  @Input() resume: ResumeData | null = null;
  @Input() resumeSummary = '';
  @Input() seniority = 'mid';
  @Input() jobDescription = '';

  private readonly api = inject(ChatApiService);

  readonly jobs = signal<JobListing[]>([]);
  readonly isLoading = signal(false);
  readonly error = signal<string | null>(null);
  readonly activeJob = signal<JobListing | null>(null);
  readonly savedJobIds = signal<Set<string>>(new Set());
  readonly savingJobIds = signal<Set<string>>(new Set());

  readonly scoreClass = computed(() => {
    const s = this.jobMatch?.matchScore ?? 0;
    if (s >= 80) return 'score--high';
    if (s >= 60) return 'score--mid';
    return 'score--low';
  });

  ngOnChanges(): void {
    if (this.jobMatch && this.resume?.skills?.length) {
      this._fetchJobs();
    }
  }

  selectJob(job: JobListing): void {
    this.activeJob.set(this.activeJob()?.id === job.id ? null : job);
  }

  openJob(url: string): void {
    window.open(url, '_blank', 'noopener');
  }

  jobScoreClass(score?: number): string {
    if (!score) return '';
    if (score >= 70) return 'card--high';
    if (score >= 50) return 'card--mid';
    return 'card--low';
  }

  sourceBadgeClass(source?: string): string {
    switch (source) {
      case 'linkedin': return 'source-badge--linkedin';
      case 'naukri': return 'source-badge--naukri';
      case 'adzuna': return 'source-badge--adzuna';
      case 'remoteok': return 'source-badge--remoteok';
      case 'hn': return 'source-badge--hn';
      case 'remotive': return 'source-badge--remotive';
      default: return 'source-badge--jsearch';
    }
  }

  sourceLabel(source?: string): string {
    switch (source) {
      case 'remoteok': return 'RemoteOK';
      case 'hn': return 'HN';
      case 'adzuna': return 'Adzuna';
      case 'remotive': return 'Remotive';
      case 'linkedin': return 'LinkedIn';
      case 'naukri': return 'Naukri';
      default: return 'JSearch';
    }
  }

  saveToTracker(job: JobListing, event: Event): void {
    event.stopPropagation();
    if (this.savedJobIds().has(job.id) || this.savingJobIds().has(job.id)) return;

    this.savingJobIds.update(s => new Set([...s, job.id]));

    const dto: Partial<JobTrackerEntry> = {
      title: job.title,
      company: job.company,
      location: job.location,
      url: job.url,
      description: job.description,
      salary: job.salary,
      source: job.source,
      matchScore: job.matchScore,
      scoreReason: job.scoreReason,
      resumeId: this.resume?.id,   // Phase 15.1 — link the outcome to the resume used
    };

    this.api.saveJob(dto).subscribe({
      next: () => {
        this.savedJobIds.update(s => new Set([...s, job.id]));
        this.savingJobIds.update(s => { const n = new Set(s); n.delete(job.id); return n; });
      },
      error: () => {
        this.savingJobIds.update(s => { const n = new Set(s); n.delete(job.id); return n; });
      },
    });
  }

  private _fetchJobs(): void {
    const skills = this.resume?.skills ?? [];

    this.isLoading.set(true);
    this.error.set(null);

    this.api.searchJobs({
      skills: skills.slice(0, 8),
      resumeSummary: this.resumeSummary || (this.resume as any)?.summary || '',
      seniority: this.seniority || 'mid',
      matchScore: this.jobMatch?.matchScore ?? 0,
      jobDescription: this.jobDescription,
    }).subscribe({
      next: (jobs) => {
        this.jobs.set(jobs);
        this.isLoading.set(false);
      },
      error: () => {
        this.error.set('Could not load job listings. Try again later.');
        this.isLoading.set(false);
      },
    });
  }
}
