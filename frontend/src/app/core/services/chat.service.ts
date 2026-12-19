import { Injectable, inject, signal, computed } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from 'src/environments/environments';
import { Observable, BehaviorSubject, Subject } from 'rxjs';

export interface ChatSession {
  id: string;
  title: string;
  jobDescription?: string;
  resumeId?: string;
  matchScore?: number;
  matchLevel?: string;
  matchedSkills?: string[];
  missingSkills?: string[];
  questions?: any[];
  summary?: string;
  roadmapId?: string;
  gapAnalysisId?: string;  // Phase 8 — set after pipeline gap step completes
  messages?: { role: 'user' | 'ai'; text: string; timestamp: string }[];
  createdAt: string;
  updatedAt: string;
}

@Injectable({
  providedIn: 'root'
})
export class ChatService {
  private readonly http = inject(HttpClient);
  private readonly apiBaseUrl = environment.apiBaseUrl;
  private readonly apiEndpoint = `${this.apiBaseUrl}/chat`;
  private readonly httpOptions = { withCredentials: true };

  chatSessions = signal<ChatSession[]>([]);
  selectedSessionId = signal<string | null>(null);

  // Emits whenever "New Analysis" is triggered from the sidebar nav
  readonly resetRequested$ = new Subject<void>();

  selectedSession = computed(() => {
    const id = this.selectedSessionId();
    return this.chatSessions().find(s => s.id === id) || null;
  });

  constructor() {}

  // ── Create a new chat session ────────────────────────────────────────────────

  createSession(title: string = 'New Chat', jobDescription?: string): Observable<any> {
    // Generate chat title from job description if provided
    let chatTitle = title;
    if (jobDescription) {
      chatTitle = this.generateChatName(jobDescription);
    }

    return this.http.post(
      `${this.apiEndpoint}/sessions`,
      { title: chatTitle, jobDescription },
      this.httpOptions
    );
  }

  // ── Generate chat name from job description ───────────────────────────────────

  private generateChatName(jobDescription: string): string {
    // Extract job title or role from first 100 chars
    const lines = jobDescription.trim().split('\n');
    const firstLine = lines[0];

    // Look for job title patterns
    const jobTitleMatch = firstLine.match(/(?:Senior |Junior |Lead |Principal )?([^-,\n]+)(?:Developer|Engineer|Manager|Architect|Analyst|Designer|Specialist)/i);
    if (jobTitleMatch) {
      return `Interview: ${jobTitleMatch[1].trim()}`;
    }

    // Fallback: use first 30 characters of job description
    const truncated = firstLine.substring(0, 40).trim();
    return `Interview: ${truncated}${truncated.length >= 40 ? '...' : ''}`;
  }

  // ── Get all chat sessions ────────────────────────────────────────────────────

  getSessions(): Observable<any> {
    return this.http.get(
      `${this.apiEndpoint}/sessions`,
      this.httpOptions
    );
  }

  // ── Load sessions into signal ────────────────────────────────────────────────

  loadSessions(): Observable<any> {
    return new Observable(observer => {
      this.getSessions().subscribe({
        next: (res) => {
          const sessions = res?.data || [];
          this.chatSessions.set(sessions);
          observer.next(sessions);
          observer.complete();
        },
        error: (err) => {
          this.chatSessions.set([]);
          observer.error(err);
        }
      });
    });
  }

  // ── Update chat session (rename) ─────────────────────────────────────────────

  updateSession(sessionId: string, title: string): Observable<any> {
    return this.http.patch(
      `${this.apiEndpoint}/sessions/${sessionId}`,
      { title },
      this.httpOptions
    );
  }

  // ── Delete chat session ──────────────────────────────────────────────────────

  deleteSession(sessionId: string): Observable<any> {
    return this.http.delete(
      `${this.apiEndpoint}/sessions/${sessionId}`,
      this.httpOptions
    );
  }

  // ── Select a session ─────────────────────────────────────────────────────────

  selectSession(sessionId: string): void {
    this.selectedSessionId.set(sessionId);
  }

  // ── Deselect session ─────────────────────────────────────────────────────────

  deselectSession(): void {
    this.selectedSessionId.set(null);
  }

  // ── Clear all session state (call on logout) ──────────────────────────────────

  clearSessions(): void {
    this.chatSessions.set([]);
    this.selectedSessionId.set(null);
  }

  // ── Save analysis results to session ──────────────────────────────────────────

  saveAnalysisResults(sessionId: string, results: {
    resumeId?: string;
    matchScore?: number;
    matchLevel?: string;
    matchedSkills?: string[];
    missingSkills?: string[];
    questions?: any[];
    summary?: string;
    gapAnalysisId?: string;
  }): Observable<any> {
    return this.http.patch(
      `${this.apiEndpoint}/sessions/${sessionId}`,
      results,
      this.httpOptions
    );
  }

  // ── Get session details ───────────────────────────────────────────────────────

  getSessionDetails(sessionId: string): Observable<any> {
    return this.http.get(
      `${this.apiEndpoint}/sessions/${sessionId}`,
      this.httpOptions
    );
  }

  // ── Chat with AI about resume analysis ───────────────────────────────────────

  sendMessage(message: string, sessionId?: string | null): Observable<{ reply: string }> {
    return this.http.post<{ reply: string }>(
      `${this.apiEndpoint}/message`,
      { message, sessionId: sessionId ?? undefined },
      this.httpOptions
    );
  }
}
