import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AppService } from 'src/app/core/services/app.service';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface AdminUserRow {
  id: string;
  email: string;
  name: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  role: string;
  plan: string;
  billingBypass: boolean;
  monthlyResumeUsage?: number;
  monthlyResumeLimit?: number;
  provider: string;
  isVerified: boolean;
  createdAt: string;
  lastActiveAt: string | null;

  hasUploadedResume: boolean;
  resumeCount: number;
  hasAttemptedQuestion: boolean;
  questionAttempts: number;
  hasMockInterview: boolean;
  mockInterviewCount: number;
  hasPrepRoadmap: boolean;
  chatSessionCount: number;

  engagementScore: number;
}

export interface AdminUserDetail extends AdminUserRow {
  gapPracticeCount?: number;
  reviewCount?: number;
  jobTrackerCount?: number;
  appliedCount?: number;
  feedbackCount?: number;
  sectionsUsed?: string[];
  recentSessions?: { title: string; matchScore: number | null; createdAt: string }[];
}

export interface PlatformStats {
  totalUsers: number;
  activeThisWeek: number;
  activeThisMonth: number;
  totalResumes: number;
  totalQuestionAttempts: number;
  totalQuestionsGenerated: number;
  activeSessions: number;

  funnelSteps: { label: string; count: number }[];
  dailySignups: { date: string; count: number }[];
  dailyActiveUsers: { date: string; count: number }[];

  // Phase 15.3 — conversion + revenue (revenue stubbed until Razorpay)
  plans: { free: number; pro: number; premium: number };
  paidUsers: number;
  paidConversionRate: number;
  activeSubscriptions: number;
  revenue: { mrr: number | null; currency: string; pending: boolean; note: string };
}

export interface FeedbackItem {
  id: string;
  rating: number;
  features: string[];
  suggestions: string;
  parsingAccuracyRating: number;
  questionRelevanceRating: number;
  overallSatisfaction: number;
  frictionComments: string;
  targetMissingFeatures: string;
  recommend: string;
  page: string | null;
  status: string;
  createdAt: string;
  repliedAt: string | null;
  repliedBy: string | null;
  replyMessage: string | null;
  email: string | null;
  name: string | null;
  userId: string | null;
}

export interface FeedbackResponse {
  data: FeedbackItem[];
  total: number;
  summary: { count: number; avgRating: number; promoters: number; detractors: number; newCount: number };
}

export interface FeedbackAnalytics {
  avgParsing: number;
  avgRelevance: number;
  avgSatisfaction: number;
  totalCount: number;
  distribution: Record<string, number>; // Overall satisfaction counts by 1–5 rating.
  totalReviews: number;
  averageParsingAccuracy: number;
  averageQuestionRelevance: number;
  averageSatisfaction: number;
  ratingDistributions: {
    parsingAccuracy: Record<string, number>;
    questionRelevance: Record<string, number>;
    satisfaction: Record<string, number>;
  };
  trend: { date: string; count: number; parsingAccuracy: number; questionRelevance: number; satisfaction: number }[];
}

// ── Service ───────────────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class AdminApiService {
  private readonly http = inject(HttpClient);
  private readonly api  = inject(AppService).api;

  getUsers(
    page   = 1,
    limit  = 50,
    search = '',
  ): Observable<{ data: AdminUserRow[]; total: number }> {
    const params: Record<string, any> = { page, limit };
    if (search) params['search'] = search;
    return this.http.get<{ data: AdminUserRow[]; total: number }>(
      `${this.api.admin}/users`,
      { params, withCredentials: true },
    );
  }

  getUserDetail(id: string): Observable<AdminUserDetail> {
    return this.http.get<AdminUserDetail>(
      `${this.api.admin}/users/${id}`,
      { withCredentials: true },
    );
  }

  getStats(): Observable<PlatformStats> {
    return this.http.get<PlatformStats>(
      `${this.api.admin}/dashboard-stats`,
      { withCredentials: true },
    );
  }

  createUser(payload: { name: string; email: string; role: string }): Observable<{
    user: Pick<AdminUserRow, 'id' | 'name' | 'email' | 'role' | 'plan'>;
    temporaryPassword: string;
  }> {
    return this.http.post<any>(`${this.api.admin}/users`, payload, { withCredentials: true });
  }

  deleteUser(userId: string): Observable<void> {
    return this.http.delete<void>(`${this.api.admin}/users/${userId}`, { withCredentials: true });
  }

  toggleBillingBypass(userId: string): Observable<{ id: string; billingBypass: boolean }> {
    return this.http.post<{ id: string; billingBypass: boolean }>(
      `${this.api.admin}/users/${userId}/bypass-tier`, {}, { withCredentials: true },
    );
  }

  updateUserRole(userId: string, role: string): Observable<{ id: string; role: string }> {
    return this.http.patch<{ id: string; role: string }>(
      `${this.api.admin}/users/${userId}/role`,
      { role },
      { withCredentials: true },
    );
  }

  // Phase 15.3 — feedback
  getFeedback(page = 1, limit = 50): Observable<FeedbackResponse> {
    return this.http.get<FeedbackResponse>(
      `${this.api.admin}/feedback`,
      { params: { page, limit }, withCredentials: true },
    );
  }

  getFeedbackAnalytics(): Observable<FeedbackAnalytics> {
    return this.http.get<FeedbackAnalytics>(`${this.api.admin}/feedback/analytics`, { withCredentials: true });
  }

  getFeedbackRecords(): Observable<FeedbackResponse> {
    return this.http.get<FeedbackResponse>(
      `${this.api.admin}/feedback/records`,
      { withCredentials: true },
    );
  }

  replyToFeedback(id: string, message: string): Observable<{
    id: string; repliedAt: string; repliedBy: string; replyMessage: string; email: string;
  }> {
    return this.http.post<any>(`${this.api.admin}/feedback/${id}/reply`, { message }, { withCredentials: true });
  }

  updateFeedbackStatus(id: string, status: string): Observable<{ id: string; status: string }> {
    return this.http.patch<{ id: string; status: string }>(
      `${this.api.admin}/feedback/${id}/status`,
      { status },
      { withCredentials: true },
    );
  }
}
