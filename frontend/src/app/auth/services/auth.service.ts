import { inject, Injectable, signal } from '@angular/core';
import { catchError, debounceTime, map, Observable, of, tap } from 'rxjs';
import { HttpClient } from '@angular/common/http';
import { environment } from 'src/environments/environments';
import { AppService, UserRole } from 'src/app/core/services/app.service';
import { LocalStorageService } from 'src/app/shared/services/local-storage.service';
import { Router } from '@angular/router';
import { ChatService } from 'src/app/core/services/chat.service';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';

export interface RegisterRequest {
  name: string;
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface AuthUser {
  id?: string;
  email?: string;
  name?: string;
  displayName?: string;
  username?: string;
  avatarUrl?: string;
  language?: string;
  role?: string;
  provider?: string;   // 'email' | 'google' — controls Security card visibility
  plan?: string;       // 'free' | 'pro' | 'premium' — gates paid UI
  createdAt?: string;  // ISO datetime — shown as "Member since …"
}

interface AuthPayload {
  token?: string;
  role?: string;
  id?: string;
  email?: string;
  user?: AuthUser;
  appData?: unknown;
}

const AUTH_RETURN_URL_KEY = 'prepai_auth_return_url_v1';

@Injectable({
  providedIn: 'root'
})
export class AuthService {

  private readonly http = inject(HttpClient);
  private readonly localStorageService = inject(LocalStorageService);
  private readonly router = inject(Router);
  public readonly appService = inject(AppService);
  private readonly chatService = inject(ChatService);
  private readonly analysisState = inject(AnalysisStateService);

  role = signal<UserRole>(null);
  user = signal<AuthUser | null>(null);
  token = signal<string | null>(this.localStorageService.getItem('auth_token'));

  private readonly apiBaseUrl = environment.apiBaseUrl;
  private readonly apiV1BaseUrl = `${this.apiBaseUrl}/auth`;
  private readonly httpOptions = {
    withCredentials: true
  };

  private normalizeRole(role?: string): UserRole {
    // Any known signed-in role counts as authenticated ('USER'). SUPER_ADMIN must map
    // here too — otherwise the login path (which uses this) leaves role=null and the
    // sidebar profile card stays hidden until a refresh (initiateApp sets 'USER' directly).
    // The full role stays on authService.user().role for admin-only checks.
    const r = (role || '').toLowerCase();
    return (r === 'admin' || r === 'user' || r === 'super_admin') ? 'USER' : null;
  }

  private extractAuthPayload(res: any): AuthPayload {
    return (res?.data ?? res ?? {}) as AuthPayload;
  }

  private applyAuthState(payload: AuthPayload): void {
    const role = this.normalizeRole(payload.role ?? payload.user?.role);
    const user: AuthUser = {
      id:          payload.id          ?? payload.user?.id,
      email:       payload.email       ?? payload.user?.email,
      name:        (payload as any).name        ?? (payload.user as any)?.name,
      displayName: (payload as any).displayName ?? (payload.user as any)?.displayName,
      username:    (payload as any).username    ?? (payload.user as any)?.username,
      avatarUrl:   (payload as any).avatarUrl   ?? (payload.user as any)?.avatarUrl,
      language:    (payload as any).language    ?? (payload.user as any)?.language,
      role:        payload.role        ?? payload.user?.role,
      provider:    (payload as any).provider    ?? (payload.user as any)?.provider,
      plan:        (payload as any).plan        ?? (payload.user as any)?.plan,
      createdAt:   (payload as any).createdAt   ?? (payload.user as any)?.createdAt,
    };

    if (payload.token) {
      this.token.set(payload.token);
      this.localStorageService.setItem('auth_token', payload.token);
    } else {
      this.token.set(this.localStorageService.getItem('auth_token'));
    }

    this.user.set(user);
    this.role.set(role);
    this.appService.syncAuthContext({ data: { ...payload, user } });
  }

  // Fetch profile data from Json.
  getCombinedData(): Observable<any> {
    return this.http.get<any>('assets/data/profile.json').pipe(
      debounceTime(100)
    );
  }

  register(payload: RegisterRequest): Observable<any> {
    return this.http.post(`${this.apiV1BaseUrl}/register`, payload, this.httpOptions).pipe(
      tap((res) => this.applyAuthState(this.extractAuthPayload(res))),
      map((res) => this.extractAuthPayload(res))
    );
  }

  login(payload: LoginRequest): Observable<any> {
    return this.http.post<any>(`${this.apiV1BaseUrl}/login`, payload, this.httpOptions).pipe(
      tap((res) => this.applyAuthState(this.extractAuthPayload(res))),
      map((res) => this.extractAuthPayload(res))
    );
  }

  /**
   * Redeems a single-use 60-second Google OAuth exchange code for the authenticated
   * session token + user profile so mobile browsers that drop cross-site cookies
   * (iOS Safari / iOS Chrome WebKit / Brave) stay signed in reliably.
   */
  exchangeOAuthCode(code: string): Observable<any> {
    return this.http.post<any>(`${this.apiV1BaseUrl}/exchange`, { code }, this.httpOptions).pipe(
      map((res: any) => {
        if (res?.authenticated && res?.user) {
          this.applyAuthState({ token: res.token, user: res.user });
        }
        return res;
      }),
      catchError(() => this.initiateApp())
    );
  }

  /**
   * Initialize app on startup to restore session from backend.
   * Backend returns { authenticated: boolean, user: UserDto | null, guestToken?: string }.
   */
  initiateApp(): Observable<any> {
    return this.http.get<any>(`${this.apiV1BaseUrl}/init`, this.httpOptions).pipe(
      map((res: any) => {
        if (res.authenticated && res.user) {
          this.user.set({
            id:          res.user.id,
            email:       res.user.email,
            name:        res.user.name,
            displayName: res.user.displayName,
            username:    res.user.username,
            avatarUrl:   res.user.avatarUrl,
            language:    res.user.language,
            role:        res.user.role,
            provider:    res.user.provider,
            plan:        res.user.plan,
            createdAt:   res.user.createdAt,
          });
          this.role.set('USER');
          this.appService.syncAuthContext(res.user);
        } else {
          this.user.set(null);
          this.role.set(null);
          this.appService.setRole(null);
          // Keep mobile guest session token in Bearer storage so guest quotas & resume migration work on iOS/mobile
          if (res?.guestToken) {
            this.token.set(res.guestToken);
            this.localStorageService.setItem('auth_token', res.guestToken);
          } else {
            this.token.set(null);
            this.localStorageService.removeItem('auth_token');
          }
        }
        return res;
      }),
      catchError((error) => {
        this.user.set(null);
        this.role.set(null);
        this.appService.setRole(null);
        return of({ authenticated: false, user: null, error });
      })
    );
  }

  /**
   * Security: only allow safe internal SPA paths (blocks open redirects like `//evil.com`,
   * `https://...`, `javascript:...`, or looping back to `/auth/*`).
   */
  sanitizeReturnUrl(raw?: string | null): string | null {
    const trimmed = (raw ?? '').trim();
    if (!trimmed.startsWith('/')) return null;
    if (trimmed.startsWith('//') || trimmed.includes('\\')) return null;
    if (trimmed.startsWith('/auth')) return null;
    if (/^\/[a-z]+:/i.test(trimmed)) return null;
    return trimmed;
  }

  setPendingReturnUrl(raw?: string | null): void {
    const safe = this.sanitizeReturnUrl(raw);
    try {
      if (typeof sessionStorage === 'undefined') return;
      if (safe) sessionStorage.setItem(AUTH_RETURN_URL_KEY, safe);
      else sessionStorage.removeItem(AUTH_RETURN_URL_KEY);
    } catch { /* ignore */ }
  }

  consumePendingReturnUrl(): string | null {
    try {
      if (typeof sessionStorage === 'undefined') return null;
      const raw = sessionStorage.getItem(AUTH_RETURN_URL_KEY);
      sessionStorage.removeItem(AUTH_RETURN_URL_KEY);
      return this.sanitizeReturnUrl(raw);
    } catch {
      return null;
    }
  }

  loginWithGoogle(returnUrl?: string | null): Observable<any> {
    this.setPendingReturnUrl(returnUrl);
    // Redirect to backend Google OAuth endpoint
    window.location.href = `${this.apiV1BaseUrl}/google`;
    return of({ success: true });
  }

  loginWithFacebook(): Observable<any> {
    // Placeholder for Facebook OAuth (not yet implemented)
    return of({ error: 'Facebook login not yet implemented' });
  }

  changePassword(currentPassword: string, newPassword: string): Observable<any> {
    return this.http.post(
      `${this.apiV1BaseUrl}/change-password`,
      { currentPassword, newPassword },
      this.httpOptions,
    );
  }

  forgotPassword(email: string): Observable<any> {
    return this.http.post(`${this.apiV1BaseUrl}/forgot-password`, { email }, this.httpOptions);
  }

  resetPassword(email: string, code: string, password: string): Observable<any> {
    return this.http.post(`${this.apiV1BaseUrl}/reset-password`, { email, code, password }, this.httpOptions);
  }

  updatePassword(passwordData: FormData): Observable<any> {
    return this.http.put(`${this.apiV1BaseUrl}/update-password`, passwordData, this.httpOptions);
  }

  /**
   * Clears in-memory Angular Signals and browser storage for an unauthenticated session
   * (used by the HTTP 401 interceptor when a session expires mid-flight).
   */
  logoutState(): void {
    this.chatService.clearSessions();
    this.user.set(null);
    this.role.set(null);
    this.token.set(null);
    this.appService.setRole(null);
    this.appService._profile.set(null);
    this.localStorageService.clear();
  }

  /**
   * Ends the server session and performs a clean full redirect to `/`.
   * Intentionally clears storage and navigates BEFORE mutating auth signals so protected
   * pages (e.g. Prep Plan) never flash `<app-auth-required>` during page teardown.
   */
  logout(): void {
    const finishRedirect = () => {
      try {
        this.localStorageService.clear();
        this.analysisState.clearStoredSnapshot();
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.removeItem(AUTH_RETURN_URL_KEY);
        }
      } catch { /* storage unavailable */ }
      window.location.replace('/');
    };

    this.http.post(`${this.apiV1BaseUrl}/logout`, {}, this.httpOptions).subscribe({
      next: () => finishRedirect(),
      error: () => finishRedirect(),
    });
  }
}
