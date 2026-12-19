import { Injectable, signal } from '@angular/core';
import {
  GapAnalysisData,
  InterviewQuestion,
  JobMatchData,
  PrepRoadmapData,
  ResumeData,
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
 * Shared singleton Signal store:
 * 1. Bridges `/home` (upload + 5-stage SSE pipeline) -> `/analysis/:id` seamlessly.
 * 2. Mirrors active report to `sessionStorage` so guest refreshes on `/analysis/local`
 *    restore immediately instead of forcing a duplicate PDF upload (P1.8).
 * 3. Caches expensive AI-generated Tailor Bullets & Cover Letters across tab switches
 *    and route revisits so toggling tabs renders in 0ms with zero duplicate LLM calls.
 */
@Injectable({ providedIn: 'root' })
export class AnalysisStateService {
  readonly current = signal<ActiveAnalysisPayload | null>(this._readStored());

  private readonly _tailorCache = signal<Record<string, any>>({});
  private readonly _coverLetterCache = signal<Record<string, string>>({});

  setAnalysis(payload: ActiveAnalysisPayload): void {
    this.current.set(payload);
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      }
    } catch { /* quota / private mode */ }
  }

  clear(): void {
    this.current.set(null);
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
    const k = this._key(resumeId, jd);
    this._tailorCache.update(map => ({ ...map, [k]: value }));
  }

  getCoverLetter(resumeId: string, tone: string, jd: string): string | null {
    return this._coverLetterCache()[this._key(resumeId, jd, tone)] ?? null;
  }

  setCoverLetter(resumeId: string, tone: string, jd: string, text: string): void {
    const k = this._key(resumeId, jd, tone);
    this._coverLetterCache.update(map => ({ ...map, [k]: text }));
  }
}
