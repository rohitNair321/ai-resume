import {
  Component, Input, Output, EventEmitter,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';

@Component({
  selector: 'app-confirm-modal',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('backdropIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('180ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('140ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('panelIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'scale(0.94) translateY(12px)' }),
        animate('200ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0, transform: 'scale(0.96) translateY(6px)' })),
      ]),
    ]),
  ],
  template: `
    <!-- Backdrop -->
    <div class="confirm-backdrop" @backdropIn (click)="onCancel()"></div>

    <!-- Panel -->
    <div class="confirm-panel" @panelIn role="alertdialog" [attr.aria-labelledby]="'confirm-title'" [attr.aria-describedby]="'confirm-desc'">
      <div class="confirm-panel__icon confirm-panel__icon--{{ variant }}">
        <span class="material-icons">{{ iconName }}</span>
      </div>

      <h3 class="confirm-panel__title" id="confirm-title">{{ title }}</h3>
      <p class="confirm-panel__desc" id="confirm-desc">{{ message }}</p>

      <div class="confirm-panel__actions">
        <button class="confirm-btn confirm-btn--cancel" (click)="onCancel()" type="button">
          {{ cancelLabel }}
        </button>
        <button
          class="confirm-btn confirm-btn--confirm confirm-btn--{{ variant }}"
          (click)="onConfirm()"
          type="button"
          cdkFocusInitial>
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  `,
  styleUrls: ['./confirm-modal.component.scss'],
})
export class ConfirmModalComponent {
  @Input() title        = 'Are you sure?';
  @Input() message      = 'This action cannot be undone.';
  @Input() confirmLabel = 'Delete';
  @Input() cancelLabel  = 'Cancel';
  /** 'danger' | 'warning' | 'info' */
  @Input() variant: 'danger' | 'warning' | 'info' = 'danger';

  @Output() confirmed = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  get iconName(): string {
    return this.variant === 'danger' ? 'delete_forever'
         : this.variant === 'warning' ? 'warning_amber'
         : 'info_outline';
  }

  onConfirm(): void { this.confirmed.emit(); }
  onCancel():  void { this.cancelled.emit(); }
}
