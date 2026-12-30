import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { MiSpinner } from '@mimas-ui/angular';
import { LoadingService } from 'src/app/core/services/loading.service';

@Component({
  selector: 'app-spinner',
  standalone: true,
  imports: [CommonModule, MiSpinner],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('160ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('140ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('scaleIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'scale(0.92) translateY(6px)' }),
        animate('200ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('140ms ease-in', style({ opacity: 0, transform: 'scale(0.95)' })),
      ]),
    ]),
  ],
  template: `
    @if (visible()) {
    <div
      class="spinner-overlay"
      @fadeIn
      role="dialog"
      aria-modal="true"
      aria-busy="true"
      [attr.aria-label]="message() || 'Processing request'">
      <div class="spinner-card" @scaleIn>
        <div class="spinner-graphic" role="status" aria-live="polite">
          <mi-spinner
            type="orbit"
            size="lg"
            variant="primary"
            [label]="message() || 'Processing…'">
          </mi-spinner>
        </div>

        @if (message()) {
          <p class="spinner-message">{{ message() }}</p>
        }

        <p class="spinner-sub">Please stay on this screen while we finish…</p>

        @if (canDismiss()) {
          <button
            type="button"
            class="spinner-dismiss"
            (click)="dismissOverlay()">
            Taking longer than expected? Dismiss
          </button>
        }
      </div>
    </div>
    }
  `,
  styleUrls: ['./spinner.component.scss'],
})
export class SpinnerComponent {
  private readonly loading = inject(LoadingService);
  readonly visible = computed(() => this.loading.isLoading());
  readonly message = computed(() => this.loading.loadingMessage());
  readonly canDismiss = computed(() => this.loading.canDismiss());

  dismissOverlay(): void {
    this.loading.forceClear();
  }
}
