import {
  ChangeDetectionStrategy, Component, computed, inject,
  Injector, signal, OnInit,
} from '@angular/core';
import {
  AbstractControl, FormBuilder, FormGroup,
  ReactiveFormsModule, Validators,
} from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { CommonApp } from 'src/app/core/services/common';

@Component({
  standalone: true,
  selector: 'app-reset-password',
  imports: [ReactiveFormsModule, RouterModule],
  templateUrl: './reset-password.component.html',
  styleUrls: ['./reset-password.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResetPasswordComponent extends CommonApp implements OnInit {
  private readonly fb   = inject(FormBuilder);

  isLoading     = signal(false);
  success       = signal(false);
  error         = signal<string | null>(null);
  showPassword  = false;
  showConfirm   = false;

  form: FormGroup = this.fb.group(
    {
      email:           ['', [Validators.required, Validators.email]],
      code:            ['', [Validators.required, Validators.pattern(/^\d{6}$/)]],
      password:        ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [ResetPasswordComponent._passwordsMatch] }
  );

  static _passwordsMatch(group: AbstractControl) {
    const pw  = group.get('password')?.value;
    const cpw = group.get('confirmPassword')?.value;
    return pw === cpw ? null : { passwordMismatch: true };
  }

  // Tracks the live password value as a signal so computed() dependencies work correctly
  private readonly _pwValue = signal('');

  // Password strength: 0 = empty, 1 = weak, 2 = fair, 3 = strong
  readonly passwordStrength = computed(() => {
    const val = this._pwValue();
    if (!val) return 0;
    if (val.length < 8) return 1;
    const score = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(r => r.test(val)).length;
    return score >= 3 ? 3 : score >= 2 ? 2 : 1;
  });

  readonly strengthLabel = computed(() => ['', 'Weak', 'Fair', 'Strong'][this.passwordStrength()]);
  readonly strengthClass = computed(() => ['', 'weak', 'fair', 'strong'][this.passwordStrength()]);

  constructor(public override injector: Injector) {
    super(injector);
    // Push reactive form value into a signal so passwordStrength() tracks it
    this.form.get('password')!.valueChanges.subscribe((v: string) => this._pwValue.set(v ?? ''));
  }

  ngOnInit(): void {
    const emailParam = this.route.snapshot.queryParamMap.get('email');
    if (emailParam) {
      this.form.get('email')?.setValue(emailParam);
    }
  }

  get email()           { return this.form.get('email'); }
  get code()            { return this.form.get('code'); }
  get password()        { return this.form.get('password'); }
  get confirmPassword() { return this.form.get('confirmPassword'); }

  onSubmit(): void {
    if (this.form.invalid || this.isLoading()) {
      this.form.markAllAsTouched();
      return;
    }

    const { email, code, password } = this.form.value;
    this.isLoading.set(true);
    this.error.set(null);

    this.authService.resetPassword(email, code, password).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.success.set(true);
      },
      error: (err: any) => {
        this.isLoading.set(false);
        this.error.set(
          err?.error?.message ?? err?.message ?? 'Reset failed. The code may have expired.'
        );
      },
    });
  }

  onGoToLogin(): void {
    this.router.navigate(['/auth/login']);
  }
}
