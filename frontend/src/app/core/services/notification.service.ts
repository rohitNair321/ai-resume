import { Injectable, computed, inject, signal } from '@angular/core';
import { BillingService, BillingSummary } from './billing.service';

export type NoteType = 'update' | 'plan' | 'usage' | 'system' | 'info';
export type NoteLevel = 'info' | 'warning' | 'critical';

export interface AppNotification {
  id: string;
  type: NoteType;
  level: NoteLevel;
  icon: string;
  title: string;
  body: string;
  route?: string;
}

/** Curated product announcements (bumped when we ship notable features). */
const ANNOUNCEMENTS: AppNotification[] = [
  { id: 'ann-preppack', type: 'update', level: 'info', icon: 'workspace_premium',
    title: 'New: Company Prep Packs', body: 'Get a tailored interview brief + question set for any target company.', route: '/prep-pack' },
  { id: 'ann-insights', type: 'update', level: 'info', icon: 'insights',
    title: 'Insights & outcomes', body: 'Track readiness trends and see what actually gets you callbacks.', route: '/insights' },
];

/**
 * Phase 16.x — composes the notification feed from real signals:
 *  - system: maintenance / downtime / important messages (settable; e.g. a future status endpoint)
 *  - usage:  approaching or over a monthly plan limit (from BillingService)
 *  - plan:   plan status + upgrade / expiry reminders
 *  - update: product announcements
 */
@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly billing = inject(BillingService);

  /** System-wide banner (downtime / maintenance / critical notice). Null = none. */
  readonly systemMessage = signal<{ title: string; body: string; level: NoteLevel } | null>(null);

  readonly notifications = computed<AppNotification[]>(() => {
    const list: AppNotification[] = [];

    const sys = this.systemMessage();
    if (sys) list.push({
      id: 'system', type: 'system', level: sys.level,
      icon: sys.level === 'critical' ? 'error' : 'construction',
      title: sys.title, body: sys.body,
    });

    const s = this.billing.summary();
    if (s) {
      list.push(...this._usageNotes(s));
      const plan = this._planNote(s);
      if (plan) list.push(plan);
    }

    list.push(...ANNOUNCEMENTS);
    return list;
  });

  private _usageNotes(s: BillingSummary): AppNotification[] {
    const out: AppNotification[] = [];
    if (!s?.usage) return out;
    const metrics: { key: keyof BillingSummary['usage']; label: string }[] = [
      { key: 'resumeAnalysis', label: 'analyses' },
      { key: 'mockInterview',  label: 'mock interviews' },
      { key: 'export',         label: 'exports' },
    ];
    for (const m of metrics) {
      const u = s.usage[m.key];
      if (!u || u.limit <= 0) continue;   // -1 unlimited, 0 not allowed → no usage warning
      if (u.used >= u.limit) {
        out.push({
          id: `usage-${m.key}`, type: 'usage', level: 'critical', icon: 'error_outline',
          title: `Monthly ${m.label} limit reached`,
          body: `You've used all ${u.limit} ${m.label} this month. Upgrade for more.`, route: '/pricing',
        });
      } else if (u.used / u.limit >= 0.8) {
        out.push({
          id: `usage-${m.key}`, type: 'usage', level: 'warning', icon: 'warning_amber',
          title: `Running low on ${m.label}`,
          body: `You've used ${u.used} of ${u.limit} ${m.label} this month.`, route: '/pricing',
        });
      }
    }
    return out;
  }

  private _planNote(s: BillingSummary): AppNotification | null {
    const plan = typeof s?.plan === 'string' ? s.plan.trim() : '';
    if (!plan) return null;
    if (plan === 'free') {
      return {
        id: 'plan-free', type: 'plan', level: 'info', icon: 'rocket_launch',
        title: 'You’re on the Free plan',
        body: 'Upgrade to Pro or Premium for unlimited analyses, exports and premium features.', route: '/pricing',
      };
    }
    // Paid plans: a positive status note. Expiry reminders will appear here once billing is wired.
    return {
      id: `plan-${plan}`, type: 'plan', level: 'info', icon: 'verified',
      title: `Your ${plan[0].toUpperCase() + plan.slice(1)} plan is active`,
      body: 'Enjoy premium features. We’ll remind you here before it renews.',
    };
  }
}
