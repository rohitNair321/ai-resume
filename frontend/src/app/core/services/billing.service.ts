import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { AppService } from './app.service';
import { AlertService } from './alert.service';

export interface PlanUsageMetric { used: number; limit: number; } // limit: -1 = unlimited, 0 = not allowed

export interface BillingSummary {
  plan: string;
  period: string;
  limits: { exportsAllowed: boolean; premiumFeatures: boolean; cloudAi: boolean };
  usage: { resumeAnalysis: PlanUsageMetric; mockInterview: PlanUsageMetric; export: PlanUsageMetric };
}

export interface PlanTier {
  key: 'free' | 'pro' | 'premium';
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: string[];
  highlighted?: boolean;
}

export const PLAN_TIERS: PlanTier[] = [
  {
    key: 'free', name: 'Free', price: '₹0', period: 'forever',
    tagline: 'Try the core loop',
    features: [
      '3 resume analyses / month',
      '1 mock interview / month',
      'Interview questions (2 unlocked)',
      'Week 1 of the prep roadmap',
      'Generic ATS score',
    ],
  },
  {
    key: 'pro', name: 'Pro', price: '₹499', period: '/month', highlighted: true,
    tagline: 'For an active job hunt',
    features: [
      'Unlimited resume analyses',
      'Unlimited mock interviews',
      'All interview questions + evaluations',
      'Full 4-week prep roadmap',
      'Resume tailoring + cover letters',
      'PDF / DOCX / Naukri exports',
      'Naukri & Workday ATS',
    ],
  },
  {
    key: 'premium', name: 'Premium', price: '₹999', period: '/month',
    tagline: 'Maximum firepower',
    features: [
      'Everything in Pro',
      'Cloud AI (faster, sharper answers)',
      'Priority processing',
      'Early access to new features',
    ],
  },
];

@Injectable({ providedIn: 'root' })
export class BillingService {
  private http = inject(HttpClient);
  private app = inject(AppService);
  private alert = inject(AlertService);

  readonly summary = signal<BillingSummary | null>(null);
  readonly showUpgrade = signal(false);
  readonly upgradeMetric = signal<string | null>(null);
  readonly tiers = PLAN_TIERS;

  readonly currentPlan = computed(() => this.summary()?.plan ?? 'free');
  readonly isPaid = computed(() => this.currentPlan() !== 'free');

  /** Load the current plan + this-month usage (call after login / on settings + pricing pages). */
  loadBilling(): void {
    this.http.get<any>(`${this.app.api.billing}/me`, { withCredentials: true }).subscribe({
      next: (r) => this.summary.set(r?.data ?? r),
      error: () => { /* guest / not logged in — ignore */ },
    });
  }

  clear(): void {
    this.summary.set(null);
  }

  /** Opened by the HTTP interceptor whenever the API returns 402 { upgrade: true }. */
  openUpgrade(metric?: string | null): void {
    this.upgradeMetric.set(metric ?? null);
    this.showUpgrade.set(true);
  }

  closeUpgrade(): void {
    this.showUpgrade.set(false);
  }

  /**
   * The single seam Razorpay (Phase 11.3) plugs into — this call will become the
   * checkout launch. Until then, tell the user payments are on the way.
   */
  startCheckout(_plan: 'pro' | 'premium'): void {
    this.closeUpgrade();
    this.alert.showAlert(
      'Payments are launching soon. In the meantime, contact support to enable your plan.',
      'success',
    );
  }

  /** Human-readable reason for the upgrade prompt, based on the metric that 402'd. */
  reasonFor(metric: string | null): string {
    switch (metric) {
      case 'resume_analysis': return "You've used all your free resume analyses this month.";
      case 'mock_interview': return "You've used your free mock interview this month.";
      case 'export': return 'Exporting resumes is a Pro feature.';
      default: return 'This is a Pro feature.';
    }
  }
}
