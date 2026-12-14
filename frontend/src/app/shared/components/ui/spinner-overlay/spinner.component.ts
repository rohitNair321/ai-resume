import {
  ChangeDetectionStrategy, Component, computed, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { LoadingService } from 'src/app/core/services/loading.service';

@Component({
  selector: 'app-spinner',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('180ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('140ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('scaleIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'scale(0.88) translateY(8px)' }),
        animate('220ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('160ms ease-in', style({ opacity: 0, transform: 'scale(0.92)' })),
      ]),
    ]),
  ],
  template: `
    @if (visible()) {
    <div class="spinner-overlay" @fadeIn aria-modal="true" role="dialog" aria-label="Loading">
      <div class="spinner-card" @scaleIn>

        <!-- Animated SVG ring (brand green) -->
        <div class="spinner-ring-wrap" aria-busy="true" role="status">
          <svg class="spinner-ring" viewBox="0 0 52 52" fill="none">
            <circle class="spinner-ring__track" cx="26" cy="26" r="21" />
            <circle class="spinner-ring__head"  cx="26" cy="26" r="21" />
          </svg>
          <!-- Inner pulsing dot -->
          <span class="spinner-dot"></span>
        </div>

        @if (message()) {
          <p class="spinner-message">{{ message() }}</p>
        }

        <!-- Bouncing dots row -->
        <div class="spinner-dots" aria-hidden="true">
          <span></span><span></span><span></span>
        </div>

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
}
