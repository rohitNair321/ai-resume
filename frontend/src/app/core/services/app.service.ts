import { HttpClient } from "@angular/common/http";
import { inject, Injectable, Signal, signal } from "@angular/core";
import { EMPTY, map, Observable, switchMap, tap, timer } from "rxjs";
import { LocalStorageService } from "src/app/shared/services/local-storage.service";
import { environment } from "src/environments/environments";

export type UserRole = 'USER' | null;

export interface SessionUser {
    id: string | null;
    email: string | null;
    role: UserRole;
}

export interface SessionState {
    isAuthenticated: boolean;
    role: UserRole;
    token: string | null;
    user: SessionUser | null;
}

export interface ChatGroup {
    id: string;
    title: string;
    model?: string;
    user_id?: string;
    created_at: string;
    updated_at: string;
    messages?: ChatJsonMessage[];
}

export interface ChatJsonMessage {
    sender: 'user' | 'bot';
    text: string;
    time: string;
}

@Injectable({ providedIn: 'root' })
export class AppService {

    private readonly http = inject(HttpClient);
    private readonly localStorageService = inject(LocalStorageService);
    private readonly apiBaseUrl = environment.apiBaseUrl;

    appState = signal<AppState>(initialState);
    role = signal<UserRole>(null);
    currentUser = signal<SessionUser | null>(null);

    readonly navPlacement = signal<'sidebar' | 'topbar'>(
        (typeof localStorage !== 'undefined'
            ? (localStorage.getItem('prepai_nav_placement') as 'sidebar' | 'topbar' | null)
            : null) ?? 'sidebar'
    );

    setNavPlacement(p: 'sidebar' | 'topbar') {
        this.navPlacement.set(p);
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem('prepai_nav_placement', p);
        }
    }
    session = signal<SessionState>({
        isAuthenticated: false,
        role: null,
        token: this.localStorageService.getItem('auth_token'),
        user: null,
    });
    chatGroups = signal<ChatGroup[]>([]);

    readonly api = {
        base:         this.apiBaseUrl,
        auth:         `${this.apiBaseUrl}/auth`,
        user:         `${this.apiBaseUrl}/user`,
        profile:      `${this.apiBaseUrl}/profile`,
        contact:      `${this.apiBaseUrl}/contact`,
        aiChat:       `${this.apiBaseUrl}/ai-chat`,
        chat:         `${this.apiBaseUrl}/chat`,
        chatSessions: `${this.apiBaseUrl}/chat-sessions`,
        resume:       `${this.apiBaseUrl}/resume`,
        interview:    `${this.apiBaseUrl}/interview`,
        job:          `${this.apiBaseUrl}/job`,
        career:       `${this.apiBaseUrl}/career`,
        admin:        `${this.apiBaseUrl}/admin`,
        gap:          `${this.apiBaseUrl}/gap`,
        billing:      `${this.apiBaseUrl}/billing`,
    } as const;

    private readonly httpOptions = {
        withCredentials: true
    };

    _profile = signal<Profile | null>(null);
    readonly profile: Signal<Profile | null> = this._profile;

    _notifications = signal<Notification | null>(null);
    readonly notifications: Signal<Notification | null> = this._notifications;

    token = signal<string | null>(this.localStorageService.getItem('auth_token'));

    hasValidToken(): boolean {
        const token = this.localStorageService.getItem('auth_token');
        return !!token;
    }

    getCurrentUserId(): string | null {
        return this.currentUser()?.id ?? this.profile()?.id ?? null;
    }

    getSessionValue<T = unknown>(key: string): T | null {
        return this.localStorageService.getItem(key) as T | null;
    }

    setSessionValue(key: string, value: string): void {
        this.localStorageService.setItem(key, value);
    }

    clearSessionValue(key: string): void {
        this.localStorageService.removeItem(key);
    }

    syncAuthContext(payload: any): void {
        const data = payload?.data ?? payload ?? {};
        // Use the authenticated flag when present (from /auth/init), otherwise
        // fall back to checking if a user id exists (from /auth/login, /auth/register).
        const isAuthenticated = data.authenticated === true || !!(data.id ?? data.user?.id);
        const role: UserRole = isAuthenticated ? 'USER' : null;

        const token = data.token ?? this.localStorageService.getItem('auth_token');
        if (token) {
            this.localStorageService.setItem('auth_token', token);
            this.token.set(token);
        } else {
            this.localStorageService.removeItem('auth_token');
            this.token.set(null);
        }

        const user: SessionUser = {
            id: data.id ?? data.user?.id ?? null,
            email: data.email ?? data.user?.email ?? null,
            role,
        };

        this.currentUser.set(user);
        this.role.set(role);
        this.session.set({
            isAuthenticated,
            role,
            token: token ?? null,
            user,
        });

        this.appState.update(state => ({
            ...state,
            role,
            token: token ?? null,
        }));
    }

    fetchSessionValues(): Observable<any> {
        return this.http.get<any>(`${this.api.auth}/init`, this.httpOptions).pipe(
            tap((res) => this.syncAuthContext(res))
        );
    }

    // Fetch profile from server and update signal
    getProfile(): Observable<Profile | null> {
        return this.http.get<{ profile: Profile | null }>(`${this.api.profile}/getMyProfile`, this.httpOptions)
            .pipe(
                map(r => r.profile || null),
                tap(p => this._profile.set(p))
            );
    }

    updateProfile(formData: FormData): Observable<Profile> {
        return this.http.put<{ profile: Profile }>(`${this.api.profile}/saveUpdateMyProfile`, formData, this.httpOptions).pipe(
            map(r => r.profile),
            tap(updated => this._profile.set(updated))
        );
    }

    getResumeSignedUrl(): Observable<{ url: string, expires_in: number }> {
        return this.http.get<{ url: string, expires_in: number }>(`${this.api.profile}/me/resume`, this.httpOptions);
    }

    setLocalProfile(profile: Profile | null) {
        this._profile.set(profile);
    }

    loadChatGroups(): Observable<ChatGroup[]> {
        return this.http.get<ChatGroup[]>(`${this.api.chatSessions}/getSessions`, this.httpOptions).pipe(
            map((groups) => groups ?? []),
            tap((groups) => this.chatGroups.set(groups))
        );
    }

    getChatGroupById(id: string): Observable<ChatGroup> {
        return this.http.get<ChatGroup>(`${this.api.chatSessions}/getSessionById/${id}`, this.httpOptions);
    }

    getChatMessages(sessionId: string): Observable<ChatGroup[]> {
        return this.http.get<ChatGroup[]>(`${this.api.chatSessions}/messages/${sessionId}`, this.httpOptions);
    }

    createChatGroup(title: string, model: string = 'o4-mini'): Observable<ChatGroup> {
        const userId = this.getCurrentUserId();
        const payload: { title: string; model: string; userId?: string } = { title, model };
        if (userId) payload.userId = userId;

        return this.http.post<ChatGroup>(`${this.api.chatSessions}/createSession`, payload, this.httpOptions).pipe(
            tap((session) => {
                this.chatGroups.update((groups) => [session, ...groups.filter(g => g.id !== session.id)]);
            })
        );
    }

    deleteChatGroup(id: string): Observable<unknown> {
        return this.http.delete(`${this.api.chatSessions}/deleteSessionById/${id}`, this.httpOptions).pipe(
            tap(() => this.chatGroups.update((groups) => groups.filter((group) => group.id !== id)))
        );
    }

    deleteAllChatGroups(): Observable<unknown> {
        return this.http.delete(`${this.api.chatSessions}/deleteAllSessions`, this.httpOptions).pipe(
            tap(() => this.chatGroups.set([]))
        );
    }

    sendContactMessage(formData: any): Observable<any> {
        return this.http.post<any>(`${this.api.contact}/send`, formData, this.httpOptions).pipe(
            map((res) => res)
        );
    }

    getNotifications(): Observable<Notification> {
        if (this.role() === 'USER') {
            return timer(0, 20 * 60 * 1000).pipe(
                switchMap(() => this.http.get<Notification>(`${this.api.contact}/notifications`, this.httpOptions)),
                map(notification => notification || null),
                tap(notification => this._notifications.set(notification))
            );
        }
        return EMPTY;
    }

    markMessageAsRead(id: string): Observable<Notification> {
        return this.http.put<Notification>(`${this.api.contact}/notifications/${id}/read`, {}, this.httpOptions).pipe(
            map(notification => notification || null),
            tap(notification => this._notifications.set(notification))
        );
    }

    deleteMessage(id: string): Observable<Notification> {
        return this.http.delete<Notification>(`${this.api.contact}/delete/${id}`, this.httpOptions).pipe(
            map(notification => notification || null),
            tap(notification => this._notifications.set(notification))
        );
    }

    setRole(newRole: UserRole) {
        this.role.set(newRole);
        this.session.update((session) => ({
            ...session,
            role: newRole,
            isAuthenticated: newRole === 'USER',
        }));
    }

    isAuthorized(): boolean {
        return this.role() === 'USER';
    }

    intialAppState() {
        this.appState.set(initialState);
        this.session.set({ isAuthenticated: false, role: null, token: null, user: null });
        this.currentUser.set(null);
        this.chatGroups.set([]);
        this.role.set(null);
        this._profile.set(null);
        this.localStorageService.clear();
    }

    aiChat(message: string, sessionId: string | null): Observable<AiChatResponse> {
        const userId = this.getCurrentUserId();
        const payload: { message: string; role: UserRole; sessionId?: string; userId?: string } = {
            message,
            role: this.role(),
        };
        if (sessionId) payload.sessionId = sessionId;
        if (userId) payload.userId = userId;

        return this.http.post<AiChatResponse>(this.api.aiChat, payload, this.httpOptions);
    }
}

interface AppState {
    role: UserRole;
    token: string | null;
    _profile: Profile | null;
    _notification: Notification | null;
}

const initialState: AppState = {
    role: null,
    token: null,
    _profile: null,
    _notification: null
};

export interface Notification {
    notificationList: NotificationDTO[];
    success: string;
    unreadCount: number;
}

export interface NotificationDTO {
    id: string;
    first_name: string;
    last_name: string;
    email: string;
    message: string;
    is_read: boolean;
    created_at: string;
}

export interface ContactMessage {
    id?: string;
    first_name: string;
    last_name: string;
    email: string;
    message: string;
}

export interface Experience {
    role: string;
    company: string;
    startDate: string;
    endDate?: string;
    present?: boolean;
    description?: string;
}

export interface Profile {
    id?: string;
    full_name?: string;
    description?: string;
    email?: string;
    primary_phone?: string;
    logo_initials?: string;
    secondary_phone?: string;
    location?: string;
    website?: string;
    linkedin?: string;
    github?: string;
    open_to_work?: boolean;
    skills?: string[];
    experiences?: ExperienceDTO[];
    currenttheme?: string;
    themes?: ThemeDefinition[];
    avatar_url?: string;
    resume_url?: string;
    created_at?: string;
    updated_at?: string;
}

export interface ProfileUpdateDTO {
    full_name?: string;
    description?: string;
    email?: string;
    primary_phone?: string;
    secondary_phone?: string;
    location?: string;
    website?: string;
    linkedin?: string;
    github?: string;
    open_to_work?: boolean;
    skills?: string[];
    experiences?: ExperienceDTO[];
    avatar?: File;
    resume?: File;
}

export interface ExperienceDTO {
    role: string;
    company: string;
    startDate: string;
    endDate?: string;
    present?: boolean;
    description?: string;
    projects?: ProjectDTO[];
}

export interface ProjectDTO {
    name: string;
    description?: string;
    techStack?: string[];
    link?: string;
    highlights?: string[];
}

export interface ThemeDefinition {
    id: string;
    name: string;
    tokens: Record<string, string>;
    darkTokens?: Record<string, string>;
}

interface AiChatResponse {
    response: string;
    sessionId: string;
    limitReached?: boolean;
}
