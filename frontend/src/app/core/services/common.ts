import { Injectable, Injector, computed, signal } from "@angular/core";
import { AuthService } from "src/app/auth/services/auth.service";
import { LoadingService } from "./loading.service";
import { defaultConfig, LayoutConfig } from "../config/layout.config";
import { AppService } from "./app.service";
import { ThemeService } from "../theme/theme.service";
import { AlertService } from "./alert.service";
import { ActivatedRoute, Router } from "@angular/router";
import { LocalStorageService } from "src/app/shared/services/local-storage.service";
import { MenuItem } from "../config/menuItem.config";
import { ChatApiService } from "./chat-api.service";
import { SseService } from "./sse.service";
import { TypingService } from "src/app/shared/services/typing.service";

@Injectable({ providedIn: 'root' })
export class CommonApp {

  // ── Services (from injector) ──────────────────────────────────
  public loading;
  public authService;
  public appService;
  public themeService;
  public alertService;
  public router;
  public route;
  public localStorageService;
  public aiChatService;
  public sseService;
  public typingService;

  // ── Configuration ─────────────────────────────────────────────
  public appConfig: LayoutConfig = defaultConfig;

  // ── Menu Items (Signals for reactivity) ──────────────────────
  private menuItemsSignal = signal<MenuItem[]>([]);
  public menuItems = computed(() => this.menuItemsSignal());

  // ── Recent Chats (for future use) ────────────────────────────
  private recentChatsSignal = signal<MenuItem[]>([]);
  public recentChats = computed(() => this.recentChatsSignal());

  constructor(public injector: Injector) {
    this.loading = this.injector.get(LoadingService);
    this.authService = this.injector.get(AuthService);
    this.appService = this.injector.get(AppService);
    this.alertService = this.injector.get(AlertService);
    this.themeService = this.injector.get(ThemeService);
    this.router = this.injector.get(Router);
    this.route = this.injector.get(ActivatedRoute);
    this.localStorageService = this.injector.get(LocalStorageService);
    this.aiChatService = this.injector.get(ChatApiService);
    this.sseService = this.injector.get(SseService);
    this.typingService = this.injector.get(TypingService);

    this._initializeMenuItems();
  }

  private _initializeMenuItems(): void {
    const prepaiMenu: MenuItem[] = [
      {
        label: 'Core Analysis',
        icon: 'description',
        key: 'new-chat',
        featureKey: 'core-analysis',
        action: () => {
          // Emit reset so HomeComponent clears its state regardless of current URL
          this.aiChatService.chatService.resetRequested$.next();
          this.router.navigate(['/home']);
        },
        tooltip: 'Upload your resume & target job description',
      },
      {
        label: 'Prep Plan',
        icon: 'calendar_month',
        key: 'prep-plan',
        featureKey: 'prep-plan',
        routerLink: '/prep-plan',
        tooltip: '4-week resume & experience-based daily study plan',
      },
      {
        label: 'Mock & Coding',
        icon: 'psychology',
        key: 'mock-interview',
        featureKey: 'mock-coding',
        routerLink: '/interview',
        tooltip: 'Timed mock interviews and Monaco coding arena',
      },
      {
        label: 'Resume Builder',
        icon: 'edit_document',
        key: 'resume-builder',
        featureKey: 'resume-builder',
        routerLink: '/resume/builder',
        tooltip: 'Build, edit, and export your resume (PDF / DOCX)',
      },
      {
        label: 'Insights',
        icon: 'insights',
        key: 'insights',
        featureKey: 'insights',
        routerLink: '/insights',
        tooltip: 'Track readiness trends & revisit weak questions',
      },
    ];
    this.menuItemsSignal.set(prepaiMenu);
  }

  // ── Menu management methods ───────────────────────────────────

  public getMenuItems(): MenuItem[] {
    return this.menuItemsSignal();
  }

  public updateMenuItems(items: MenuItem[]): void {
    this.menuItemsSignal.set(items);
  }

  public addMenuItem(item: MenuItem): void {
    this.menuItemsSignal.set([...this.menuItemsSignal(), item]);
  }

  public removeMenuItem(key: string): void {
    this.menuItemsSignal.set(
      this.menuItemsSignal().filter(item => item.key !== key)
    );
  }

  public setRecentChats(chats: MenuItem[]): void {
    this.recentChatsSignal.set(chats);
  }

  public addMenuItemWithRole(item: MenuItem, role?: string): void {
    if (role && this.appService.role() !== role) return;
    this.addMenuItem(item);
  }

  // ── Existing methods (unchanged) ──────────────────────────────

  public themeToggle() {
    this.themeService.toggleDarkMode();
  }

  scrollToSection(event: Event | undefined, target: string): void {
    if (event) event.preventDefault();
    const element = document.querySelector(target);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  public normalizeThemesResponse(raw: any): any[] {
    let data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data) return [];
    if (!Array.isArray(data) && typeof data === 'object') {
      return Object.entries(data).map(([key, value]: [string, any]) => {
        const isNested = value && typeof value === 'object' && !value.tokens;
        const themeData = isNested ? Object.values(value)[0] : value;
        const actualId = isNested ? Object.keys(value)[0] : key;
        return { id: actualId, ...themeData };
      }).filter(t => t.name);
    }
    return Array.isArray(data) ? data : [];
  }

  applyThemeFromProfile(profile: any) {
    if (!profile) return;
    const themeList = this.normalizeThemesResponse(profile.themes);
    const currentTheme = themeList.find(theme => theme.name === profile.currenttheme);
    this.themeService.registerThemes(themeList);
    if (currentTheme) this.themeService.setTheme(currentTheme.id);
  }

  downloadResume(resumeUrl: any) {
    fetch(resumeUrl)
      .then(res => res.blob())
      .then(blob => {
        const a = document.createElement('a');
        const objectUrl = URL.createObjectURL(blob);
        a.href = objectUrl;
        a.download = 'resume.pdf';
        a.click();
        URL.revokeObjectURL(objectUrl);
      })
      .catch(error => {
        console.error('Error downloading resume:', error);
        // this.alertService.showError('Failed to download resume');
      });
  }

  /** Safely decodes HTML entities up to 3 passes, stopping immediately once stable (prevents infinite loops on literal '&'). */
  decodeHtml(html: string): string {
    if (!html || !html.includes('&')) return html;
    const decoder = document.createElement('textarea');
    let decoded = html;
    for (let pass = 0; pass < 3; pass++) {
      decoder.innerHTML = decoded;
      const next = decoder.value;
      if (next === decoded) break;
      decoded = next;
    }
    return decoded;
  }

  openLink(event?: MouseEvent, link?: string) {
    if (!link) {
      event?.preventDefault();
      event?.stopPropagation();
    }
    const url = this.decodeHtml(link || '');
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  navigateToRoute(routerLink?: string) {
    if (routerLink) this.router.navigate([routerLink]);
  }
}
