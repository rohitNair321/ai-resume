import { Component, ChangeDetectionStrategy, computed, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { AuthService } from 'src/app/auth/services/auth.service';
import { ChatService } from 'src/app/core/services/chat.service';

interface OnboardStep {
  key: string;
  label: string;
  hint: string;
  icon: string;
  cta: string;
  route?: string;         // undefined = action happens on this page (upload)
  done: () => boolean;
}

/**
 * Phase 16.3 — first-run "Getting Started" checklist. Complements the one-time
 * "How PrepAI Works" explainer by driving the new user's first actions. Completion is
 * derived from real signals (profile, analyses) plus click-through for feature visits;
 * dismissal + progress persist per-user in localStorage. Self-hides once done or dismissed.
 */
@Component({
  selector: 'app-onboarding-checklist',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './onboarding-checklist.component.html',
  styleUrls: ['./onboarding-checklist.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('280ms cubic-bezier(0.16,1,0.3,1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('180ms ease-in', style({ opacity: 0, transform: 'translateY(-8px)' })),
      ]),
    ]),
  ],
})
export class OnboardingChecklistComponent {
  private readonly authService = inject(AuthService);
  private readonly chatService = inject(ChatService);
  private readonly router = inject(Router);

  private uid(): string { return this.authService.user()?.id ?? 'anon'; }
  private get dismissKey() { return `prepai_onboard_dismissed_${this.uid()}`; }
  private get clickKey() { return `prepai_onboard_clicked_${this.uid()}`; }

  readonly dismissed = signal(this._read(this.dismissKey) === '1');
  readonly clicked   = signal<Set<string>>(new Set(this._readList(this.clickKey)));
  readonly expanded  = signal(false);   // collapsed by default so it never pushes content

  toggle(): void { this.expanded.update(v => !v); }

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');

  readonly steps = computed<OnboardStep[]>(() => [
    {
      key: 'profile', icon: 'person', cta: 'Complete profile', route: '/profile',
      label: 'Complete your profile', hint: 'Add your name so exports and outreach feel personal.',
      done: () => !!this.authService.user()?.displayName,
    },
    {
      key: 'analysis', icon: 'upload_file', cta: 'Upload below ↓',
      label: 'Run your first analysis', hint: 'Drop a resume + job description to get matched skills and prep.',
      done: () => this.chatService.chatSessions().length > 0,
    },
    {
      key: 'mock', icon: 'psychology', cta: 'Start a mock', route: '/interview',
      label: 'Try a mock interview', hint: 'Practice timed questions and get AI coaching on every answer.',
      done: () => this.clicked().has('mock'),
    },
    {
      key: 'insights', icon: 'insights', cta: 'See insights', route: '/insights',
      label: 'Track your readiness', hint: 'Watch your match and readiness scores trend over time.',
      done: () => this.clicked().has('insights'),
    },
  ]);

  readonly doneCount = computed(() => this.steps().filter(s => s.done()).length);
  readonly total     = computed(() => this.steps().length);
  readonly progress  = computed(() => Math.round((this.doneCount() / this.total()) * 100));
  readonly allDone   = computed(() => this.doneCount() === this.total());

  readonly visible = computed(() =>
    this.isAuthenticated() && !this.dismissed() && !this.allDone());

  go(step: OnboardStep): void {
    // Mark feature-visit steps done on click-through (persist).
    if (step.route && (step.key === 'mock' || step.key === 'insights')) {
      const next = new Set(this.clicked()); next.add(step.key);
      this.clicked.set(next);
      this._write(this.clickKey, JSON.stringify([...next]));
    }
    if (step.route) this.router.navigate([step.route]);
  }

  dismiss(): void {
    this.dismissed.set(true);
    this._write(this.dismissKey, '1');
  }

  // ── localStorage helpers (SSR-safe) ────────────────────────────────────────
  private _read(k: string): string | null {
    try { return typeof localStorage !== 'undefined' ? localStorage.getItem(k) : null; } catch { return null; }
  }
  private _readList(k: string): string[] {
    try { return JSON.parse(this._read(k) ?? '[]'); } catch { return []; }
  }
  private _write(k: string, v: string): void {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(k, v); } catch { /* ignore */ }
  }
}
