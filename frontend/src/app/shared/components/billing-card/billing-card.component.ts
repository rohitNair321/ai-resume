import { Component, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { BillingService, PlanUsageMetric } from '../../../core/services/billing.service';

/** Plan + this-month usage meters for the Settings page. */
@Component({
  selector: 'app-billing-card',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="bc">
      <div class="bc__head">
        <div>
          <h3>Plan &amp; billing</h3>
          <p class="bc__sub">
            You're on the <strong class="bc__plan bc__plan--{{ plan() }}">{{ planLabel() }}</strong> plan.
          </p>
        </div>
        @if (plan() === 'free') {
          <button class="bc__upgrade" (click)="goPricing()">Upgrade to Pro</button>
        } @else {
          <button class="bc__manage" (click)="goPricing()">Manage</button>
        }
      </div>

      @if (summary()) {
        <div class="bc__meters">
          <div class="bc__meter">
            <div class="bc__meter-top"><span>Resume analyses</span>{{ label(usage()!.resumeAnalysis) }}</div>
            <div class="bc__bar"><i [style.width.%]="pct(usage()!.resumeAnalysis)"></i></div>
          </div>
          <div class="bc__meter">
            <div class="bc__meter-top"><span>Mock interviews</span>{{ label(usage()!.mockInterview) }}</div>
            <div class="bc__bar"><i [style.width.%]="pct(usage()!.mockInterview)"></i></div>
          </div>
          <div class="bc__meter">
            <div class="bc__meter-top"><span>Exports</span>{{ label(usage()!.export) }}</div>
            <div class="bc__bar"><i [style.width.%]="pct(usage()!.export)"></i></div>
          </div>
        </div>
        <p class="bc__reset">Usage resets monthly.</p>
      }
    </div>
  `,
  styles: [`
    .bc { border: 1px solid var(--border, #e5e7eb); border-radius: var(--radius-16, 16px);
      padding: 1.25rem; background: var(--surface, #fff); }
    .bc__head { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; }
    .bc__head h3 { margin: 0 0 .2rem; font-size: 1.05rem; color: var(--text-primary, #111); }
    .bc__sub { margin: 0; color: var(--text-secondary, #6b7280); font-size: .88rem; }
    .bc__plan { text-transform: capitalize; }
    .bc__plan--pro, .bc__plan--premium { color: var(--primary); }
    .bc__upgrade { border: none; background: var(--primary); color: #fff; font-weight: 600;
      padding: .6rem 1.05rem; border-radius: var(--radius-pill, 9999px); cursor: pointer; }
    .bc__meters, .bc__reset { display: none; }
    .bc__manage { border: 1px solid var(--border, #e5e7eb); background: transparent;
      color: var(--text-secondary, #4b5563); padding: .5rem .9rem; border-radius: 10px; cursor: pointer; }
    .bc__meters { display: grid; gap: .85rem; margin-top: 1.1rem; }
    .bc__meter-top { display: flex; justify-content: space-between; font-size: .82rem;
      color: var(--text-secondary, #4b5563); margin-bottom: .3rem; }
    .bc__bar { height: 7px; background: var(--surface-alt, #f1f5f9); border-radius: 999px; overflow: hidden; }
    .bc__bar i { display: block; height: 100%; background: var(--brand-6, #16a34a); border-radius: 999px; }
    .bc__reset { margin: .85rem 0 0; font-size: .76rem; color: var(--text-muted, #9ca3af); }
  `],
})
export class BillingCardComponent implements OnInit {
  private billing = inject(BillingService);
  private router = inject(Router);

  readonly summary = computed(() => this.billing.summary());
  readonly usage = computed(() => this.billing.summary()?.usage ?? null);
  readonly plan = computed(() => this.billing.currentPlan());
  readonly planLabel = computed(() => {
    const p = this.plan();
    return p.charAt(0).toUpperCase() + p.slice(1);
  });

  ngOnInit(): void {
    this.billing.loadBilling();
  }

  /** Fill % for the meter bar. Unlimited (-1) shows a subtle 8% sliver; blocked (0) shows full red-free bar. */
  pct(m: PlanUsageMetric): number {
    if (m.limit < 0) return 8;
    if (m.limit === 0) return 0;
    return Math.min(100, Math.round((m.used / m.limit) * 100));
  }

  label(m: PlanUsageMetric): string {
    if (m.limit < 0) return `${m.used} used · Unlimited`;
    if (m.limit === 0) return 'Not on your plan';
    return `${m.used} / ${m.limit}`;
  }

  goPricing(): void {
    this.router.navigate(['/pricing']);
  }
}
