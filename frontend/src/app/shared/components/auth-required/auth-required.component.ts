import {
  Component, Input, ChangeDetectionStrategy, Injector,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { CommonApp } from 'src/app/core/services/common';
import { trigger, transition, style, animate } from '@angular/animations';

@Component({
  selector: 'app-auth-required',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './auth-required.component.html',
  styleUrls: ['./auth-required.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(20px)' }),
        animate('300ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class AuthRequiredComponent extends CommonApp {
  @Input() featureName = 'this feature';
  @Input() featureIcon = 'lock';
  @Input() description = 'Sign in to your account to access this feature and save your progress.';

  constructor(override injector: Injector) {
    super(injector);
  }

  goToLogin(): void {
    this.router.navigate(['/auth/login']);
  }

  goToRegister(): void {
    this.router.navigate(['/auth/register']);
  }
}
