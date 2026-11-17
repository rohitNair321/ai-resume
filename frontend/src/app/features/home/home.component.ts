import { CommonModule } from '@angular/common';
import { Component, ElementRef, Injector, OnDestroy, OnInit, ViewChild, computed, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  InterviewQuestion,
  JobMatchData,
  PrepRoadmapData,
  GapAnalysisData,
} from 'src/app/core/services/chat-api.service';
import { CommonApp } from 'src/app/core/services/common';
import { Subscription } from 'rxjs';
import { InterviewSectionComponent } from 'src/app/shared/components/interview-section/interview-section.component';
import { AuthGateComponent } from 'src/app/shared/components/auth-gate/auth-gate.component';
import { AtsBreakdownComponent } from 'src/app/shared/components/ats-breakdown/ats-breakdown.component';
import { CoverLetterComponent } from 'src/app/shared/components/cover-letter/cover-letter.component';
import { ResumeTailorComponent } from 'src/app/shared/components/resume-tailor/resume-tailor.component';
import { PrepRoadmapComponent } from 'src/app/shared/components/prep-roadmap/prep-roadmap.component';
import { GapAnalysisComponent } from 'src/app/shared/components/gap-analysis/gap-analysis.component';
import { GapPracticeComponent } from 'src/app/shared/components/gap-practice/gap-practice.component';
import { RouterModule } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { FeedbackModalComponent } from 'src/app/shared/components/feedback-modal/feedback-modal.component';
import { OnboardingChecklistComponent } from 'src/app/shared/components/onboarding-checklist/onboarding-checklist.component';
import { SidebarService, SubNavKey } from 'src/app/core/services/sidebar.service';

interface AnalysisStep {
  key: 'resume' | 'jobMatch' | 'questions' | 'done';
  label: string;
  icon: string;
  status: 'pending' | 'active' | 'done' | 'failed';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'ai';
  text: string;
  loading?: boolean;
}

interface ResumeData {
  id?: string;
  name?: string;
  email?: string;
  phone?: string;
  location?: string;
  summary?: string;
  skills?: string[];
  skillCount?: number;
  experience?: string;
  seniorityLevel?: string;
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    RouterModule,
    InterviewSectionComponent,
    AuthGateComponent,
    AtsBreakdownComponent,
    CoverLetterComponent,
    ResumeTailorComponent,
    PrepRoadmapComponent,
    GapAnalysisComponent,
    GapPracticeComponent,
    FeedbackModalComponent,
    OnboardingChecklistComponent,
  ],
  templateUrl: './home.component.html',
  styleUrls: ['./home.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(16px)' }),
        animate('320ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('200ms ease-out', style({ opacity: 1 })),
      ]),
    ]),
  ],
})
export class HomeComponent extends CommonApp implements OnInit, OnDestroy {
  @ViewChild('composerTextarea') composerTextareaRef: ElementRef<HTMLTextAreaElement> | undefined;

  readonly selectedFile = signal<File | null>(null);
  readonly inputText = signal<string>('');
  readonly isLoading = signal<boolean>(false);
  readonly errorMessage = signal<string | null>(null);
  readonly isDragOver = signal<boolean>(false);
  readonly currentChatSessionId = signal<string | null>(null);  // Store created chat session ID

  readonly resumeData = signal<ResumeData | null>(null);
  readonly questions = signal<InterviewQuestion[]>([]);
  readonly jobMatch = signal<JobMatchData | null>(null);
  readonly roadmapData = signal<PrepRoadmapData | null>(null);
  readonly gapAnalysis = signal<GapAnalysisData | null>(null);   // Phase 8
  readonly isGapLoading = signal<boolean>(false);                // Phase 8
  readonly hasResult = computed(() => !!this.resumeData() && !this.isLoading());
  readonly resumePreviewVisible = signal<boolean>(false);

  readonly isHighMatch = computed(() => (this.jobMatch()?.matchScore ?? 0) >= 70);
  readonly isGuest = computed(() => this.appService.role() !== 'USER');
  readonly showAuthGate = signal(false);
  readonly lastJobDescription = signal('');

  // ── Chat with AI ─────────────────────────────────────────────────────────────
  readonly chatMessages = signal<ChatMessage[]>([]);
  readonly isChatting = signal(false);

  readonly canSendChat = computed(() =>
    !!this.inputText().trim() && !this.isChatting() && !this.isLoading()
  );

  readonly suggestionChips = computed<string[]>(() => {
    if (!this.hasResult()) return [];
    const chips: string[] = [
      'What do you think about my resume?',
      'Which skills should I focus on?',
      'How do I prepare for this interview?',
    ];
    // Roadmap chip — only when not already done (opt-in per NAV-5)
    if (!this.isGuest() && !this.prepQuestDone()) chips.push('Build my prep roadmap');
    return chips;
  });

  /** Injected SidebarService drives which content panel renders */
  readonly sidebarService = inject(SidebarService);
  /** Convenience alias — template uses activePanel() instead of sidebarService.activeSubNav() */
  readonly activePanel = computed(() => this.sidebarService.activeSubNav());

  // ── Prep Roadmap questionnaire ────────────────────────────────────────────────
  readonly prepQuestActive  = signal<boolean>(false);
  readonly prepQuestStep    = signal<1 | 2 | 3>(1);
  readonly prepTargetCompany = signal<string>('');
  readonly prepDsaLevel     = signal<1 | 2 | 3 | 4 | 5>(3);
  readonly prepSdLevel      = signal<1 | 2 | 3 | 4 | 5>(3);
  readonly prepQuestDone    = signal<boolean>(false);

  // ── Feedback modal ────────────────────────────────────────────────────────────
  readonly showFeedback = signal<boolean>(false);
  private _feedbackTimer: ReturnType<typeof setTimeout> | null = null;
  private _resetSub: Subscription | null = null;

  // Whether roadmap is currently generating (after questionnaire submit)
  readonly isGeneratingRoadmap = signal<boolean>(false);

  readonly analysisSteps = signal<AnalysisStep[]>([
    { key: 'resume',    label: 'Reading your resume',         icon: 'upload_file', status: 'pending' },
    { key: 'questions', label: 'Crafting your prep questions', icon: 'psychology',  status: 'pending' },
    { key: 'done',      label: 'Your analysis is ready!',     icon: 'celebration', status: 'pending' },
  ]);

  readonly canSubmit = computed(
    () => !!this.selectedFile() && !!this.inputText().trim() && !this.isLoading()
  );

  constructor(public override injector: Injector) {
    super(injector);

    // When a different session is selected from the sidebar, load its analysis
    effect(() => {
      const selectedId = this.aiChatService.chatService.selectedSessionId();
      const currentId  = this.currentChatSessionId();
      if (selectedId && selectedId !== currentId && !this.isLoading()) {
        this._loadSessionFromSidebar(selectedId);
      }
    });
  }

  ngOnInit(): void {
    // Listen for "New Analysis" clicks from the sidebar — reset state regardless of URL
    this._resetSub = this.aiChatService.chatService.resetRequested$.subscribe(() => {
      this._resetState();
      this.aiChatService.chatService.deselectSession();
    });

    // Restore roadmap sidebar menu item if one was created in a previous session
    const savedRoadmap = this._getSavedRoadmapMeta();
    if (savedRoadmap) {
      this._addRoadmapSidebarItem(savedRoadmap.id, savedRoadmap.domain);
    }
  }

  ngOnDestroy(): void {
    if (this._feedbackTimer) clearTimeout(this._feedbackTimer);
    if (this._resetSub) this._resetSub.unsubscribe();
  }

  // ── Prep questionnaire methods ────────────────────────────────────────────────

  startPrepQuestionnaire(): void {
    this.prepQuestActive.set(true);
    this.prepQuestStep.set(1);
  }

  prepQuestNext(): void {
    const s = this.prepQuestStep();
    if (s < 3) {
      this.prepQuestStep.set((s + 1) as 1 | 2 | 3);
      return;
    }

    // Step 3 complete — collapse questionnaire and start generating
    this.prepQuestDone.set(true);
    this.prepQuestActive.set(false);
    this.isGeneratingRoadmap.set(true);

    // Add user summary bubble
    const company  = this.prepTargetCompany().trim() || 'a top tech company';
    const userText = `Build my prep roadmap — targeting ${company} · DSA ${this.dsaLevelLabel(this.prepDsaLevel())} · System Design ${this.dsaLevelLabel(this.prepSdLevel())}`;
    this.chatMessages.update(m => [...m, {
      id: Date.now().toString(), role: 'user', text: userText,
    }]);

    // Add loading AI bubble
    const aiId = (Date.now() + 1).toString();
    this.chatMessages.update(m => [...m, {
      id: aiId, role: 'ai', text: '', loading: true,
    }]);

    this.aiChatService.generatePersonalizedRoadmap({
      resumeId:      this.resumeData()?.id,
      sessionId:     this.currentChatSessionId() ?? undefined,
      targetCompany: this.prepTargetCompany().trim() || undefined,
      dsaLevel:      this.prepDsaLevel(),
      sdLevel:       this.prepSdLevel(),
    }).subscribe({
      next: (roadmap) => {
        this.roadmapData.set(roadmap);
        this.isGeneratingRoadmap.set(false);

        // Replace loading bubble with success message
        const reply = `Your personalised 4-week roadmap is ready! 🗺️\n\nI've built it around your skill gaps`
          + (this.prepTargetCompany().trim() ? ` and your goal to join **${this.prepTargetCompany().trim()}**` : '')
          + `. Check the **Prep Roadmap** tab to see your week-by-week plan, or use the new **Prep Roadmap** link in the sidebar anytime.`;
        this.chatMessages.update(msgs =>
          msgs.map(m => m.id === aiId ? { ...m, text: reply, loading: false } : m)
        );

        // Persist messages so the chat history saves this exchange
        this._persistMessages();

        // Add/update sidebar item for quick access
        this._saveRoadmapMeta(roadmap.id, roadmap.domain);
        this._addRoadmapSidebarItem(roadmap.id, roadmap.domain);

        // Switch to roadmap panel via sidebar service
        this.sidebarService.setSubNav('roadmap');
      },
      error: () => {
        this.isGeneratingRoadmap.set(false);
        this.chatMessages.update(msgs =>
          msgs.map(m => m.id === aiId
            ? { ...m, text: 'Sorry, I had trouble generating your roadmap. Please try again.', loading: false }
            : m
          )
        );
      },
    });
  }

  setPrepDsaLevel(level: number): void {
    this.prepDsaLevel.set(level as 1 | 2 | 3 | 4 | 5);
  }

  setPrepSdLevel(level: number): void {
    this.prepSdLevel.set(level as 1 | 2 | 3 | 4 | 5);
  }

  dsaLevelLabel(level: number): string {
    const labels: Record<number, string> = {
      1: 'Beginner', 2: 'Basic', 3: 'Intermediate', 4: 'Advanced', 5: 'Expert',
    };
    return labels[level] ?? '';
  }

  // ── Phase 8: Gap practice completion ─────────────────────────────────────────

  /** Called when GapPracticeComponent emits practiceComplete.
   *  Navigates back to the gap tab and refreshes the analysis so the
   *  updated readinessScore (calculated server-side from practice answers) is shown. */
  onPracticeComplete(_event: { avgScore: number }): void {
    this.sidebarService.setSubNav('gap');

    const gapId = this.gapAnalysis()?.id;
    if (gapId) {
      this.aiChatService.getGapAnalysis(gapId).subscribe({
        next: (updated) => this.gapAnalysis.set(updated),
        error: () => { /* non-fatal — existing data stays on screen */ },
      });
    }
  }

  triggerFileInput(): void {
    document.getElementById('resume-upload')?.click();
  }

  onFileSelected(event: Event): void {
    const el = event.target as HTMLInputElement;
    this._handleFile(el.files?.[0] ?? null);
    el.value = '';
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(true);
  }

  onDragLeave(): void {
    this.isDragOver.set(false);
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragOver.set(false);
    const file = event.dataTransfer?.files?.[0] ?? null;
    this._handleFile(file);
  }

  private _handleFile(file: File | null): void {
    if (!file) return;

    const validTypes = [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ];

    if (!validTypes.includes(file.type)) {
      this.errorMessage.set('Only PDF, DOC, or DOCX files are supported.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      this.errorMessage.set('File must be 5MB or less.');
      return;
    }

    this.errorMessage.set(null);
    this.selectedFile.set(file);
    this.resumePreviewVisible.set(true);
  }

  removeFile(): void {
    this.selectedFile.set(null);
  }

  runAnalysis(): void {
    const file = this.selectedFile();
    const jd = this.inputText().trim();
    if (!file || !jd || this.isLoading()) return;

    this._resetState();
    this.lastJobDescription.set(jd);
    this.isLoading.set(true);
    this._setStepStatus('resume', 'active');

    // Create a chat session for this analysis (will be saved with results when done)
    this._createChatSessionForAnalysis(jd);

    // Clear input like chat apps (ChatGPT, Claude)
    this.inputText.set('');
    this.selectedFile.set(null);
    if (this.composerTextareaRef?.nativeElement) {
      this.composerTextareaRef.nativeElement.style.height = 'auto';
    }

    // Single POST — file + jobDescription sent together, streamed back
    this.aiChatService.streamCareerPipelineWithFile(file, jd).subscribe({
      next: (event) => this._handleStreamEvent(event),
      error: (err) => {
        console.error('[Pipeline] stream error', err);
        this.errorMessage.set('Something went wrong. Please try again.');
        this.isLoading.set(false);
      },
    });
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (this.hasResult()) {
        this.sendChatMessage();
      } else {
        this.runAnalysis();
      }
    }
  }

  sendChatMessage(text?: string): void {
    const msg = (text ?? this.inputText()).trim();
    if (!msg || this.isChatting()) return;

    // Clear input
    this.inputText.set('');
    if (this.composerTextareaRef?.nativeElement) {
      this.composerTextareaRef.nativeElement.style.height = 'auto';
    }

    // Add user bubble immediately
    const userMsg: ChatMessage = { id: Date.now().toString(), role: 'user', text: msg };
    this.chatMessages.update(msgs => [...msgs, userMsg]);

    // Add loading AI bubble
    const aiId = (Date.now() + 1).toString();
    this.chatMessages.update(msgs => [...msgs, { id: aiId, role: 'ai', text: '', loading: true }]);
    this.isChatting.set(true);

    this.aiChatService.chatService.sendMessage(msg, this.currentChatSessionId()).subscribe({
      next: (res) => {
        const reply = res?.reply ?? 'I couldn\'t generate a response. Please try again.';
        this.chatMessages.update(msgs =>
          msgs.map(m => m.id === aiId ? { ...m, text: reply, loading: false } : m)
        );
        this.isChatting.set(false);
        // Persist updated messages
        this._persistMessages();
      },
      error: () => {
        this.chatMessages.update(msgs =>
          msgs.map(m => m.id === aiId
            ? { ...m, text: 'Sorry, I couldn\'t respond right now. Please try again.', loading: false }
            : m
          )
        );
        this.isChatting.set(false);
      },
    });
  }

  sendSuggestion(prompt: string): void {
    // "Build my prep roadmap" chip triggers the inline questionnaire (NAV-5)
    if (prompt === 'Build my prep roadmap') {
      this.startPrepQuestionnaire();
      return;
    }
    this.sendChatMessage(prompt);
  }

  onTextareaInput(event: Event): void {
    const el = event.target as HTMLTextAreaElement;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 150)}px`;
  }

  private _handleStreamEvent(event: any): void {
    if (!event) return;

    // Backend sends terminal events (done/error) as SSE event name via _event,
    // and pipeline step events as data.type inside the 'pipeline' SSE event.
    const eventName = event._event;
    const stepType  = event.type;

    // ── Terminal events ───────────────────────────────────────────────────────
    if (eventName === 'done' || stepType === 'done') {
      this._setStepStatus('done', 'done');
      this.isLoading.set(false);
      // Save analysis results to chat session
      this._saveAnalysisResults();
      return;
    }

    if (eventName === 'error' || stepType === 'error') {
      this.errorMessage.set(event.message ?? 'Pipeline failed.');
      this.isLoading.set(false);
      return;
    }

    // ── Pipeline step events ──────────────────────────────────────────────────
    switch (stepType) {
      case 'resume':
        if (event.status === 'started') {
          this._setStepStatus('resume', 'active');
        } else if (event.status === 'completed') {
          this.resumeData.set(event.data);
          this._setStepStatus('resume', 'done');
          this._setStepStatus('questions', 'active');
        } else if (event.status === 'failed') {
          this._setStepStatus('resume', 'failed');
          this.errorMessage.set(event.message ?? 'Resume parsing failed.');
          this.isLoading.set(false);
        }
        break;

      case 'jobMatch':
        if (event.status === 'completed') {
          this.jobMatch.set(this._normalizeJobMatch(event.data));
        }
        break;

      case 'questions':
        if (event.status === 'started') {
          this._setStepStatus('questions', 'active');
        } else if (event.status === 'completed') {
          this.questions.set(this._normalizeQuestions(event.data));
          this._setStepStatus('questions', 'done');
        }
        break;

      case 'prepRoadmap':
        // Silently store roadmap data — not shown in stepper
        if (event.status === 'completed' && event.data) {
          this.roadmapData.set(event.data);
        }
        break;

      // Phase 8 — Gap Analysis
      case 'gap':
        if (event.status === 'started') {
          this.isGapLoading.set(true);
        } else if (event.status === 'completed' && event.data) {
          this.gapAnalysis.set(event.data);
          this.isGapLoading.set(false);
          // Patch gapAnalysisId into the active chat session so sidebar sub-nav appears
          const gapId = event.data?.id;
          const sid   = this.currentChatSessionId();
          if (gapId && sid) {
            this.aiChatService.chatService.chatSessions.update(sessions =>
              sessions.map(s => s.id === sid ? { ...s, gapAnalysisId: gapId } : s)
            );
          }
        } else if (event.status === 'failed') {
          this.isGapLoading.set(false);
        }
        break;
    }
  }

  private _setStepStatus(key: AnalysisStep['key'], status: AnalysisStep['status']): void {
    this.analysisSteps.update(steps =>
      steps.map(s => s.key === key ? { ...s, status } : s)
    );
  }

  private _normalizeQuestions(raw: any): InterviewQuestion[] {
    if (!raw) {
      console.warn('[Pipeline] No questions data received');
      return [];
    }

    try {
      const list = raw.data?.questions ?? raw.questions ?? (Array.isArray(raw) ? raw : []);

      if (!Array.isArray(list)) {
        console.warn('[Pipeline] Questions list is not an array:', list);
        return [];
      }

      return list
        .map((item: any) => {
          if (typeof item === 'string') {
            return { question: item };
          }
          return {
            category: item.category || '',
            question: item.question || '',
            difficulty: item.difficulty || 'medium',
            type: item.type || 'conceptual',
            followUp: item.followUp,
            expectedKeyPoints: Array.isArray(item.expectedKeyPoints) ? item.expectedKeyPoints : []
          };
        })
        .filter((q: InterviewQuestion) => !!q.question?.trim());
    } catch (err: any) {
      console.error('[Pipeline] Error normalizing questions:', err);
      return [];
    }
  }

  private _normalizeJobMatch(raw: any): JobMatchData | null {
    if (!raw) {
      console.warn('[Pipeline] No job match data received');
      return null;
    }

    try {
      return {
        matchScore: Math.min(100, Math.max(0, Number(raw.matchScore ?? 0))),
        matchedSkills: Array.isArray(raw.matchedSkills) ? raw.matchedSkills.filter((s: any) => typeof s === 'string') : [],
        missingSkills: Array.isArray(raw.missingSkills) ? raw.missingSkills.filter((s: any) => typeof s === 'string') : [],
        summary: String(raw.summary ?? '').trim(),
      };
    } catch (err: any) {
      console.error('[Pipeline] Error normalizing job match:', err);
      return null;
    }
  }

  private _resetState(): void {
    this.resumeData.set(null);
    this.questions.set([]);
    this.jobMatch.set(null);
    this.roadmapData.set(null);
    this.gapAnalysis.set(null);      // Phase 8
    this.isGapLoading.set(false);   // Phase 8
    this.resumePreviewVisible.set(false);
    this.errorMessage.set(null);
    this.currentChatSessionId.set(null);
    this.lastJobDescription.set('');
    this.sidebarService.resetNav();
    this.chatMessages.set([]);
    this.isChatting.set(false);
    // Prep questionnaire reset
    this.prepQuestActive.set(false);
    this.prepQuestStep.set(1);
    this.prepTargetCompany.set('');
    this.prepDsaLevel.set(3);
    this.prepSdLevel.set(3);
    this.prepQuestDone.set(false);
    this.isGeneratingRoadmap.set(false);
    // Cancel any pending feedback timer
    if (this._feedbackTimer) {
      clearTimeout(this._feedbackTimer);
      this._feedbackTimer = null;
    }
    this.analysisSteps.set([
      { key: 'resume',    label: 'Reading your resume',         icon: 'upload_file', status: 'pending' },
      { key: 'questions', label: 'Crafting your prep questions', icon: 'psychology',  status: 'pending' },
      { key: 'done',      label: 'Your analysis is ready!',     icon: 'celebration', status: 'pending' },
    ]);
  }

  // ── Create chat session for this analysis ────────────────────────────────────

  private _createChatSessionForAnalysis(jobDescription: string): void {
    // Use ChatService directly to create session with job description
    this.aiChatService.chatService.createSession('New Chat', jobDescription).subscribe({
      next: (res) => {
        const session = res?.data;
        if (session?.id) {
          this.currentChatSessionId.set(session.id);
          // Update chat service to reflect new session
          this.aiChatService.chatService.chatSessions.update(sessions => [session, ...sessions]);
          this.aiChatService.chatService.selectSession(session.id);
        }
      },
      error: (err) => {
        console.error('[Chat] Failed to create session:', err);
      }
    });
  }

  // ── Save analysis results to chat session ────────────────────────────────────

  private _saveAnalysisResults(): void {
    const sessionId = this.currentChatSessionId();
    if (!sessionId) return;

    const match = this.jobMatch();
    const qs = this.questions();

    const results = {
      resumeId: this.resumeData()?.id,
      matchScore: match?.matchScore,
      matchedSkills: match?.matchedSkills,
      missingSkills: match?.missingSkills,
      summary: match?.summary,
      questions: qs,
    };

    this.aiChatService.chatService.saveAnalysisResults(sessionId, results).subscribe({
      error: () => {},
    });

    // Trigger feedback modal for authenticated users after 5 minutes
    if (!this.isGuest() && !localStorage.getItem('prepai_feedback_done')) {
      if (this._feedbackTimer) clearTimeout(this._feedbackTimer);
      this._feedbackTimer = setTimeout(() => {
        this.showFeedback.set(true);
      }, 5 * 60 * 1000);
    }
  }

  // ── Load session details from sidebar click ───────────────────────────────────

  private _loadSessionFromSidebar(sessionId: string): void {
    this.aiChatService.chatService.getSessionDetails(sessionId).subscribe({
      next: (res) => {
        const session = res?.data ?? res;
        if (!session) return;

        // Reset state first so old results don't bleed through
        this._resetState();
        this.currentChatSessionId.set(sessionId);
        this.errorMessage.set(null);
        this.sidebarService.resetNav();

        // Restore job description so Cover Letter and Tailor Resume can auto-generate
        this.lastJobDescription.set(session.jobDescription ?? '');

        if (session.questions?.length) {
          this.questions.set(this._normalizeQuestions(session));
        }

        if (session.matchScore != null) {
          this.jobMatch.set({
            matchScore: session.matchScore,
            matchedSkills: session.matchedSkills ?? [],
            missingSkills: session.missingSkills ?? [],
            summary: session.summary ?? '',
          });
          // Restore resumeData with id so ATS/Cover Letter/Tailor tabs reappear
          this.resumeData.set({
            id: session.resumeId ?? undefined,
            name: session.title,
          });
          this.resumePreviewVisible.set(true);
        }

        // Restore persisted chat messages (fix 3)
        const rawMessages: any[] = Array.isArray(session.messages) ? session.messages : [];
        const restored = rawMessages
          .filter(m => m?.role && m?.text)
          .map((m: any, i: number) => ({
            id: `hist-${i}-${Date.now()}`,
            role: m.role as 'user' | 'ai',
            text: m.text,
          }));
        this.chatMessages.set(restored);

        // Restore roadmap if one was saved in this session
        if (session.roadmapId) {
          this.aiChatService.getRoadmap(session.roadmapId).subscribe({
            next: (roadmap) => {
              this.roadmapData.set(roadmap);
              this.prepQuestDone.set(true);
              this._addRoadmapSidebarItem(session.roadmapId, roadmap?.domain);
            },
            error: () => {},
          });
        }

        // Phase 8 — restore gap analysis if one was saved in this session
        if ((session as any).gapAnalysisId) {
          this.isGapLoading.set(true);
          this.aiChatService.getGapAnalysis((session as any).gapAnalysisId).subscribe({
            next: (gap) => {
              this.gapAnalysis.set(gap);
              this.isGapLoading.set(false);
              // Ensure sidebar sub-nav reflects gapAnalysisId
              this.aiChatService.chatService.chatSessions.update(sessions =>
                sessions.map(s => s.id === sessionId
                  ? { ...s, gapAnalysisId: (session as any).gapAnalysisId }
                  : s
                )
              );
            },
            error: () => { this.isGapLoading.set(false); },
          });
        }
      },
      error: (err) => {
        console.error('[Chat] Failed to load session details:', err);
      }
    });
  }

  // ── Message persistence helpers ───────────────────────────────────────────────

  private _persistMessages(): void {
    const sessionId = this.currentChatSessionId();
    if (!sessionId || this.isGuest()) return;
    // Only save non-loading messages
    const toSave = this.chatMessages()
      .filter(m => !m.loading)
      .map(m => ({ role: m.role, text: m.text, timestamp: new Date().toISOString() }));
    this.aiChatService.chatService.saveAnalysisResults(sessionId, { messages: toSave } as any)
      .subscribe({ error: () => {} });
  }

  // ── Roadmap sidebar helpers ───────────────────────────────────────────────────

  private _addRoadmapSidebarItem(roadmapId: string, domain: string = 'fullstack'): void {
    // Patch roadmapId into the active session in chatSessions signal so sidebar sub-nav appears
    const sessionId = this.currentChatSessionId();
    if (sessionId) {
      this.aiChatService.chatService.chatSessions.update(sessions =>
        sessions.map(s => s.id === sessionId ? { ...s, roadmapId } : s)
      );
    }

    // Keep global sidebar menu item for quick access (backward compat + new-session case)
    this.removeMenuItem('prep-roadmap');
    this.addMenuItem({
      label: 'Prep Roadmap',
      icon: 'route',
      key: 'prep-roadmap',
      tooltip: `Your personalised ${domain} prep roadmap`,
      action: () => {
        this.aiChatService.getRoadmap(roadmapId).subscribe({
          next: (roadmap) => {
            this.roadmapData.set(roadmap);
            this.prepQuestDone.set(true);
            this.sidebarService.setSubNav('roadmap');
            this.router.navigate(['/']);
          },
          error: () => {},
        });
      },
    });
  }

  private _saveRoadmapMeta(id: string, domain: string): void {
    try {
      localStorage.setItem('prepai_roadmap', JSON.stringify({ id, domain }));
    } catch (_) {}
  }

  private _getSavedRoadmapMeta(): { id: string; domain: string } | null {
    try {
      const raw = localStorage.getItem('prepai_roadmap');
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (_) { return null; }
  }
}