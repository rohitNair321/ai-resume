import { ChangeDetectionStrategy, Component, computed, inject, Injector, signal } from '@angular/core';
import { FormBuilder, FormGroup, ReactiveFormsModule, Validators, AbstractControl } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { CommonApp } from 'src/app/core/services/common';

@Component({
  standalone: true,
  selector: 'app-register',
  imports: [ReactiveFormsModule, RouterModule],
  templateUrl: './register.component.html',
  styleUrls: ['./register.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RegisterComponent extends CommonApp {
  private readonly fb = inject(FormBuilder);

  isLoading    = signal(false);
  error        = signal<string | null>(null);
  showPassword = false;
  showConfirm  = false;

  form: FormGroup = this.fb.group(
    {
      name:            ['', [Validators.required, Validators.minLength(2)]],
      email:           ['', [Validators.required, Validators.email]],
      password:        ['', [Validators.required, Validators.minLength(8)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: [RegisterComponent._passwordsMatch] }
  );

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

  readonly strengthLabel  = computed(() => ['', 'Weak', 'Fair', 'Strong'][this.passwordStrength()]);
  readonly strengthClass  = computed(() => ['', 'weak', 'fair', 'strong'][this.passwordStrength()]);

  constructor(public override injector: Injector) {
    super(injector);
    // Push reactive form value into a signal so passwordStrength() tracks it
    this.form.get('password')!.valueChanges.subscribe((v: string) => this._pwValue.set(v ?? ''));
  }

  static _passwordsMatch(group: AbstractControl) {
    const pw  = group.get('password')?.value;
    const cpw = group.get('confirmPassword')?.value;
    return pw === cpw ? null : { passwordMismatch: true };
  }

  get name()            { return this.form.get('name'); }
  get email()           { return this.form.get('email'); }
  get password()        { return this.form.get('password'); }
  get confirmPassword() { return this.form.get('confirmPassword'); }

  onSubmit(): void {
    if (this.form.invalid || this.isLoading()) {
      this.form.markAllAsTouched();
      return;
    }
    const { name, email, password } = this.form.value;
    this.isLoading.set(true);
    this.error.set(null);
    this.authService.register({ name, email, password }).subscribe({
      next: () => {
        this.isLoading.set(false);
        this.router.navigate(['/']);
      },
      error: (err: any) => {
        this.isLoading.set(false);
        this.error.set(err?.error?.message ?? err?.message ?? 'Unable to register. Please try again.');
      },
    });
  }

  onGoogleSignUp(): void {
    this.isLoading.set(true);
    this.error.set(null);
    this.authService.loginWithGoogle().subscribe({
      error: (err: any) => {
        this.isLoading.set(false);
        this.error.set(err?.message ?? 'Google sign-up failed.');
      },
    });
  }
}
