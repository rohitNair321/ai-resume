import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  Injector,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { ActiveAnalysisPayload, AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import {
  AssessmentAttempt,
  GapAnalysisData,
  InterviewQuestion,
  JobMatchData,
  ResumeData,
} from 'src/app/core/services/chat-api.service';
import { AtsBreakdownComponent } from 'src/app/shared/components/ats-breakdown/ats-breakdown.component';
import { ResumeTailorComponent } from 'src/app/shared/components/resume-tailor/resume-tailor.component';
import { CoverLetterComponent } from 'src/app/shared/components/cover-letter/cover-letter.component';
import { AssessmentModalComponent } from 'src/app/shared/components/assessment-modal/assessment-modal.component';

@Component({
  selector: 'app-analysis-report',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    AtsBreakdownComponent,
    ResumeTailorComponent,
    CoverLetterComponent,
    AssessmentModalComponent,
  ],
  templateUrl: './analysis-report.component.html',
  styleUrls: ['./analysis-report.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(12px)' }),
        animate('260ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class AnalysisReportComponent extends CommonApp implements OnInit, OnDestroy {
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly analysisState = inject(AnalysisStateService);
  readonly featureFlags = inject(FeatureFlagsService);

  readonly isLoading = signal(false);
  readonly error = signal<string | null>(null);

  readonly sessionId = signal<string | null>(null);
  readonly title = signal('Resume Analysis Report');
  readonly jobDescription = signal('');
  readonly resumeData = signal<ResumeData | null>(null);
  readonly jobMatch = signal<JobMatchData | null>(null);
  readonly questions = signal<InterviewQuestion[]>([]);
  readonly questionSetId = signal<string | null>(null);
  readonly gapAnalysis = signal<GapAnalysisData | null>(null);

  // UI toggles
  readonly showAtsDetails = signal(false);
  readonly tailorTab = signal<'tailor' | 'cover-letter'>('tailor');

  // On-demand JD attachment (upgrades a Resume-Only Audit in-place)
  readonly draftJd = signal('');
  readonly isMatchingJd = signal(false);
  readonly matchJdError = signal<string | null>(null);

  // Assessment modal + attempts history
  readonly attempts = signal<AssessmentAttempt[]>([]);
  readonly modalVisible = signal(false);
  readonly viewingAttempt = signal<AssessmentAttempt | null>(null);

  private _paramSub: Subscription | null = null;
  private _isPromotingGuestReport = false;

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly hasJobDescription = computed(() => this.jobDescription().trim().length > 0);
  readonly isHighMatch = computed(() => (this.jobMatch()?.matchScore ?? 0) >= 70);

  readonly questionFormatCounts = computed(() => {
    let single = 0;
    let multi = 0;
    let text = 0;
    for (const q of this.questions()) {
      const t = (q.questionType || '').toLowerCase();
      if (t === 'text' || (q.options?.length ?? 0) === 0) text++;
      else if (t === 'multi' || (q.correctOptionIndices?.length ?? 0) > 1) multi++;
      else single++;
    }
    return { single, multi, text };
  });

  readonly blockingSkills = computed(() => {
    const gapBlocking = this.gapAnalysis()?.blocking ?? [];
    if (gapBlocking.length > 0) return gapBlocking.map(b => ({ skill: b.skill, priority: b.priority }));
    return (this.jobMatch()?.missingSkills ?? []).slice(0, 8).map(s => ({ skill: s, priority: 'high' }));
  });

  constructor(override injector: Injector) {
    super(injector);
  }

  ngOnInit(): void {
    this._paramSub = this.activatedRoute.paramMap.subscribe(params => {
      const id = params.get('id');
      if (!id) {
        this.router.navigate(['/home']);
        return;
      }
      this._loadReport(id);
    });
  }

  ngOnDestroy(): void {
    this._paramSub?.unsubscribe();
  }

  private _loadReport(id: string): void {
    this.error.set(null);
    this.showAtsDetails.set(false);
    this.modalVisible.set(false);
    this.viewingAttempt.set(null);

    const cached = this.analysisState.current();
    if (cached && (id === 'local' || cached.sessionId === id)) {
      this.sessionId.set(cached.sessionId);
      const jd = cached.jobDescription ?? '';
      this.jobDescription.set(jd);
      this.title.set(this._deriveTitle(jd, cached.jobMatch?.inferredRole || cached.resumeData?.name, cached.fileName));
      this.resumeData.set(cached.resumeData);
      this.jobMatch.set(cached.jobMatch);
      this.questions.set(cached.questions);
      this.questionSetId.set(cached.questionSetId);
      this.gapAnalysis.set(cached.gapAnalysis);
      this.showAtsDetails.set(jd.trim().length === 0);
      if (cached.resumeData?.id && this.isAuthenticated()) {
        this._loadAttempts(cached.resumeData.id);
      } else {
        this.attempts.set([]);
      }

      // Point #7: Seamless Guest Sign-In -> Auto-persist guest analysis into a real ChatSession
      // and unlock Tailor Bullets, Cover Letter & Sidebar History immediately!
      if (id === 'local' && this.isAuthenticated() && !cached.sessionId && !this._isPromotingGuestReport) {
        this._promoteGuestReportToSession(cached);
      }
      return;
    }

    if (id === 'local') {
      this.router.navigate(['/home']);
      return;
    }

    if (!this.isAuthenticated()) {
      this.error.set('Sign in to view saved analysis reports.');
      return;
    }

    this.isLoading.set(true);
    this.aiChatService.chatService.getSessionDetails(id).subscribe({
      next: (res) => {
        const s = res?.data ?? res;
        this.isLoading.set(false);
        if (!s || s.error) {
          this.error.set('Could not find this analysis report.');
          return;
        }
        this.sessionId.set(s.id ?? id);
        const jd = s.jobDescription ?? '';
        this.title.set(s.title || this._deriveTitle(jd, undefined, undefined));
        this.jobDescription.set(jd);
        this.showAtsDetails.set(jd.trim().length === 0);
        this.resumeData.set(s.resumeId ? { id: s.resumeId, name: s.title } : null);
        this.jobMatch.set(s.matchScore != null ? {
          matchScore: s.matchScore,
          matchedSkills: Array.isArray(s.matchedSkills) ? s.matchedSkills : [],
          missingSkills: Array.isArray(s.missingSkills) ? s.missingSkills : [],
          summary: s.summary ?? '',
        } : null);
        this.questions.set(this._normalizeQuestions(s.questions));
        this.questionSetId.set(null);
        this.gapAnalysis.set(null);

        if (s.gapAnalysisId) {
          this.aiChatService.getGapAnalysis(s.gapAnalysisId).subscribe({
            next: (gap) => this.gapAnalysis.set(gap),
            error: () => { /* non-fatal */ },
          });
        }

        if (s.resumeId) {
          this._loadAttempts(s.resumeId);
        } else {
          this.attempts.set([]);
        }
      },
      error: () => {
        this.isLoading.set(false);
        this.error.set('Failed to load this analysis report.');
      },
    });
  }

  private _promoteGuestReportToSession(cached: ActiveAnalysisPayload): void {
    this._isPromotingGuestReport = true;
    const jd = cached.jobDescription ?? '';
    const title = this._deriveTitle(jd, cached.jobMatch?.inferredRole || cached.resumeData?.name, cached.fileName);

    this.aiChatService.chatService.createSession(title, jd || undefined).subscribe({
      next: (res) => {
        const newId: string | null = res?.data?.id ?? res?.id ?? null;
        if (!newId) {
          this._isPromotingGuestReport = false;
          return;
        }

        const match = cached.jobMatch;
        const matchScore = match?.matchScore;
        const matchLevel = matchScore == null ? undefined : matchScore >= 70 ? 'High' : matchScore >= 45 ? 'Medium' : 'Low';
        this.aiChatService.chatService.saveAnalysisResults(newId, {
          resumeId: cached.resumeData?.id,
          matchScore,
          matchLevel,
          matchedSkills: match?.matchedSkills,
          missingSkills: match?.missingSkills,
          questions: cached.questions,
          summary: match?.summary,
          gapAnalysisId: cached.gapAnalysis?.id,
        }).subscribe({
          next: () => {
            this.sessionId.set(newId);
            this.analysisState.setAnalysis({ ...cached, sessionId: newId });
            this.aiChatService.chatService.selectSession(newId);
            this.aiChatService.chatService.loadSessions().subscribe({ error: () => { /* non-fatal */ } });
            this.router.navigate(['/analysis', newId], { replaceUrl: true });
            this.alertService.showAlert(
              'Analysis saved to your account — Tailor Bullets, Cover Letter & Assessment History are unlocked!',
              'success',
            );
            this._isPromotingGuestReport = false;
          },
          error: () => {
            this._isPromotingGuestReport = false;
          },
        });
      },
      error: () => {
        this._isPromotingGuestReport = false;
      },
    });
  }

  private _loadAttempts(resumeId: string): void {
    this.aiChatService.getAssessments(resumeId).subscribe({
      next: (list) => this.attempts.set(list ?? []),
      error: () => this.attempts.set([]),
    });
  }

  startAssessment(): void {
    if (!this.questions().length) return;
    this.viewingAttempt.set(null);
    this.modalVisible.set(true);
  }

  viewAttemptScorecard(attempt: AssessmentAttempt): void {
    this.viewingAttempt.set(attempt);
    this.modalVisible.set(true);
  }

  onAssessmentCompleted(attempt: AssessmentAttempt): void {
    this.attempts.update(list => [attempt, ...list.filter(a => a.id !== attempt.id)]);
  }

  onModalClosed(): void {
    this.modalVisible.set(false);
    this.viewingAttempt.set(null);
  }

  attachJobDescription(): void {
    const rid = this.resumeData()?.id;
    const jd = this.draftJd().trim();
    if (!rid || jd.length < 15 || this.isMatchingJd()) return;

    this.isMatchingJd.set(true);
    this.matchJdError.set(null);

    this.aiChatService.matchExistingResumeToJd({
      resumeId: rid,
      jobDescription: jd,
      chatSessionId: this.sessionId(),
    }).subscribe({
      next: (res) => {
        const match = res?.jobMatch ?? null;
        const gap = res?.gapAnalysis ?? null;
        const nextTitle = this._deriveTitle(jd, this.resumeData()?.name, undefined);

        this.jobDescription.set(jd);
        if (match) this.jobMatch.set(match);
        if (gap) this.gapAnalysis.set(gap);
        this.title.set(nextTitle);
        this.draftJd.set('');
        this.isMatchingJd.set(false);

        // Keep sessionStorage & sidebar in sync so refresh preserves the newly matched JD.
        const current = this.analysisState.current();
        this.analysisState.setAnalysis({
          sessionId: this.sessionId(),
          fileName: current?.fileName ?? '',
          jobDescription: jd,
          resumeData: this.resumeData(),
          jobMatch: this.jobMatch(),
          questions: this.questions(),
          questionSetId: this.questionSetId(),
          gapAnalysis: this.gapAnalysis(),
          roadmapData: current?.roadmapData ?? null,
        });

        const sid = this.sessionId();
        if (sid && this.isAuthenticated()) {
          this.aiChatService.chatService.chatSessions.update(list =>
            list.map(s => s.id === sid
              ? { ...s, title: nextTitle, matchScore: match?.matchScore ?? s.matchScore, gapAnalysisId: gap?.id ?? s.gapAnalysisId }
              : s)
          );
        }
        this.alertService.showAlert('Job description scored — Role Fit & Tailoring unlocked!', 'success');
      },
      error: (err) => {
        this.isMatchingJd.set(false);
        this.matchJdError.set(err?.error?.message || 'Could not score against this job description. Please try again.');
      },
    });
  }

  launchInterview(mode: 'technical' | 'coding'): void {
    const queryParams: Record<string, string> = { mode };
    const rid = this.resumeData()?.id;
    const jd = this.jobDescription().trim();
    if (rid) queryParams['resumeId'] = rid;
    if (jd) queryParams['jd'] = jd;
    this.router.navigate(['/interview'], { queryParams });
  }

  formatDuration(seconds: number): string {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return m > 0 ? `${m}m ${s.toString().padStart(2, '0')}s` : `${s}s`;
  }

  private _deriveTitle(jd?: string, name?: string, fileName?: string): string {
    const firstLine = (jd ?? '').split(/\r?\n/).map(l => l.trim()).find(Boolean);
    if (firstLine) return firstLine.length > 64 ? `${firstLine.slice(0, 61)}…` : firstLine;
    return name || fileName || 'Resume Analysis Report';
  }

  private _normalizeQuestions(raw: any): InterviewQuestion[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item: any, idx: number) => {
        const question = String(item?.questionText ?? item?.question ?? '').trim();
        const options = Array.isArray(item?.options)
          ? item.options.filter((o: any) => typeof o === 'string' && o.trim()).slice(0, 4)
          : [];
        const correctOptionIndex = Number.isInteger(item?.correctOptionIndex) ? item.correctOptionIndex : -1;
        const correctOptionIndices = Array.isArray(item?.correctOptionIndices)
          ? item.correctOptionIndices.filter((n: any) => Number.isInteger(n) && n >= 0 && n <= 3)
          : (correctOptionIndex >= 0 ? [correctOptionIndex] : []);
        const rawType = typeof item?.questionType === 'string' ? item.questionType.toLowerCase() : '';
        const questionType = (rawType === 'single' || rawType === 'multi' || rawType === 'text')
          ? rawType
          : (options.length > 0 ? (correctOptionIndices.length > 1 ? 'multi' : 'single') : 'text');
        const criteria = Array.isArray(item?.evaluationCriteria)
          ? item.evaluationCriteria
          : (Array.isArray(item?.expectedKeyPoints) ? item.expectedKeyPoints : []);

        return {
          id: item?.id ?? idx + 1,
          category: item?.category ?? '',
          question,
          questionText: question,
          questionType,
          difficulty: item?.difficulty ?? 'medium',
          targetSkill: item?.targetSkill,
          sourceClaim: item?.sourceClaim,
          evaluationCriteria: criteria,
          expectedKeyPoints: criteria,
          options,
          correctOptionIndex,
          correctOptionIndices,
        } as InterviewQuestion;
      })
      .filter(q => !!q.question);
  }
}
