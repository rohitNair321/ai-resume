import { ChangeDetectionStrategy, Component, computed, inject, Injector, OnDestroy, signal } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CommonApp } from 'src/app/core/services/common';

@Component({
  standalone: true,
  selector: 'app-forgot-password',
  imports: [ReactiveFormsModule, RouterModule],
  templateUrl: './forgot-password.component.html',
  styleUrls: ['./forgot-password.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ForgotPasswordComponent extends CommonApp implements OnDestroy {
  private readonly fb = inject(FormBuilder);

  sending       = signal(false);
  success       = signal(false);
  error         = signal<string | null>(null);
  sentToEmail   = signal<string>('');
  remainingSeconds = signal(15 * 60);
  readonly countdownLabel = computed(() => {
    const value = this.remainingSeconds();
    return `${Math.floor(value / 60).toString().padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
  });
  private countdownTimer: ReturnType<typeof setInterval> | null = null;

  form: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
  });

  constructor(public override injector: Injector) {
    super(injector);
  }

  get email() { return this.form.get('email'); }

  onSubmit(): void {
    if (this.form.invalid || this.sending()) {
      this.form.markAllAsTouched();
      return;
    }

    const emailVal: string = this.form.value.email;
    this.sending.set(true);
    this.error.set(null);

    this.authService.forgotPassword(emailVal).subscribe({
      next: () => {
        this.sending.set(false);
        this.sentToEmail.set(emailVal);
        this.startExpiryCountdown();
        this.success.set(true);
      },
      error: (err: any) => {
        this.sending.set(false);
        this.error.set(err?.error?.message ?? err?.message ?? 'Unable to process request. Please try again.');
      },
    });
  }

  onContinueToReset(): void {
    this.router.navigate(['/auth/reset-password'], {
      queryParams: { email: this.sentToEmail() },
    });
  }

  onTryAgain(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = null;
    this.success.set(false);
    this.form.reset();
  }

  ngOnDestroy(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
  }

  private startExpiryCountdown(): void {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.remainingSeconds.set(15 * 60);
    this.countdownTimer = setInterval(() => {
      const next = Math.max(0, this.remainingSeconds() - 1);
      this.remainingSeconds.set(next);
      if (next === 0 && this.countdownTimer) {
        clearInterval(this.countdownTimer);
        this.countdownTimer = null;
      }
    }, 1000);
  }
}
