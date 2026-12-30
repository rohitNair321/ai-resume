import {
  Component, OnInit, inject, signal, effect, computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { BillingCardComponent } from 'src/app/shared/components/billing-card/billing-card.component';
import { HttpClient } from '@angular/common/http';
import { finalize } from 'rxjs';
import { environment } from 'src/environments/environments';
import { AuthService } from 'src/app/auth/services/auth.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import { LoadingService } from 'src/app/core/services/loading.service';
import { ThemeService } from 'src/app/core/theme/theme.service';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, BillingCardComponent],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements OnInit {
  private readonly authService   = inject(AuthService);
  readonly featureFlags          = inject(FeatureFlagsService);
  private readonly loadingService = inject(LoadingService);
  private readonly themeService  = inject(ThemeService);
  private readonly router        = inject(Router);
  private readonly http          = inject(HttpClient);
  private readonly apiBase       = `${environment.apiBaseUrl}/user`;
  private readonly authApiBase   = `${environment.apiBaseUrl}/auth`;

  // ── Account ─────────────────────────────────────────────────────────────────
  readonly user = computed(() => this.authService.user());

  displayName  = signal('');
  username     = signal('');
  email        = signal('');
  provider     = signal('email');
  memberSince  = signal('');

  isSavingName = signal(false);
  isSavingUser = signal(false);
  nameSuccess  = signal(false);
  userSuccess  = signal(false);
  userError    = signal('');

  // ── Privacy — data export (Phase 16.1) ──────────────────────────────────────
  isExporting  = signal(false);

  // ── Security — Change Password ──────────────────────────────────────────────
  currentPassword    = signal('');
  newPassword        = signal('');
  newPasswordConfirm = signal('');
  showCurrent        = signal(false);
  showNew            = signal(false);
  showNewConfirm     = signal(false);
  pwChanging         = signal(false);
  pwChangeError      = signal('');
  pwChangeSuccess    = signal(false);

  // Eye-toggle helpers (arrow functions not allowed in Angular templates)
  toggleShowCurrent()    { this.showCurrent.update(v => !v); }
  toggleShowNew()        { this.showNew.update(v => !v); }
  toggleShowNewConfirm() { this.showNewConfirm.update(v => !v); }

  // Per-requirement flags (regex literals not allowed in Angular templates)
  readonly pwHas8Chars = computed(() => this.newPassword().length >= 8);
  readonly pwHasUpper  = computed(() => /[A-Z]/.test(this.newPassword()));
  readonly pwHasNumber = computed(() => /[0-9]/.test(this.newPassword()));
  readonly pwHasSymbol = computed(() => /[^a-zA-Z0-9]/.test(this.newPassword()));

  /** 0=empty, 1=weak, 2=fair, 3=strong */
  readonly newPwStrength = computed(() => {
    const val = this.newPassword();
    if (!val) return 0;
    if (val.length < 8) return 1;
    const score = [/[a-z]/, /[A-Z]/, /\d/, /[^a-zA-Z0-9]/].filter(r => r.test(val)).length;
    return score >= 3 ? 3 : score >= 2 ? 2 : 1;
  });

  readonly newPwStrengthLabel = computed(() =>
    ['', 'Weak', 'Fair', 'Strong'][this.newPwStrength()]);
  readonly newPwStrengthClass = computed(() =>
    ['', 'weak', 'fair', 'strong'][this.newPwStrength()]);

  /** All conditions met: current filled, new is STRONG, passwords match, not already saving */
  readonly canChangePassword = computed(() =>
    !!this.currentPassword().trim() &&
    this.newPwStrength() === 3 &&
    this.newPassword() === this.newPasswordConfirm() &&
    !!this.newPasswordConfirm() &&
    !this.pwChanging()
  );

  // ── Appearance (delegated directly to ThemeService as single source of truth) ─
  readonly theme = computed<'light' | 'dark' | 'system'>(() => {
    const pref = this._appearancePref();
    if (pref === 'system') return 'system';
    return this.themeService.isDark() ? 'dark' : 'light';
  });
  private readonly _appearancePref = signal<'light' | 'dark' | 'system'>('light');

  // ── Danger zone ─────────────────────────────────────────────────────────────
  showDeleteConfirm = signal(false);
  deleteConfirmText = signal('');

  constructor() {}

  /** Imperatively updates appearance mode so sidebar dark toggle & /settings never fight each other. */
  selectThemeMode(mode: 'light' | 'dark' | 'system'): void {
    this._appearancePref.set(mode);
    const shouldBeDark = mode === 'system'
      ? (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      : mode === 'dark';
    this.themeService.setDarkMode(shouldBeDark);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('prepai_theme', mode);
    }
  }

  ngOnInit(): void {
    const u = this.authService.user();
    this.displayName.set(u?.displayName ?? u?.name ?? '');
    this.username.set(u?.username ?? '');
    this.email.set(u?.email ?? '');
    this.provider.set(u?.provider ?? 'email');
    this.memberSince.set(u?.createdAt
      ? new Date(u.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
      : '');
    // Initialize Appearance indicator from live ThemeService state without overriding user's sidebar choice
    this._appearancePref.set(this.themeService.isDark() ? 'dark' : 'light');
  }

  // ── Account actions ──────────────────────────────────────────────────────────

  saveDisplayName(): void {
    if (this.isSavingName()) return;
    this.isSavingName.set(true);
    this.nameSuccess.set(false);
    this.http.patch(`${this.apiBase}/me`, { displayName: this.displayName() }, { withCredentials: true }).pipe(
      finalize(() => this.isSavingName.set(false)),
    ).subscribe({
      next: () => {
        this.nameSuccess.set(true);
        setTimeout(() => this.nameSuccess.set(false), 2500);
        this.authService.user.update((u: any) => u ? { ...u, displayName: this.displayName() } : u);
      },
      error: () => { /* handled by interceptor */ },
    });
  }

  saveUsername(): void {
    if (this.isSavingUser()) return;
    this.isSavingUser.set(true);
    this.userError.set('');
    this.userSuccess.set(false);
    this.http.patch(`${this.apiBase}/me`, { username: this.username() }, { withCredentials: true }).pipe(
      finalize(() => this.isSavingUser.set(false)),
    ).subscribe({
      next: () => {
        this.userSuccess.set(true);
        setTimeout(() => this.userSuccess.set(false), 2500);
        this.authService.user.update((u: any) => u ? { ...u, username: this.username() } : u);
      },
      error: (err) => {
        this.userError.set(err?.error?.message ?? 'Username already taken');
      },
    });
  }

  // ── Security actions ──────────────────────────────────────────────────────────

  changePassword(): void {
    if (!this.canChangePassword()) return;
    this.pwChanging.set(true);
    this.pwChangeError.set('');
    this.pwChangeSuccess.set(false);

    this.authService.changePassword(this.currentPassword(), this.newPassword()).pipe(
      finalize(() => this.pwChanging.set(false)),
    ).subscribe({
      next: () => {
        this.pwChangeSuccess.set(true);
        // Clear all password fields on success
        this.currentPassword.set('');
        this.newPassword.set('');
        this.newPasswordConfirm.set('');
        setTimeout(() => this.pwChangeSuccess.set(false), 4000);
      },
      error: (err: any) => {
        this.pwChangeError.set(err?.error?.message ?? 'Failed to change password. Please try again.');
      },
    });
  }

  // ── Privacy actions (Phase 16.1) ──────────────────────────────────────────────

  downloadData(): void {
    if (this.isExporting()) return;
    this.isExporting.set(true);
    const releaseLoader = this.loadingService.start('Preparing your data export…');
    this.http.get(`${this.apiBase}/export`, { withCredentials: true, responseType: 'blob' }).pipe(
      finalize(() => {
        this.isExporting.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob as Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `prepai-my-data-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
      },
      error: () => { /* handled by interceptor */ },
    });
  }

  // ── Danger zone actions ───────────────────────────────────────────────────────

  deleteAccount(): void {
    if (this.deleteConfirmText() !== 'DELETE') return;
    const releaseLoader = this.loadingService.start('Deleting your account…');
    this.http.delete(`${this.apiBase}/me`, { withCredentials: true }).pipe(
      finalize(releaseLoader),
    ).subscribe({
      next: () => {
        this.authService.logout();
      },
      error: () => { /* handled by interceptor */ },
    });
  }

  goBack(): void { this.router.navigate(['/']); }

  convertGuestToAccount(): void {
    // Registration preserves the active guest cookie; the backend upgrades that session on success.
    this.router.navigate(['/auth/register'], { queryParams: { migration: 'guest' } });
  }
}
