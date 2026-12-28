import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { AppService, ChatGroup, ChatJsonMessage } from './app.service';
import { SseService } from './sse.service';
import { ChatService } from './chat.service';

export interface ChatSessionDto extends ChatGroup {
  messages: ChatJsonMessage[];
}

export interface UsageSummary {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalCost: number;
}

export interface UsageTrend {
  date: string;
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  requests: number;
}

export interface ModelBreakdown {
  model: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  requests: number;
}

export interface RoleBlock {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  requests: number;
}

export interface SessionSummary {
  sessionId: string;
  date: string;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  requests: number;
  model: string;
}

export interface AllTimeBlock {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalRequests: number;
  totalCost: number;
}

export interface UsageResponse {
  summary: UsageSummary;
  trend: UsageTrend[];
  byModel: ModelBreakdown[];
  byRole: { admin: RoleBlock; guest: RoleBlock };
  sessions: SessionSummary[];
  allTime: AllTimeBlock;
}

export interface BalanceResponse {
  source: 'openai' | 'supabase';
  totalUsedUSD: number;
  hardLimitUSD: number | null;
  remainingUSD: number | null;
  remainingPct: number | null;
}

export interface ResumeData {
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

export interface SavedResumeSummary {
  id: string;
  fileName?: string;
  name?: string;
  seniorityLevel?: string;
  skills: string[];
  skillCount: number;
  createdAt: string;
}

export interface ResumeUploadResponse {
  statusCode?: number;
  message?: string;
  data?: ResumeData;
  id?: string;
  name?: string;
  skills?: string[];
  experience?: string;
}

export interface InterviewQuestion {
  id?: number;
  category?: string;
  question: string;
  questionText?: string;
  questionType?: 'single' | 'multi' | 'text' | string;
  difficulty?: 'easy' | 'medium' | 'hard' | string;
  type?: 'conceptual' | 'coding' | 'scenario' | 'system-design' | string;
  targetSkill?: string;
  sourceClaim?: string;
  evaluationCriteria?: string[] | string;
  options?: string[];
  correctOptionIndex?: number;
  correctOptionIndices?: number[];
  selectedOptionIndex?: number | null;
  voiceAudioPath?: string | null;
  followUp?: string;
  expectedKeyPoints?: string[];
}

export interface AssessmentAnswerInput {
  questionIndex: number;
  selectedOptionIndices?: number[];
  textAnswer?: string;
}

export interface AssessmentGradedAnswer {
  questionIndex: number;
  questionType: 'single' | 'multi' | 'text' | string;
  question: string;
  targetSkill?: string;
  difficulty?: string;
  sourceClaim?: string;
  evaluationCriteria?: string[];
  options?: string[];
  selectedOptionIndices?: number[];
  correctOptionIndices?: number[];
  answer?: string;
  textAnswer?: string;
  isCorrect: boolean;
  score: number;
  feedback: string;
  improvements?: string[];
  improvedAnswer?: string;
  tabSwitches?: number;
}

export interface AssessmentAttempt {
  id: string;
  resumeId?: string | null;
  avgScore: number;
  percentage: number;
  correctCount: number;
  totalQuestions: number;
  durationSeconds: number;
  tabSwitches: number;
  completedAt: string;
  answers: AssessmentGradedAnswer[];
}

export interface QuestionResponse {
  statusCode?: number;
  message?: string;
  data?: { id?: string; questions?: string[] | InterviewQuestion[] };
  questions?: string[] | InterviewQuestion[];
}

export interface SkillGap {
  skill:       string;
  priority:    string;   // critical | high | medium
  evidence:    string;   // exact JD phrase that requires this skill
  closestHave?: string | null;
  similarity?: number;
}

export interface PrepPackQuestion { question: string; category: string; difficulty: string; }
export interface PrepPackFocus { area: string; why: string; }
export interface PrepPack {
  company:       string;
  role:          string;
  brief:         string;
  values:        string[];
  interviewLoop: string[];
  focusAreas:    PrepPackFocus[];
  questions:     PrepPackQuestion[];
  tips:          string[];
}

export interface PrepPlanConcept {
  title: string;
  explanation: string;
  whyUseIt?: string;
  whereUsed?: string;
  benefitsAndImpact?: string;
  fileName?: string;
  codeSnippet?: string;
  codeWalkthrough?: string[];
  keyTakeaway?: string;
}

export interface PrepPlanQa {
  question: string;
  strongAnswer: string;
}

export interface PrepPlanQuizQuestion {
  conceptTag?: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface PrepPlanQuizAttempt {
  attemptNumber: number;
  takenAt: string;
  score: number;
  total: number;
  timedOut: boolean;
  selections: number[];
}

export interface PrepPlanStudyGuide {
  overview: string;
  keyConcepts: PrepPlanConcept[];
  commonPitfalls: string[];
  interviewQuestions?: PrepPlanQa[];
  quiz?: PrepPlanQuizQuestion[];
  quizDurationSeconds?: number;
  quizAttempts?: PrepPlanQuizAttempt[];
  practicePrompt: string;
  generatedAt?: string;
}

export interface PrepPlanDay {
  day: number;
  topic: string;
  subtopics: string[];
  goal: string;
  estimatedMinutes: number;
  difficulty: string;
  studyGuide?: PrepPlanStudyGuide | null;
}

export interface PrepPlanProgressItem {
  week: number;
  taskIndex: number;
  completedAt?: string | null;
}

export interface PrepPlanSummary {
  id: string;
  resumeId?: string | null;
  domain: string;
  targetRole: string;
  completedCount: number;
  totalCount: number;
  createdAt: string;
}

export interface PrepPlanDetail extends PrepPlanSummary {
  week1: PrepPlanDay[];
  week2: PrepPlanDay[];
  week3: PrepPlanDay[];
  week4: PrepPlanDay[];
  matchedSkills: string[];
  missingSkills: string[];
  progress: PrepPlanProgressItem[];
}

export interface CodeReview {
  score:           number;
  correctness:     string;
  timeComplexity:  string;
  spaceComplexity: string;
  edgeCases:       string[];
  issues:          string[];
  improvements:    string[];
  improvedCode:    string;
  language:        string;
}

export interface JobMatchData {
  matchScore:        number;
  matchedSkills:     string[];
  missingSkills:     string[];
  niceToHaveSkills?: string[];  // Phase 9 LLM-1 — returned by upgraded matchJob prompt
  summary:           string;
  gaps?:             SkillGap[]; // Phase 13.3 — per-gap criticality + JD evidence quotes
  method?:           string;     // "grounded" | "llm" | "resume_audit"
  inferredRole?:     string;     // populated in Resume-Only Audit mode (no JD)
}

export interface JobMatchResponse {
  statusCode?: number;
  message?: string;
  data?: JobMatchData;
  matchScore?: number;
  missingSkills?: string[];
  summary?: string;
}

export interface CareerPipelineResponse {
  statusCode: number;
  message: string;
  data: {
    resume: ResumeUploadResponse | null;
    jobMatch: JobMatchData | null;
    questions: QuestionResponse | null;
  };
}


// Job listing shape returned by searchJobs
export interface JobListing {
  id: string;
  title: string;
  company: string;
  location: string;
  type: string;
  salary?: string;
  tags: string[];
  url: string;
  postedAt?: string;
  matchScore?: number;
  scoreReason?: string;
  source?: 'jsearch' | 'adzuna' | 'remoteok' | 'hn' | 'remotive' | string;
  description?: string;
}

// Job Tracker entry (Phase 5c)
export interface JobTrackerEntry {
  id: string;
  title: string;
  company: string;
  location?: string;
  url?: string;
  description?: string;
  salary?: string;
  source?: string;
  status: string;
  priority: string;
  notes?: string;
  appliedAt?: string;
  deadline?: string;
  matchScore?: number;
  scoreReason?: string;
  resumeId?: string;   // Phase 15.1 — resume used for this application
  createdAt: string;
  updatedAt: string;
}

// Phase 15.2 — outcome-driven recommendations
export interface OutcomeRec { tone: 'positive' | 'warning' | 'info'; icon: string; title: string; detail: string; }
export interface OutcomeRecommendations { hasData: boolean; recommendations: OutcomeRec[]; }

// Phase 15.1 — application outcome analytics ("what got callbacks")
export interface OutcomeBand { band: string; applied: number; callbacks: number; callbackRate: number; }
export interface OutcomeResume { resumeId: string; resumeName: string; applied: number; callbacks: number; offers: number; callbackRate: number; }
export interface JobOutcomes {
  funnel: { tracked: number; applied: number; callbacks: number; offers: number; rejected: number };
  callbackRate: number;
  offerRate: number;
  byMatchBand: OutcomeBand[];
  byResume: OutcomeResume[];
  insight: string | null;
}

// Outreach draft (Phase 5d)
export interface OutreachDraft {
  id: string;
  jobTrackerId: string;
  recipientName?: string;
  recipientRole?: string;
  channel: string;
  tone: string;
  draft: string;
  isApproved: boolean;
  createdAt: string;
}

// SSE event shapes emitted by streamCareerPipelineWithFile
export interface PipelineStreamEvent {
  type?: 'resume' | 'jobMatch' | 'questions' | 'prepRoadmap' | 'gap' | 'done' | 'error';
  status?: 'started' | 'completed' | 'failed';
  data?: any;
  message?: string;
  step?: string;
  success?: boolean;
  _event?: string;
}

// ── Phase 6: Prep Roadmap ─────────────────────────────────────────────────────

export interface PrepRoadmapTask {
  day: number;
  task: string;
  resource?: string;
  estimatedHours: number;
  completed?: boolean;
}

export interface PrepRoadmapData {
  id: string;
  domain: string;
  week1: PrepRoadmapTask[];
  week2: PrepRoadmapTask[] | null;
  week3: PrepRoadmapTask[] | null;
  week4: PrepRoadmapTask[] | null;
  locked?: boolean;
  matchedSkills: string[];
  missingSkills: string[];
}

// ── Phase 8: Gap Analysis (Core Loop) ────────────────────────────────────────

export type GapPriority = 'critical' | 'high' | 'medium';

export interface BlockingSkill {
  skill:    string;
  reason:   string;
  priority: GapPriority;
}

export interface NiceToHaveSkill {
  skill:  string;
  reason: string;
}

export interface GapAnalysisData {
  id:             string;
  blocking:       BlockingSkill[];
  niceToHave:     NiceToHaveSkill[];
  summary:        string;
  readinessScore: number;
  practiceSession?: GapPracticeSessionData | null;
}

export interface GapPracticeQuestion {
  skill:             string;
  question:          string;
  expectedKeyPoints: string[];
}

export interface GapAnswerData {
  id:             string;
  skill:          string;
  question:       string;
  answer:         string;
  score:          number;
  feedback:       string;
  improvedAnswer?: string;
  createdAt:      string;
}

export interface GapPracticeSessionData {
  id:             string;
  gapAnalysisId:  string;
  questions:      GapPracticeQuestion[];
  status:         'in_progress' | 'completed';
  avgScore:       number;
  completedCount: number;
  answers:        GapAnswerData[];
}

export interface GapAnswerResult {
  id:              string;
  score:           number;
  feedback:        string;
  improvedAnswer?: string;
  completedCount:  number;
  avgScore:        number;
  sessionComplete: boolean;
}

// ── Phase 6: Resume Document (Builder) ───────────────────────────────────────

export interface ResumeDocument {
  id: string;
  userId?: string;
  resumeId?: string;
  title: string;
  template: string;
  colorScheme?: string;       // hex accent colour — user-customisable (default #22c55e)
  isPublished: boolean;
  personalInfo: any;
  summary: any;
  experience: any[];
  education: any[];
  skills: any[];
  certifications: any[];
  projects: any[];
  languages: any[];
  customSections: any[];
  sectionOrder?: string[];    // user can reorder sections
  hiddenSections?: string[];  // user can toggle sections off
  atsScore?: number;
  lastAtsScan?: string;
  targetJobDescription?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ResumeDocumentVersion {
  id: string;
  documentId: string;
  versionNumber: number;
  snapshot?: any;
  label?: string;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class ChatApiService {
  private readonly appService = inject(AppService);
  private readonly sseService = inject(SseService);
  readonly chatService = inject(ChatService);  // Made public for home component
  private readonly api = this.appService.api;

  constructor(private http: HttpClient) {}

  // ── Resume ──────────────────────────────────────────────────────────────────

  listSavedResumes(): Observable<SavedResumeSummary[]> {
    return this.http.get<any>(`${this.api.resume}/mine`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r ?? []));
  }

  deleteSavedResume(resumeId: string): Observable<void> {
    return this.http.delete<void>(`${this.api.resume}/${encodeURIComponent(resumeId)}`, { withCredentials: true });
  }

  uploadResume(file: File): Observable<ResumeUploadResponse> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    return this.http.post<ResumeUploadResponse>(`${this.api.resume}/upload`, fd, {
      withCredentials: true,
    });
  }

  getParsedResume(resumeId: string): Observable<any> {
    return this.http.get<any>(`${this.api.resume}/${encodeURIComponent(resumeId)}`, { withCredentials: true })
      .pipe(map(response => response?.data ?? response));
  }

  // ── Interview ───────────────────────────────────────────────────────────────

  /** Generates resume-grounded assessment questions (used by initial pipeline and on-demand report retry). */
  generateQuestions(skills: string[], resumeId?: string | null): Observable<QuestionResponse> {
    const payload: Record<string, unknown> = { skills };
    if (resumeId) payload['resumeId'] = resumeId;
    return this.http.post<QuestionResponse>(
      `${this.api.interview}/questions`,
      payload,
      { withCredentials: true }
    );
  }

  // ── Job ─────────────────────────────────────────────────────────────────────

  matchJob(skills: string[], jobDescription: string): Observable<JobMatchResponse> {
    return this.http.post<JobMatchResponse>(
      `${this.api.job}/match`,
      { skills, jobDescription },
      { withCredentials: true }
    );
  }


  searchJobs(payload: {
    skills: string[];
    resumeSummary: string;
    seniority: string;
    location?: string;
    matchScore: number;
    jobDescription?: string;
  }): Observable<JobListing[]> {
    return this.http.post<any>(
      `${this.api.job}/search`,
      payload,
      { withCredentials: true }
    ).pipe(
      map(res => res?.data ?? res ?? [])
    );
  }

  // ── Job Tracker (5c) ─────────────────────────────────────────────────────────

  saveJob(dto: Partial<JobTrackerEntry>): Observable<JobTrackerEntry> {
    return this.http.post<JobTrackerEntry>(`${this.api.job}/tracker`, dto, { withCredentials: true });
  }

  getTrackerJobs(filters?: { status?: string; priority?: string }): Observable<JobTrackerEntry[]> {
    return this.http.get<JobTrackerEntry[]>(`${this.api.job}/tracker`, {
      params: filters as any,
      withCredentials: true,
    });
  }

  // Phase 15.1 — outcome analytics ("what got callbacks")
  getJobOutcomes(): Observable<JobOutcomes> {
    return this.http.get<any>(`${this.api.job}/outcomes`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  // Phase 15.2 — outcome-driven recommendations (optionally tailored to a match score)
  getJobRecommendations(matchScore?: number): Observable<OutcomeRecommendations> {
    const q = matchScore != null ? `?matchScore=${matchScore}` : '';
    return this.http.get<any>(`${this.api.job}/recommendations${q}`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  // Phase 15.3 — submit user feedback (open to guests; links to user if signed in)
  submitFeedback(dto: {
    parsingAccuracyRating: number;
    questionRelevanceRating: number;
    overallSatisfaction: number;
    frictionComments: string;
    targetMissingFeatures: string;
    page?: string;
  }): Observable<any> {
    return this.http.post<any>(`${this.api.base}/feedback/submit`, dto, { withCredentials: true });
  }

  updateTrackerJob(id: string, dto: Partial<JobTrackerEntry>): Observable<JobTrackerEntry> {
    return this.http.patch<JobTrackerEntry>(`${this.api.job}/tracker/${id}`, dto, { withCredentials: true });
  }

  deleteTrackerJob(id: string): Observable<void> {
    return this.http.delete<void>(`${this.api.job}/tracker/${id}`, { withCredentials: true });
  }

  // ── Outreach Drafts (5d) ─────────────────────────────────────────────────────

  generateOutreachDraft(dto: {
    jobTrackerId: string;
    resumeId: string;
    recipientName?: string;
    recipientRole?: string;
    channel: string;
    tone: string;
  }): Observable<OutreachDraft> {
    return this.http.post<OutreachDraft>(`${this.api.job}/outreach/draft`, dto, { withCredentials: true });
  }

  getOutreachDrafts(jobTrackerId: string): Observable<OutreachDraft[]> {
    return this.http.get<OutreachDraft[]>(`${this.api.job}/outreach/${jobTrackerId}`, { withCredentials: true });
  }

  // ── Career Pipeline (non-streaming) ─────────────────────────────────────────

  runCareerPipeline(file: File, jobDescription: string): Observable<CareerPipelineResponse> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('jobDescription', jobDescription);
    return this.http.post<CareerPipelineResponse>(`${this.api.career}/pipeline`, fd, {
      withCredentials: true,
    });
  }

  // ── Career Pipeline (streaming) ──────────────────────────────────────────────
  //
  // Single call — sends file + jobDescription together as multipart/form-data,
  // receives SSE stream back. Uses SseService.connectWithPost() internally.
  //
  // Event contract (matches backend career.service.ts):
  //   { type: 'resume'|'jobMatch'|'questions', status: 'started'|'completed'|'failed', data?, message? }
  //   { type: 'done', ... }
  //   { type: 'error', message, step }

  streamCareerPipelineWithFile(file: File, jobDescription: string): Observable<PipelineStreamEvent> {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('jobDescription', jobDescription);
    return this.sseService.connectWithPost(`${this.api.career}/pipeline/stream`, fd);
  }

  streamCareerPipelineWithSavedResume(resumeId: string, jobDescription: string): Observable<PipelineStreamEvent> {
    const fd = new FormData();
    fd.append('resumeId', resumeId);
    fd.append('jobDescription', jobDescription);
    return this.sseService.connectWithPost(`${this.api.career}/pipeline/stream`, fd);
  }

  // ── Misc ────────────────────────────────────────────────────────────────────

  optimizeResume(payload: any) {
    return this.http.post(`${this.api.career}/optimize-resume`, payload, { withCredentials: true });
  }

  matchExistingResumeToJd(payload: {
    resumeId: string;
    jobDescription: string;
    chatSessionId?: string | null;
  }): Observable<{ jobMatch: JobMatchData; gapAnalysis: GapAnalysisData | null }> {
    return this.http.post<any>(
      `${this.api.career}/match-jd`,
      payload,
      { withCredentials: true },
    ).pipe(map(res => res?.data ?? res));
  }

  evaluateAnswer(payload: any) {
    return this.http.post(`${this.api.interview}/evaluate-answer`, payload, { withCredentials: true });
  }

  saveQuestionOption(questionSetId: string, questionIndex: number, selectedOptionIndex: number) {
    return this.http.post(`${this.api.interview}/question-sets/${encodeURIComponent(questionSetId)}/answer`, {
      questionIndex,
      selectedOptionIndex,
    }, { withCredentials: true });
  }

  // ── Chat Sessions (using new ChatService) ───────────────────────────────────

  createSession(title: string = 'New Chat'): Observable<any> {
    return this.chatService.createSession(title);
  }

  getSessions(): Observable<any> {
    return this.chatService.getSessions();
  }

  updateSession(id: string, title: string): Observable<any> {
    return this.chatService.updateSession(id, title);
  }

  deleteSession(id: string): Observable<any> {
    return this.chatService.deleteSession(id);
  }

  // ── Legacy Methods (kept for backward compatibility, deprecated) ─────────────

  getSession(id: string): Observable<ChatSessionDto> {
    return this.appService.getChatGroupById(id) as Observable<ChatSessionDto>;
  }

  saveMessage(sessionId: string | null, sender: 'user' | 'bot', message: string): Observable<any> {
    const userId = this.appService.getCurrentUserId();
    const payload: { sessionId?: string; sender: 'user' | 'bot'; message: string; userId?: string } = { sender, message };
    if (sessionId) payload.sessionId = sessionId;
    if (userId)    payload.userId = userId;
    return this.http.post(`${this.api.chatSessions}/message`, payload, { withCredentials: true });
  }

  getUsage(params?: { userId?: string; sessionId?: string; range?: string }) {
    return this.http.get<UsageResponse>(`${this.api.chatSessions}/usage`, {
      params: params as any,
      withCredentials: true,
    });
  }

  getBalance(): Observable<BalanceResponse> {
    return this.http.get<BalanceResponse>(`${this.api.chatSessions}/balance`, {
      withCredentials: true,
    });
  }

  getMessages(sessionId: string): Observable<ChatSessionDto[]> {
    return this.appService.getChatMessages(sessionId) as Observable<ChatSessionDto[]>;
  }

  // ── Phase 6: Prep Roadmap ───────────────────────────────────────────────────

  // ── Generate personalised roadmap from questionnaire ───────────────────────

  generatePersonalizedRoadmap(dto: {
    resumeId?: string;
    sessionId?: string;
    targetCompany?: string;
    dsaLevel?: number;
    sdLevel?: number;
  }): Observable<any> {
    return this.http.post<any>(
      `${this.api.career}/roadmap/generate`,
      dto,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  markRoadmapProgress(roadmapId: string, week: number, taskIndex: number, completed: boolean): Observable<void> {
    return this.http.post<void>(
      `${this.api.career}/roadmap/${roadmapId}/progress`,
      { week, taskIndex, completed },
      { withCredentials: true },
    );
  }

  // ── Sprint 2 Point #6: 4-Week Daily Prep Plan ───────────────────────────────

  getUserPrepPlans(): Observable<{ plans: PrepPlanSummary[]; activePlan: PrepPlanDetail | null }> {
    return this.http.get<any>(`${this.api.career}/prep-plan/mine`, { withCredentials: true })
      .pipe(map(r => r?.data ?? { plans: [], activePlan: null }));
  }

  getPrepPlanById(id: string): Observable<PrepPlanDetail> {
    return this.http.get<any>(`${this.api.career}/roadmap/${encodeURIComponent(id)}`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  generatePrepPlan(dto: {
    resumeId?: string | null;
    targetRole?: string;
    yearsExperience?: number;
    focusSkills?: string;
    previewOnly?: boolean;
  }): Observable<PrepPlanDetail> {
    return this.http.post<any>(`${this.api.career}/prep-plan/generate`, dto, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  confirmPrepPlan(dto: {
    resumeId?: string | null;
    targetRole: string;
    domain?: string;
    matchedSkills?: string[];
    week1: PrepPlanDay[];
    week2: PrepPlanDay[];
    week3: PrepPlanDay[];
    week4: PrepPlanDay[];
  }): Observable<PrepPlanDetail> {
    return this.http.post<any>(`${this.api.career}/prep-plan/confirm`, dto, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  getPrepPlanStudySheet(
    planId: string,
    week: number,
    taskIndex: number,
    forceRegenerate = false,
  ): Observable<{ cached: boolean; studyGuide: PrepPlanStudyGuide }> {
    return this.http.post<any>(
      `${this.api.career}/prep-plan/${encodeURIComponent(planId)}/study-sheet`,
      { week, taskIndex, forceRegenerate },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  getPrepPlanDayQuiz(planId: string, week: number, taskIndex: number): Observable<{
    cached: boolean;
    quiz: PrepPlanQuizQuestion[];
    quizDurationSeconds: number;
    quizAttempts: PrepPlanQuizAttempt[];
  }> {
    return this.http.post<any>(
      `${this.api.career}/prep-plan/${encodeURIComponent(planId)}/day-quiz`,
      { week, taskIndex },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  recordPrepPlanQuizAttempt(
    planId: string,
    week: number,
    taskIndex: number,
    selections: number[],
    timedOut: boolean,
  ): Observable<{ attempt: PrepPlanQuizAttempt; quizAttempts: PrepPlanQuizAttempt[]; passed?: boolean; completed: boolean }> {
    return this.http.post<any>(
      `${this.api.career}/prep-plan/${encodeURIComponent(planId)}/day-quiz/attempt`,
      { week, taskIndex, selections, timedOut },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  /** Asks a focused plain-English doubt scoped to one concept (daily quota-capped). */
  askPrepPlanDoubt(
    planId: string,
    week: number,
    taskIndex: number,
    conceptTitle: string,
    question: string,
  ): Observable<{ answer: string; miniExample?: string; remainingToday: number; dailyLimit: number }> {
    return this.http.post<any>(
      `${this.api.career}/prep-plan/${encodeURIComponent(planId)}/doubt`,
      { week, taskIndex, conceptTitle, question },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  deletePrepPlan(planId: string): Observable<void> {
    return this.http.delete<void>(`${this.api.career}/prep-plan/${encodeURIComponent(planId)}`, { withCredentials: true });
  }

  getRoadmap(roadmapId: string): Observable<PrepRoadmapData> {
    return this.http.get<any>(
      `${this.api.career}/roadmap/${roadmapId}`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  // ── Phase 12.2: Multi-JD comparison ─────────────────────────────────────────
  compareJds(
    resumeId: string,
    jobs: { label?: string; jobDescription: string }[],
  ): Observable<any> {
    return this.http.post<any>(
      `${this.api.career}/compare-jds`,
      { resumeId, jobs },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  // ── Phase 12.4: Spaced-repetition review queue ──────────────────────────────
  getReviewQueue(days = 3): Observable<any> {
    return this.http.get<any>(
      `${this.api.interview}/review?days=${days}`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  submitReviewAttempt(question: string, skill: string | null, answer: string): Observable<any> {
    return this.http.post<any>(
      `${this.api.interview}/review/attempt`,
      { question, skill, answer },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  // ── Phase 14.3: company-specific prep pack ──────────────────────────────────
  generatePrepPack(dto: {
    targetCompany: string; role?: string; resumeId?: string; sessionId?: string;
  }): Observable<PrepPack> {
    return this.http.post<any>(
      `${this.api.career}/prep-pack`,
      dto,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  // ── Phase 14.2: coding pane — AI code review ────────────────────────────────
  reviewCode(question: string, code: string, language: string): Observable<CodeReview> {
    return this.http.post<any>(
      `${this.api.interview}/review-code`,
      { question, code, language },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  // ── Proctored Batch Assessment Submission & History ─────────────────────────
  submitAssessment(dto: {
    resumeId?: string | null;
    chatSessionId?: string | null;
    questionSetId?: string | null;
    questions: InterviewQuestion[];
    answers: AssessmentAnswerInput[];
    durationSeconds: number;
    tabSwitches: number;
  }): Observable<AssessmentAttempt> {
    return this.http.post<any>(
      `${this.api.interview}/assessment/submit`,
      dto,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  getAssessments(resumeId?: string | null, chatSessionId?: string | null): Observable<AssessmentAttempt[]> {
    const params: string[] = [];
    if (resumeId) params.push(`resumeId=${encodeURIComponent(resumeId)}`);
    if (chatSessionId) params.push(`chatSessionId=${encodeURIComponent(chatSessionId)}`);
    const q = params.length ? `?${params.join('&')}` : '';
    return this.http.get<any>(
      `${this.api.interview}/assessments${q}`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r ?? []));
  }

  // ── Phase 6: Resume Builder ─────────────────────────────────────────────────

  createDocument(dto: { title?: string; template?: string; resumeId?: string }): Observable<ResumeDocument> {
    return this.http.post<any>(`${this.api.resume}/documents`, dto, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  listDocuments(): Observable<ResumeDocument[]> {
    return this.http.get<any>(`${this.api.resume}/documents`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r ?? []));
  }

  getDocument(id: string): Observable<ResumeDocument> {
    return this.http.get<any>(`${this.api.resume}/documents/${id}`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  updateDocument(id: string, dto: Partial<ResumeDocument>): Observable<ResumeDocument> {
    return this.http.patch<any>(`${this.api.resume}/documents/${id}`, dto, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  deleteDocument(id: string): Observable<void> {
    return this.http.delete<void>(`${this.api.resume}/documents/${id}`, { withCredentials: true });
  }

  importResumeDocument(resumeId: string): Observable<ResumeDocument> {
    return this.http.post<any>(`${this.api.resume}/documents/import/${resumeId}`, {}, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  listDocumentVersions(docId: string): Observable<ResumeDocumentVersion[]> {
    return this.http.get<any>(`${this.api.resume}/documents/${docId}/versions`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r ?? []));
  }

  restoreDocumentVersion(docId: string, versionId: string): Observable<ResumeDocument> {
    return this.http.post<any>(`${this.api.resume}/documents/${docId}/restore/${versionId}`, {}, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  enhanceSummary(docId: string, tone: string): Observable<{ text: string }> {
    return this.http.post<any>(`${this.api.resume}/documents/${docId}/enhance/summary`, { tone }, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  enhanceBullet(docId: string, bulletText: string, jobTitle: string): Observable<{ text: string }> {
    return this.http.post<any>(`${this.api.resume}/documents/${docId}/enhance/bullet`, { bulletText, jobTitle }, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  suggestSkills(docId: string): Observable<{ suggested: string[]; missing: string[] }> {
    return this.http.post<any>(`${this.api.resume}/documents/${docId}/suggest-skills`, {}, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  getDocumentAtsScore(docId: string): Observable<{ score: number; issues: any[] }> {
    return this.http.get<any>(`${this.api.resume}/documents/${docId}/ats-score`, { withCredentials: true })
      .pipe(map(r => r?.data ?? r));
  }

  exportDocumentAs(docId: string, format: 'pdf' | 'docx' ): Observable<Blob> {
    return this.http.post(
      `${this.api.resume}/documents/${docId}/export/${format}`,
      {},
      { withCredentials: true, responseType: 'blob' },
    );
  }

  tailorResume(resumeId: string, jobDescription: string): Observable<any> {
    return this.http.post<any>(`${this.api.resume}/tailor`, { resumeId, jobDescription }, { withCredentials: true })
      .pipe(map(response => response?.data ?? response));
  }

  // ── Phase 8: Gap Analysis (Core Loop) ──────────────────────────────────────

  getGapAnalysis(id: string): Observable<GapAnalysisData> {
    return this.http.get<any>(
      `${this.api.gap}/${id}`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  startGapPractice(gapAnalysisId: string): Observable<GapPracticeSessionData> {
    return this.http.post<any>(
      `${this.api.gap}/${gapAnalysisId}/practice`,
      {},
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  getGapPracticeSession(sessionId: string): Observable<GapPracticeSessionData> {
    return this.http.get<any>(
      `${this.api.gap}/practice/${sessionId}`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  submitGapAnswer(
    sessionId: string,
    questionIndex: number,
    answer: string,
  ): Observable<GapAnswerResult> {
    return this.http.post<any>(
      `${this.api.gap}/practice/${sessionId}/answer`,
      { questionIndex, answer },
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }

  getReadinessScore(): Observable<{ score: number; analyses: number }> {
    return this.http.get<any>(
      `${this.api.gap}/readiness`,
      { withCredentials: true },
    ).pipe(map(r => r?.data ?? r));
  }
}
