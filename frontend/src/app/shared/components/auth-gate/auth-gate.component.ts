import {
  Component, Input, Output, EventEmitter, ChangeDetectionStrategy, Injector,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { CommonApp } from 'src/app/core/services/common';
import { trigger, transition, style, animate } from '@angular/animations';

@Component({
  selector: 'app-auth-gate',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './auth-gate.component.html',
  styleUrls: ['./auth-gate.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeIn', [
      transition(':enter', [
        style({ opacity: 0 }),
        animate('160ms ease-out', style({ opacity: 1 })),
      ]),
      transition(':leave', [
        animate('120ms ease-in', style({ opacity: 0 })),
      ]),
    ]),
    trigger('slideUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(20px) scale(0.97)' }),
        animate('200ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('140ms ease-in', style({ opacity: 0, transform: 'translateY(12px)' })),
      ]),
    ]),
  ],
})
export class AuthGateComponent extends CommonApp {
  @Input() visible = false;
  @Input() totalQuestions = 0;
  @Output() closed = new EventEmitter<void>();

  constructor(override injector: Injector) {
    super(injector);
  }

  close(): void {
    this.closed.emit();
  }

  goToLogin(): void {
    this.closed.emit();
    this.router.navigate(['/auth/login']);
  }

  goToRegister(): void {
    this.closed.emit();
    this.router.navigate(['/auth/register']);
  }

  onBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('auth-gate__backdrop')) {
      this.close();
    }
  }
}
