import {
  Component, OnInit, inject, signal, effect, computed,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { BillingCardComponent } from 'src/app/shared/components/billing-card/billing-card.component';
import { HttpClient } from '@angular/common/http';
import { environment } from 'src/environments/environments';
import { AppService } from 'src/app/core/services/app.service';
import { AuthService } from 'src/app/auth/services/auth.service';
import { LoadingService } from 'src/app/core/services/loading.service';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, BillingCardComponent],
  templateUrl: './settings.component.html',
  styleUrls: ['./settings.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements OnInit {
  private readonly appService    = inject(AppService);
  private readonly authService   = inject(AuthService);
  private readonly loadingService = inject(LoadingService);
  private readonly router        = inject(Router);
  private readonly http          = inject(HttpClient);
  private readonly apiBase       = `${environment.apiBaseUrl}/user`;
  private readonly authApiBase   = `${environment.apiBaseUrl}/auth`;

  // ── Search ──────────────────────────────────────────────────────────────────
  readonly searchQuery = signal('');

  matchesSearch(card: string): boolean {
    const q = this.searchQuery().toLowerCase().trim();
    return !q || card.toLowerCase().includes(q);
  }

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

  // ── Appearance ──────────────────────────────────────────────────────────────
  theme    = signal<string>('system');
  language = signal('en');
  isSavingLang = signal(false);

  readonly LANGUAGES = [
    { value: 'en', label: 'English' },
    { value: 'hi', label: 'हिन्दी' },
    { value: 'ta', label: 'தமிழ்' },
    { value: 'te', label: 'తెలుగు' },
    { value: 'kn', label: 'ಕನ್ನಡ' },
    { value: 'mr', label: 'मराठी' },
  ];

  // ── AI Preferences ──────────────────────────────────────────────────────────
  questionCount = signal(20);
  difficulty    = signal<string>('mixed');
  aiModel       = signal('llama3');
  isSavingAi    = signal(false);
  aiSaved       = signal(false);

  readonly AI_MODELS = [
    { value: 'llama3',              label: 'llama3 (fast, local)' },
    { value: 'deepseek-r1:latest',  label: 'deepseek-r1 (reasoning)' },
    { value: 'qwen2.5-coder:7b',    label: 'qwen2.5-coder (coding)' },
  ];

  navPlacement = signal<string>('sidebar');

  // ── Danger zone ─────────────────────────────────────────────────────────────
  showDeleteConfirm = signal(false);
  deleteConfirmText = signal('');

  constructor() {
    // Theme effect — applies instantly without waiting for save
    effect(() => {
      const t = this.theme();
      const resolved = t === 'system'
        ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : t;
      document.documentElement.setAttribute('data-theme', resolved);
      localStorage.setItem('prepai_theme', t);
    });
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
    this.language.set(u?.language ?? 'en');

    const saved = localStorage.getItem('prepai_theme') as string | null;
    if (saved) this.theme.set(saved);

    const nav = localStorage.getItem('prepai_nav_placement') as string | null;
    if (nav) this.navPlacement.set(nav);

    const aiPrefs = localStorage.getItem('prepai_ai_prefs');
    if (aiPrefs) {
      try {
        const p = JSON.parse(aiPrefs);
        if (p.questionCount) this.questionCount.set(p.questionCount);
        if (p.difficulty)    this.difficulty.set(p.difficulty);
        if (p.aiModel)       this.aiModel.set(p.aiModel);
      } catch { /* ignore */ }
    }
  }

  // ── Account actions ──────────────────────────────────────────────────────────

  saveDisplayName(): void {
    if (this.isSavingName()) return;
    this.isSavingName.set(true);
    this.nameSuccess.set(false);
    this.loadingService.show('Saving your name…');
    this.http.patch(`${this.apiBase}/me`, { displayName: this.displayName() }, { withCredentials: true }).subscribe({
      next: () => {
        this.isSavingName.set(false);
        this.loadingService.hide();
        this.nameSuccess.set(true);
        setTimeout(() => this.nameSuccess.set(false), 2500);
        this.authService.user.update((u: any) => u ? { ...u, displayName: this.displayName() } : u);
      },
      error: () => {
        this.isSavingName.set(false);
        this.loadingService.hide();
      },
    });
  }

  saveUsername(): void {
    if (this.isSavingUser()) return;
    this.isSavingUser.set(true);
    this.userError.set('');
    this.userSuccess.set(false);
    this.loadingService.show('Saving username…');
    this.http.patch(`${this.apiBase}/me`, { username: this.username() }, { withCredentials: true }).subscribe({
      next: () => {
        this.isSavingUser.set(false);
        this.loadingService.hide();
        this.userSuccess.set(true);
        setTimeout(() => this.userSuccess.set(false), 2500);
        this.authService.user.update((u: any) => u ? { ...u, username: this.username() } : u);
      },
      error: (err) => {
        this.isSavingUser.set(false);
        this.loadingService.hide();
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
    this.loadingService.show('Updating your password…');

    this.authService.changePassword(this.currentPassword(), this.newPassword()).subscribe({
      next: () => {
        this.pwChanging.set(false);
        this.loadingService.hide();
        this.pwChangeSuccess.set(true);
        // Clear all password fields on success
        this.currentPassword.set('');
        this.newPassword.set('');
        this.newPasswordConfirm.set('');
        setTimeout(() => this.pwChangeSuccess.set(false), 4000);
      },
      error: (err: any) => {
        this.pwChanging.set(false);
        this.loadingService.hide();
        this.pwChangeError.set(err?.error?.message ?? 'Failed to change password. Please try again.');
      },
    });
  }

  // ── Appearance actions ────────────────────────────────────────────────────────

  saveLanguage(): void {
    this.isSavingLang.set(true);
    this.loadingService.show('Saving language preference…');
    this.http.patch(`${this.apiBase}/me`, { language: this.language() }, { withCredentials: true }).subscribe({
      next: () => {
        this.isSavingLang.set(false);
        this.loadingService.hide();
        this.authService.user.update((u: any) => u ? { ...u, language: this.language() } : u);
      },
      error: () => {
        this.isSavingLang.set(false);
        this.loadingService.hide();
      },
    });
  }

  setNavPlacement(p: string): void {
    this.navPlacement.set(p);
    this.appService.setNavPlacement(p as 'sidebar' | 'topbar');
  }

  // ── AI prefs actions ──────────────────────────────────────────────────────────

  saveAiPrefs(): void {
    localStorage.setItem('prepai_ai_prefs', JSON.stringify({
      questionCount: this.questionCount(),
      difficulty:    this.difficulty(),
      aiModel:       this.aiModel(),
    }));
    this.aiSaved.set(true);
    setTimeout(() => this.aiSaved.set(false), 2000);
  }

  // ── Privacy actions (Phase 16.1) ──────────────────────────────────────────────

  downloadData(): void {
    if (this.isExporting()) return;
    this.isExporting.set(true);
    this.http.get(`${this.apiBase}/export`, { withCredentials: true, responseType: 'blob' }).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob as Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `prepai-my-data-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        this.isExporting.set(false);
      },
      error: () => { this.isExporting.set(false); alert('Export failed. Please try again.'); },
    });
  }

  // ── Danger zone actions ───────────────────────────────────────────────────────

  deleteAccount(): void {
    if (this.deleteConfirmText() !== 'DELETE') return;
    this.loadingService.show('Deleting your account…');
    this.http.delete(`${this.apiBase}/me`, { withCredentials: true }).subscribe({
      next: () => {
        this.loadingService.hide();
        this.authService.logout();
      },
      error: () => {
        this.loadingService.hide();
        alert('Failed to delete account. Please try again.');
      },
    });
  }

  goBack(): void { this.router.navigate(['/']); }

  convertGuestToAccount(): void {
    // Registration preserves the active guest cookie; the backend upgrades that session on success.
    this.router.navigate(['/auth/register'], { queryParams: { migration: 'guest' } });
  }
}
