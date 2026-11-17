import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  effect,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate, state } from '@angular/animations';
import { WorkflowAnimationComponent } from '../workflow-animation/workflow-animation.component';
import { AuthService } from 'src/app/auth/services/auth.service';

/** Default slide speed (ms) for a manual FAB open. */
const MANUAL_INTERVAL = 2200;
/** Slower speed (ms) for the first-time onboarding walkthrough — time to read each card. */
const ONBOARDING_INTERVAL = 5000;
/** localStorage key prefix — one flag per user so the walkthrough shows once per account. */
const SEEN_KEY = 'prepai_walkthrough_seen_';

@Component({
  selector: 'app-workflow-fab',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, WorkflowAnimationComponent],
  templateUrl: './workflow-fab.component.html',
  styleUrls: ['./workflow-fab.component.scss'],
  animations: [
    // Backdrop: fade in/out
    trigger('backdrop', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('220ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('180ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    // Modal card: scale + translate up
    trigger('modal', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(32px) scale(0.96)' }),
        animate('280ms cubic-bezier(0.16, 1, 0.3, 1)',
          style({ opacity: 1, transform: 'translateY(0) scale(1)' })),
      ]),
      transition(':leave', [
        animate('180ms ease-in',
          style({ opacity: 0, transform: 'translateY(20px) scale(0.97)' })),
      ]),
    ]),
    // FAB button: fade + scale in on load
    trigger('fab', [
      transition(':enter', [
        style({ opacity: 0, transform: 'scale(0.8) translateY(12px)' }),
        animate('360ms 400ms cubic-bezier(0.16, 1, 0.3, 1)',
          style({ opacity: 1, transform: 'scale(1) translateY(0)' })),
      ]),
    ]),
  ],
})
export class WorkflowFabComponent implements OnInit, OnDestroy {

  private readonly authService = inject(AuthService);

  readonly isOpen = signal(false);
  /** Used to mount/unmount the workflow component so it fully resets each open. */
  readonly isMounted = signal(false);
  /** Slide interval passed to the animation — slower on the first-time auto-run. */
  readonly playInterval = signal(MANUAL_INTERVAL);

  private _mountTimer: ReturnType<typeof setTimeout> | null = null;
  private _autoOpened = false;

  constructor() {
    // Auto-run the walkthrough exactly once, the first time a signed-in user lands
    // on the home page. Reacts to the (async) auth state resolving after app init.
    effect(() => {
      const user = this.authService.user();
      if (this.authService.role() !== 'USER' || !user?.id) return;
      if (this._autoOpened) return;

      const key = SEEN_KEY + user.id;
      if (localStorage.getItem(key)) return;
      // Only on the landing page — not if they deep-linked elsewhere.
      if (typeof window !== 'undefined' && window.location.pathname !== '/') return;

      this._autoOpened = true;
      localStorage.setItem(key, '1');
      // Small delay so the shell has settled before the modal animates in.
      setTimeout(() => this.open(ONBOARDING_INTERVAL), 600);
    });
  }

  ngOnInit(): void {}

  ngOnDestroy(): void {
    if (this._mountTimer) clearTimeout(this._mountTimer);
  }

  open(interval: number = MANUAL_INTERVAL): void {
    this.playInterval.set(interval);
    this.isOpen.set(true);
    // Mount workflow component one tick after overlay opens so :enter fires cleanly
    this._mountTimer = setTimeout(() => this.isMounted.set(true), 10);
    document.body.style.overflow = 'hidden';
  }

  close(): void {
    this.isMounted.set(false);
    // Short delay lets modal :leave animation play before backdrop disappears
    this._mountTimer = setTimeout(() => {
      this.isOpen.set(false);
      document.body.style.overflow = '';
    }, 200);
  }

  closeOnBackdrop(e: MouseEvent): void {
    if ((e.target as HTMLElement).classList.contains('wf-overlay')) {
      this.close();
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.isOpen()) this.close();
  }
}
