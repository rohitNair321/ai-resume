import { ChangeDetectionStrategy, Component, inject, Injector, signal } from '@angular/core';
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
export class ForgotPasswordComponent extends CommonApp {
  private readonly fb = inject(FormBuilder);

  sending       = signal(false);
  success       = signal(false);
  error         = signal<string | null>(null);
  sentToEmail   = signal<string>('');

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
    this.success.set(false);
    this.form.reset();
  }
}
