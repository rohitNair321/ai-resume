import { Component, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { animate, style, transition, trigger } from '@angular/animations';
import { BillingService } from '../../core/services/billing.service';

@Component({
  selector: 'app-pricing',
  standalone: true,
  imports: [CommonModule, RouterLink],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(16px)' }),
        animate('320ms cubic-bezier(0.16,1,0.3,1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
  template: `
    <div class="pr-wrap">
      <header class="pr-head" @fadeUp>
        <a routerLink="/" class="pr-back"><span class="material-icons">arrow_back</span> Back</a>
        <h1>Choose your plan</h1>
        <p>Start free. Upgrade when you're actively job-hunting. Cancel anytime.</p>
      </header>

      <div class="pr-grid">
        @for (tier of billing.tiers; track tier.key) {
          <div class="pr-tier" [class.pr-tier--hi]="tier.highlighted"
               [class.pr-tier--current]="tier.key === currentPlan()" @fadeUp>
            @if (tier.highlighted) { <span class="pr-badge">Most popular</span> }
            <div class="pr-tier__name">{{ tier.name }}</div>
            <div class="pr-tier__tag">{{ tier.tagline }}</div>
            <div class="pr-tier__price">{{ tier.price }}<span>{{ tier.period }}</span></div>

            <ul class="pr-feats">
              @for (f of tier.features; track f) {
                <li><span class="material-icons">check_circle</span>{{ f }}</li>
              }
            </ul>

            @if (tier.key === currentPlan()) {
              <button class="pr-cta pr-cta--current" disabled>Current plan</button>
            } @else if (tier.key === 'free') {
              <button class="pr-cta pr-cta--ghost" disabled>Included</button>
            } @else {
              <button class="pr-cta" [class.pr-cta--hi]="tier.highlighted"
                      (click)="billing.startCheckout(tier.key === 'premium' ? 'premium' : 'pro')">
                Upgrade to {{ tier.name }}
              </button>
            }
          </div>
        }
      </div>

      <p class="pr-note">
        <span class="material-icons">info</span>
        Payments launch soon. Prices in INR; GST may apply. Your data stays private — analyses run
        on privacy-first AI by default.
      </p>
    </div>
  `,
  styles: [`
    .pr-wrap { max-width: 1040px; margin: 0 auto; padding: 2rem 1.25rem 4rem; }
    .pr-head { text-align: center; margin-bottom: 2rem; position: relative; }
    .pr-back { position: absolute; left: 0; top: .25rem; display: inline-flex; align-items: center;
      gap: .25rem; color: var(--text-secondary, #6b7280); text-decoration: none; font-size: .9rem; }
    .pr-back .material-icons { font-size: 1.1rem; }
    .pr-head h1 { margin: .25rem 0; font-size: 2rem; color: var(--text-primary, #111); }
    .pr-head p { margin: 0; color: var(--text-secondary, #6b7280); }
    .pr-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.25rem; align-items: start; }
    .pr-tier { position: relative; border: 1px solid var(--border, #e5e7eb);
      border-radius: var(--radius-20, 20px); padding: 1.5rem; background: var(--surface, #fff); }
    .pr-tier--hi { border-color: var(--brand-6, #16a34a); box-shadow: 0 10px 30px rgba(22,163,74,.12); transform: translateY(-4px); }
    .pr-tier--current { outline: 2px solid var(--brand-6, #16a34a); outline-offset: 2px; }
    .pr-badge { position: absolute; top: -.7rem; left: 1.25rem; background: var(--brand-6, #16a34a);
      color: #fff; font-size: .7rem; font-weight: 600; padding: .2rem .6rem; border-radius: 999px; }
    .pr-tier__name { font-size: 1.15rem; font-weight: 700; color: var(--text-primary, #111); }
    .pr-tier__tag { color: var(--text-muted, #9ca3af); font-size: .85rem; margin-bottom: .5rem; }
    .pr-tier__price { font-size: 2.2rem; font-weight: 800; color: var(--text-primary, #111); margin-bottom: 1rem; }
    .pr-tier__price span { font-size: .9rem; font-weight: 500; color: var(--text-muted, #9ca3af); }
    .pr-feats { list-style: none; margin: 0 0 1.25rem; padding: 0; display: grid; gap: .5rem; }
    .pr-feats li { display: flex; gap: .5rem; align-items: flex-start; font-size: .88rem; color: var(--text-secondary, #4b5563); }
    .pr-feats .material-icons { font-size: 1.1rem; color: var(--brand-6, #16a34a); }
    .pr-cta { width: 100%; border: 1px solid var(--brand-6, #16a34a); background: transparent;
      color: var(--brand-6, #16a34a); font-weight: 600; padding: .7rem; border-radius: 12px; cursor: pointer; }
    .pr-cta--hi { background: var(--brand-6, #16a34a); color: #fff; }
    .pr-cta--ghost, .pr-cta--current { border-color: var(--border, #e5e7eb); color: var(--text-muted, #9ca3af); cursor: default; }
    .pr-note { display: flex; gap: .5rem; align-items: center; justify-content: center;
      margin-top: 2rem; color: var(--text-muted, #9ca3af); font-size: .82rem; text-align: center; }
    .pr-note .material-icons { font-size: 1.1rem; }
    @media (max-width: 820px) { .pr-grid { grid-template-columns: 1fr; } .pr-tier--hi { transform: none; } }
  `],
})
export default class PricingComponent implements OnInit {
  billing = inject(BillingService);
  readonly currentPlan = computed(() => this.billing.currentPlan());

  ngOnInit(): void {
    this.billing.loadBilling();
  }
}
