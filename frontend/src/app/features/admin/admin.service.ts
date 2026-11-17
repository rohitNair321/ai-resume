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
  plan?: string;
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
  recommend: string;
  page: string | null;
  status: string;
  createdAt: string;
  email: string | null;
  name: string | null;
  userId: string | null;
}

export interface FeedbackResponse {
  data: FeedbackItem[];
  total: number;
  summary: { count: number; avgRating: number; promoters: number; detractors: number; newCount: number };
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
      `${this.api.admin}/stats`,
      { withCredentials: true },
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

  updateFeedbackStatus(id: string, status: string): Observable<{ id: string; status: string }> {
    return this.http.patch<{ id: string; status: string }>(
      `${this.api.admin}/feedback/${id}/status`,
      { status },
      { withCredentials: true },
    );
  }
}
