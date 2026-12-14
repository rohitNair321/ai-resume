import {
  Component, Input, Output, EventEmitter,
  ChangeDetectionStrategy, HostListener,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate, keyframes } from '@angular/animations';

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
        animate('150ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('panelIn', [
      transition(':enter', [
        animate('260ms cubic-bezier(0.22, 1, 0.36, 1)', keyframes([
          style({ opacity: 0, transform: 'scale(0.76)', offset: 0 }),
          style({ opacity: 1, transform: 'scale(1.03)', offset: 0.72 }),
          style({ opacity: 1, transform: 'scale(1)',    offset: 1 }),
        ])),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0, transform: 'scale(0.88)' })),
      ]),
    ]),
  ],
  template: `
    <!-- Flex-centered overlay so scale animations never fight translate(-50%, -50%) -->
    <div class="confirm-backdrop" @backdropIn (click)="onCancel()">
      <div
        class="confirm-panel"
        @panelIn
        role="alertdialog"
        aria-modal="true"
        [attr.aria-labelledby]="'confirm-title'"
        [attr.aria-describedby]="'confirm-desc'"
        (click)="$event.stopPropagation()">

        <div class="confirm-panel__icon confirm-panel__icon--{{ variant }}">
          <span class="material-icons" aria-hidden="true">{{ iconName }}</span>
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
    </div>
  `,
  styleUrls: ['./confirm-modal.component.scss'],
})
export class ConfirmModalComponent {
  @Input() title        = 'Are you sure?';
  @Input() message      = 'This action cannot be undone.';
  @Input() confirmLabel = 'Delete';
  @Input() cancelLabel  = 'Cancel';
  /** 'danger' | 'warning' | 'info' | 'success' */
  @Input() variant: 'danger' | 'warning' | 'info' | 'success' = 'danger';

  @Output() confirmed = new EventEmitter<void>();
  @Output() cancelled = new EventEmitter<void>();

  get iconName(): string {
    return this.variant === 'danger'  ? 'delete_forever'
         : this.variant === 'warning' ? 'warning_amber'
         : this.variant === 'success' ? 'check_circle_outline'
         : 'info_outline';
  }

  @HostListener('document:keydown.escape')
  onEscape(): void { this.onCancel(); }

  onConfirm(): void { this.confirmed.emit(); }
  onCancel():  void { this.cancelled.emit(); }
}
