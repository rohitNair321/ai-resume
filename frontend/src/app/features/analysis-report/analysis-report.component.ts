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
import { Subscription, finalize } from 'rxjs';
import { trigger, transition, style, animate } from '@angular/animations';
import { miAlert } from '@mimas-ui/angular';
import { CommonApp } from 'src/app/core/services/common';
import { ActiveAnalysisPayload, AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import { extractSmartJdTitle } from 'src/app/core/utils/jd-title.util';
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

  // On-demand Assessment retry (recovers cleanly if Step 3 AI timed out during peak load)
  readonly isGeneratingQuestions = signal(false);
  readonly generateQuestionsError = signal<string | null>(null);

  // Assessment modal + attempts history
  readonly attempts = signal<AssessmentAttempt[]>([]);
  readonly modalVisible = signal(false);
  readonly viewingAttempt = signal<AssessmentAttempt | null>(null);
  readonly bestAttemptPercentage = computed(() => {
    const list = this.attempts();
    return list.length ? Math.max(...list.map(a => a.percentage)) : 0;
  });
  readonly latestAttempt = computed(() => this.attempts()[0] ?? null);

  private _paramSub: Subscription | null = null;
  private _isPromotingGuestReport = false;
  private _promptingGuestLogin = false;

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly isGuestRetakeLocked = computed(
    () => !this.isAuthenticated() && (this.attempts().length > 0 || this.analysisState.hasUsedGuestAssessment()),
  );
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

    // Check both active payload AND per-session Signal cache to avoid redundant API round-trips
    const cached = id === 'local'
      ? this.analysisState.current()
      : (this.analysisState.current()?.sessionId === id
          ? this.analysisState.current()
          : this.analysisState.getReportBySessionId(id));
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
      this._hydrateAndFetchAttempts(cached.resumeData?.id ?? null, cached.sessionId);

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

        // Cache loaded session report in root Signal store so switching back is instant
        this._syncReportCache();

        if (s.gapAnalysisId) {
          this.aiChatService.getGapAnalysis(s.gapAnalysisId).subscribe({
            next: (gap) => {
              this.gapAnalysis.set(gap);
              this._syncReportCache();
            },
            error: () => { /* non-fatal */ },
          });
        }

        this._hydrateAndFetchAttempts(s.resumeId ?? null, s.id ?? id);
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
          title,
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

  private _attemptsCacheKey(resumeId: string | null, sessionId: string | null): string {
    if (resumeId) return `resume:${resumeId}`;
    if (sessionId) return `session:${sessionId}`;
    return 'local';
  }

  /**
   * Restores cached attempts instantly (eliminating flicker / lost attempts after navigating to
   * Prep Plan & back) and refreshes from DB using resumeId or chatSessionId fallback.
   */
  private _hydrateAndFetchAttempts(resumeId: string | null, sessionId: string | null): void {
    const key = this._attemptsCacheKey(resumeId, sessionId);
    const cached = this.analysisState.getCachedAssessments(key);
    this.attempts.set(cached ?? []);

    if (!this.isAuthenticated()) return;
    if (!resumeId && !sessionId) return;

    this.aiChatService.getAssessments(resumeId, sessionId).subscribe({
      next: (list) => {
        const fetched = list ?? [];
        // Keep locally recorded attempts merged if DB query returned empty while local state already has them
        if (fetched.length > 0) {
          this.attempts.set(fetched);
          this.analysisState.setCachedAssessments(key, fetched);
        } else if (!cached?.length) {
          this.attempts.set([]);
        }
      },
      error: () => {
        // Keep cached attempts intact on transient error instead of wiping them to []
      },
    });
  }

  /** Opens the timed assessment modal, or prompts guests to log in after their 1 free attempt. */
  async startAssessment(): Promise<void> {
    if (!this.questions().length) return;
    if (this.isGuestRetakeLocked()) {
      await this.promptGuestLoginForRetake();
      return;
    }
    this.viewingAttempt.set(null);
    this.modalVisible.set(true);
  }

  /** Prompts guest users to log in before taking additional assessment attempts, preserving their report via returnUrl. */
  async promptGuestLoginForRetake(): Promise<void> {
    if (this._promptingGuestLogin) return;
    this._promptingGuestLogin = true;
    try {
      const isRetake = this.attempts().length > 0;
      const goToLogin = await miAlert({
        variant: 'info',
        title: isRetake ? 'Log in to retake this assessment' : 'Log in to unlock more assessments',
        message: 'Guests get 1 free assessment attempt. Log in for free to unlock unlimited retakes, save your attempt history, and build a 4-week prep plan.',
        confirmText: 'Log In',
        cancelText: 'Not Now',
        confirmVariant: 'success',
        showCancel: true,
        sound: false,
      });
      if (goToLogin) {
        this.modalVisible.set(false);
        this.viewingAttempt.set(null);
        const returnUrl = `/analysis/${this.sessionId() || 'local'}`;
        this.router.navigate(['/auth/login'], { queryParams: { returnUrl } });
      }
    } finally {
      this._promptingGuestLogin = false;
    }
  }

  /**
   * On-demand recovery when Step 3 question generation failed during peak AI load:
   * regenerates resume-grounded questions, updates the local Signal cache, and persists
   * them back to the user's ChatSession so refreshing keeps the assessment unlocked.
   */
  retryGenerateAssessment(): void {
    const resumeId = this.resumeData()?.id;
    if (!resumeId || this.isGeneratingQuestions()) return;

    if (!this.isAuthenticated()) {
      this.generateQuestionsError.set('Sign in to generate assessment questions for this report.');
      return;
    }

    const fallbackSkills = [
      ...(this.resumeData()?.skills ?? []),
      ...(this.jobMatch()?.matchedSkills ?? []),
      ...(this.jobMatch()?.missingSkills ?? []),
    ].filter((skill, idx, arr) => !!skill?.trim() && arr.indexOf(skill) === idx);

    this.isGeneratingQuestions.set(true);
    this.generateQuestionsError.set(null);
    const releaseLoader = this.loading.start('Generating resume-grounded assessment questions…');

    this.aiChatService.generateQuestions(fallbackSkills, resumeId).pipe(
      finalize(() => {
        this.isGeneratingQuestions.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (response) => {
        const rawList = response?.data?.questions ?? [];
        const normalized = this._normalizeQuestions(rawList);

        if (normalized.length === 0) {
          this.generateQuestionsError.set('AI returned no questions right now. Please try again in a moment.');
          return;
        }

        this.questions.set(normalized);
        this.questionSetId.set(response?.data?.id ?? null);
        this._syncReportCache();

        const activeSessionId = this.sessionId();
        if (activeSessionId && this.isAuthenticated()) {
          this.aiChatService.chatService.saveAnalysisResults(activeSessionId, {
            questions: normalized,
          }).subscribe({ error: () => { /* non-fatal */ } });
        }

        this.alertService.showAlert(
          `${normalized.length} resume-grounded assessment questions are ready!`,
          'success',
        );
      },
      error: (err) => {
        this.generateQuestionsError.set(
          err?.error?.message || 'Could not generate assessment questions right now. Please try again shortly.',
        );
      },
    });
  }

  viewAttemptScorecard(attempt: AssessmentAttempt): void {
    this.viewingAttempt.set(attempt);
    this.modalVisible.set(true);
  }

  openAttemptsModal(): void {
    const latest = this.latestAttempt();
    if (!latest) return;
    this.viewingAttempt.set(latest);
    this.modalVisible.set(true);
  }

  onAssessmentCompleted(attempt: AssessmentAttempt): void {
    const key = this._attemptsCacheKey(this.resumeData()?.id ?? null, this.sessionId());
    if (!this.isAuthenticated()) {
      this.analysisState.markGuestAssessmentUsed();
    }
    this.attempts.update(list => {
      const next = [attempt, ...list.filter(a => a.id !== attempt.id)];
      this.analysisState.setCachedAssessments(key, next);
      return next;
    });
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
    const releaseLoader = this.loading.start('Scoring resume against job description…');

    this.aiChatService.matchExistingResumeToJd({
      resumeId: rid,
      jobDescription: jd,
      chatSessionId: this.sessionId(),
    }).pipe(
      finalize(() => {
        this.isMatchingJd.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (res) => {
        const match = res?.jobMatch ?? null;
        const gap = res?.gapAnalysis ?? null;
        const nextTitle = this._deriveTitle(jd, match?.inferredRole || this.resumeData()?.name, undefined);

        this.jobDescription.set(jd);
        if (match) this.jobMatch.set(match);
        if (gap) this.gapAnalysis.set(gap);
        this.title.set(nextTitle);
        this.draftJd.set('');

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
            list.map(session => session.id === sid
              ? { ...session, title: nextTitle, matchScore: match?.matchScore ?? session.matchScore, gapAnalysisId: gap?.id ?? session.gapAnalysisId }
              : session)
          );
        }
        this.alertService.showAlert('Job description scored — Role Fit & Tailoring unlocked!', 'success');
        // Smoothly scroll back up to the updated Role Fit & Analyzed Skills hero section
        this._scrollReportToTop();
      },
      error: (err) => {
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

  /** Scrolls the active shell viewport (`.content-body` or window) cleanly back to the top hero card. */
  private _scrollReportToTop(): void {
    if (typeof document === 'undefined') return;
    requestAnimationFrame(() => {
      const scrollContainer = document.querySelector('.content-body');
      if (scrollContainer && typeof scrollContainer.scrollTo === 'function') {
        scrollContainer.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    });
  }

  /** Mirrors current report signals into the root Signal cache (and sessionStorage for active view). */
  private _syncReportCache(): void {
    const current = this.analysisState.current();
    this.analysisState.setAnalysis({
      sessionId: this.sessionId(),
      fileName: current?.fileName ?? '',
      jobDescription: this.jobDescription(),
      resumeData: this.resumeData(),
      jobMatch: this.jobMatch(),
      questions: this.questions(),
      questionSetId: this.questionSetId(),
      gapAnalysis: this.gapAnalysis(),
      roadmapData: current?.roadmapData ?? null,
    });
  }

  private _deriveTitle(jd?: string, name?: string, fileName?: string): string {
    return extractSmartJdTitle(jd, name, 64) || fileName || 'Resume Analysis Report';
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
