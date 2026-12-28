import { Injectable, signal } from '@angular/core';
import {
  AssessmentAttempt,
  GapAnalysisData,
  InterviewQuestion,
  JobMatchData,
  PrepRoadmapData,
  ResumeData,
  SavedResumeSummary,
} from './chat-api.service';

export interface ActiveAnalysisPayload {
  sessionId: string | null;
  fileName: string;
  jobDescription: string;
  resumeData: ResumeData | null;
  jobMatch: JobMatchData | null;
  questions: InterviewQuestion[];
  questionSetId: string | null;
  gapAnalysis: GapAnalysisData | null;
  roadmapData: PrepRoadmapData | null;
}

const STORAGE_KEY = 'prepai_active_analysis_v1';

/**
 * Shared singleton Angular Signal store:
 * 1. Bridges `/home` (upload + 5-stage SSE pipeline) -> `/analysis/:id` seamlessly.
 * 2. Caches loaded analysis reports by `sessionId` in memory so switching between
 *    Recent Analyses renders instantly with zero duplicate HTTP calls.
 * 3. Caches saved resumes (`GET /resume/mine`) across `/home`, `/prep-plan`, and `/interview`
 *    with explicit invalidation on upload/delete.
 * 4. Mirrors active report to `sessionStorage` so guest refreshes on `/analysis/local`
 *    restore immediately instead of forcing a duplicate PDF upload (P1.8).
 * 5. Caches AI-generated Tailor Bullets & Cover Letters across tab switches (0 duplicate LLM calls).
 */
@Injectable({ providedIn: 'root' })
export class AnalysisStateService {
  readonly current = signal<ActiveAnalysisPayload | null>(this._readStored());

  private readonly _reportsBySession = signal<Record<string, ActiveAnalysisPayload>>({});
  private readonly _savedResumesCache = signal<SavedResumeSummary[] | null>(null);
  private readonly _assessmentsCache = signal<Record<string, AssessmentAttempt[]>>({});
  private readonly _tailorCache = signal<Record<string, any>>({});
  private readonly _coverLetterCache = signal<Record<string, string>>({});

  /** Stores the active analysis payload and indexes it by `sessionId` for instant revisit. */
  setAnalysis(payload: ActiveAnalysisPayload): void {
    this.current.set(payload);
    if (payload.sessionId) {
      const sessionId = payload.sessionId;
      this._reportsBySession.update(existing => ({ ...existing, [sessionId]: payload }));
    }
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch { /* quota / private mode */ }
  }

  /** Retrieves a previously loaded analysis report from the in-memory Signal cache. */
  getReportBySessionId(sessionId: string): ActiveAnalysisPayload | null {
    return this._reportsBySession()[sessionId] ?? null;
  }

  /** Evicts a deleted session from the in-memory report cache. */
  invalidateReport(sessionId: string): void {
    this._reportsBySession.update(existing => {
      if (!(sessionId in existing)) return existing;
      const copy = { ...existing };
      delete copy[sessionId];
      return copy;
    });
  }

  /** Returns cached saved resumes (`null` if not fetched yet or invalidated). */
  getCachedSavedResumes(): SavedResumeSummary[] | null {
    return this._savedResumesCache();
  }

  /** Populates the root saved-resumes Signal cache shared by Home, Prep Plan, and Mock Interview. */
  setCachedSavedResumes(resumes: SavedResumeSummary[]): void {
    this._savedResumesCache.set(resumes);
  }

  /** Invalidates cached saved resumes after a new PDF upload or resume deletion. */
  invalidateSavedResumes(): void {
    this._savedResumesCache.set(null);
  }

  /** Retrieves cached assessment attempts for a resume or legacy session key. */
  getCachedAssessments(cacheKey: string): AssessmentAttempt[] | null {
    if (!cacheKey) return null;
    return this._assessmentsCache()[cacheKey] ?? null;
  }

  /** Stores assessment attempts in root Signal memory so navigating away & back never loses them. */
  setCachedAssessments(cacheKey: string, attempts: AssessmentAttempt[]): void {
    if (!cacheKey) return;
    this._assessmentsCache.update(existing => ({ ...existing, [cacheKey]: attempts }));
  }

  /** Clears all in-memory user-scoped Signal caches and the sessionStorage snapshot. */
  clear(): void {
    this.current.set(null);
    this._reportsBySession.set({});
    this._savedResumesCache.set(null);
    this._assessmentsCache.set({});
    this._tailorCache.set({});
    this._coverLetterCache.set({});
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(STORAGE_KEY);
      }
    } catch { /* ignore */ }
  }

  private _readStored(): ActiveAnalysisPayload | null {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const raw = sessionStorage.getItem(STORAGE_KEY);
      return raw ? (JSON.parse(raw) as ActiveAnalysisPayload) : null;
    } catch {
      return null;
    }
  }

  private _key(resumeId: string, jd: string, extra = ''): string {
    const jdSig = (jd || '').trim().slice(0, 160);
    return `${resumeId}::${extra}::${jdSig.length}:${jdSig}`;
  }

  getTailor<T = any>(resumeId: string, jd: string): T | null {
    return (this._tailorCache()[this._key(resumeId, jd)] as T) ?? null;
  }

  setTailor(resumeId: string, jd: string, value: any): void {
    const cacheKey = this._key(resumeId, jd);
    this._tailorCache.update(map => ({ ...map, [cacheKey]: value }));
  }

  getCoverLetter(resumeId: string, tone: string, jd: string): string | null {
    return this._coverLetterCache()[this._key(resumeId, jd, tone)] ?? null;
  }

  setCoverLetter(resumeId: string, tone: string, jd: string, text: string): void {
    const cacheKey = this._key(resumeId, jd, tone);
    this._coverLetterCache.update(map => ({ ...map, [cacheKey]: text }));
  }
}
