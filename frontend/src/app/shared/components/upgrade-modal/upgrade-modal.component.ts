import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { animate, style, transition, trigger } from '@angular/animations';
import { BillingService, PlanTier } from '../../../core/services/billing.service';

/**
 * Global upgrade modal. Mounted once in the app shell; opens whenever the HTTP
 * interceptor sees a 402 { upgrade: true }, or when code calls billing.openUpgrade().
 */
@Component({
  selector: 'app-upgrade-modal',
  standalone: true,
  imports: [CommonModule],
  animations: [
    trigger('fadeIn', [
      transition(':enter', [style({ opacity: 0 }), animate('160ms ease-out', style({ opacity: 1 }))]),
    ]),
    trigger('popIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(14px) scale(0.98)' }),
        animate('220ms cubic-bezier(0.16,1,0.3,1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
  template: `
    @if (billing.showUpgrade()) {
      <div class="upg-overlay" @fadeIn (click)="billing.closeUpgrade()">
        <div class="upg-card" @popIn (click)="$event.stopPropagation()">
          <button class="upg-close" (click)="billing.closeUpgrade()" aria-label="Close">
            <span class="material-icons">close</span>
          </button>

          <div class="upg-head">
            <span class="material-icons upg-spark">bolt</span>
            <h2>Upgrade to keep going</h2>
            <p>{{ billing.reasonFor(billing.upgradeMetric()) }} Upgrade for unlimited access.</p>
          </div>

          <div class="upg-tiers">
            @for (tier of paidTiers; track tier.key) {
              <div class="upg-tier" [class.upg-tier--hi]="tier.highlighted">
                @if (tier.highlighted) { <span class="upg-badge">Most popular</span> }
                <div class="upg-tier__name">{{ tier.name }}</div>
                <div class="upg-tier__price">{{ tier.price }}<span>{{ tier.period }}</span></div>
                <ul class="upg-tier__feats">
                  @for (f of tier.features.slice(0, 5); track f) {
                    <li><span class="material-icons">check</span>{{ f }}</li>
                  }
                </ul>
                <button class="upg-cta" [class.upg-cta--hi]="tier.highlighted"
                        (click)="billing.startCheckout(tier.key === 'premium' ? 'premium' : 'pro')">
                  Choose {{ tier.name }}
                </button>
              </div>
            }
          </div>

          <button class="upg-compare" (click)="seeAllPlans()">See full comparison →</button>
        </div>
      </div>
    }
  `,
  styles: [`
    .upg-overlay { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center;
      justify-content: center; padding: 1rem; background: rgba(0,0,0,.5); backdrop-filter: blur(3px); }
    .upg-card { position: relative; width: 100%; max-width: 720px; background: var(--surface, #fff);
      border: 1px solid var(--border, #e5e7eb); border-radius: var(--radius-20, 20px);
      box-shadow: var(--shadow-4, 0 20px 50px rgba(0,0,0,.25)); padding: 1.75rem; }
    .upg-close { position: absolute; top: .9rem; right: .9rem; background: none; border: none;
      cursor: pointer; color: var(--text-muted, #9ca3af); display: grid; place-items: center; }
    .upg-head { text-align: center; margin-bottom: 1.25rem; }
    .upg-spark { font-size: 2rem; color: var(--brand-6, #16a34a); }
    .upg-head h2 { margin: .35rem 0 .25rem; font-size: 1.35rem; color: var(--text-primary, #111); }
    .upg-head p { margin: 0; color: var(--text-secondary, #6b7280); font-size: .92rem; }
    .upg-tiers { display: grid; grid-template-columns: 1fr 1fr; gap: 1rem; }
    .upg-tier { position: relative; border: 1px solid var(--border, #e5e7eb);
      border-radius: var(--radius-13, 13px); padding: 1.1rem; background: var(--surface-alt, #f9fafb); }
    .upg-tier--hi { border-color: var(--brand-6, #16a34a); box-shadow: 0 0 0 2px rgba(22,163,74,.15); }
    .upg-badge { position: absolute; top: -.6rem; left: 1rem; background: var(--brand-6, #16a34a);
      color: #fff; font-size: .68rem; font-weight: 600; padding: .15rem .5rem; border-radius: 999px; }
    .upg-tier__name { font-weight: 700; color: var(--text-primary, #111); }
    .upg-tier__price { font-size: 1.6rem; font-weight: 800; color: var(--text-primary, #111); margin: .15rem 0 .6rem; }
    .upg-tier__price span { font-size: .8rem; font-weight: 500; color: var(--text-muted, #9ca3af); }
    .upg-tier__feats { list-style: none; margin: 0 0 .9rem; padding: 0; display: grid; gap: .35rem; }
    .upg-tier__feats li { display: flex; gap: .4rem; align-items: flex-start; font-size: .82rem;
      color: var(--text-secondary, #4b5563); }
    .upg-tier__feats .material-icons { font-size: 1rem; color: var(--brand-6, #16a34a); }
    .upg-cta { width: 100%; border: 1px solid var(--brand-6, #16a34a); background: transparent;
      color: var(--brand-6, #16a34a); font-weight: 600; padding: .6rem; border-radius: 10px; cursor: pointer; }
    .upg-cta--hi { background: var(--brand-6, #16a34a); color: #fff; }
    .upg-compare { display: block; margin: 1rem auto 0; background: none; border: none;
      color: var(--text-secondary, #6b7280); font-size: .85rem; cursor: pointer; }
    @media (max-width: 560px) { .upg-tiers { grid-template-columns: 1fr; } }
  `],
})
export class UpgradeModalComponent {
  billing = inject(BillingService);
  private router = inject(Router);

  readonly paidTiers: PlanTier[] = this.billing.tiers.filter((t) => t.key !== 'free');

  seeAllPlans(): void {
    this.billing.closeUpgrade();
    this.router.navigate(['/pricing']);
  }
}
