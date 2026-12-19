import { ChangeDetectionStrategy, Component, inject, Injector, signal } from '@angular/core';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { CommonApp } from 'src/app/core/services/common';

@Component({
  standalone: true,
  selector: 'app-login',
  imports: [ReactiveFormsModule, RouterModule],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginComponent extends CommonApp {
  private readonly fb = inject(FormBuilder);

  isloading = signal<boolean>(false);
  error = signal<string | null>(null);
  showPassword = false;

  form: FormGroup = this.fb.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required, Validators.minLength(6)]],
    rememberMe: [true],
  });

  constructor(public override injector: Injector) {
    super(injector);
  }

  get email() {
    return this.form.get('email');
  }

  get password() {
    return this.form.get('password');
  }

  onSubmit(): void {
    if (this.form.invalid || this.isloading()) {
      this.form.markAllAsTouched();
      return;
    }

    this.isloading.set(true);
    this.error.set(null);

    this.authService.login(this.form.value).subscribe({
      next: () => {
        this.isloading.set(false);
        const returnUrl = this.authService.sanitizeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
        this.authService.setPendingReturnUrl(null);
        this.router.navigateByUrl(returnUrl ?? '/');
      },
      error: (err) => {
        this.isloading.set(false);
        this.error.set(err?.error?.message ?? err?.message ?? 'Login failed. Please check your credentials.');
      },
    });
  }

  onLoginWithGoogle(): void {
    this.isloading.set(true);
    this.error.set(null);
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    this.authService.loginWithGoogle(returnUrl).subscribe({
      error: (err) => {
        this.isloading.set(false);
        this.error.set(err?.message ?? 'Google login failed.');
      },
    });
  }

}