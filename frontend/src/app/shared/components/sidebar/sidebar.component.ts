import {
  CommonModule,
  isPlatformBrowser
} from '@angular/common';
import {
  Component,
  OnInit,
  OnDestroy,
  Injector,
  Inject,
  HostListener,
  computed,
  effect,
  EventEmitter,
  Output,
  PLATFORM_ID,
  signal,
  inject
} from '@angular/core';
import { trigger, transition, style, animate } from '@angular/animations';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { BadgeModule } from 'primeng/badge';
import { CommonApp } from 'src/app/core/services/common';
import { NavigationEnd, RouterModule } from '@angular/router';
import { MenuItem } from 'src/app/core/config/menuItem.config';
import { OverlayBadgeModule } from 'primeng/overlaybadge';
import { ChatService, ChatSession } from 'src/app/core/services/chat.service';
import { AuthService } from 'src/app/auth/services/auth.service';
import { SidebarService, SubNavKey, SubNavItem } from 'src/app/core/services/sidebar.service';
import { FeatureFlagsService } from 'src/app/core/services/feature-flags.service';
import { ConfirmModalComponent } from '../confirm-modal/confirm-modal.component';
import { NotificationBellComponent } from '../notification-bell/notification-bell.component';

const MOBILE_BREAKPOINT = 900;

@Component({
  selector: 'app-sidebar',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    CardModule,
    ButtonModule,
    BadgeModule,
    RouterModule,
    OverlayBadgeModule,
    ConfirmModalComponent,
    NotificationBellComponent,
  ],
  templateUrl: './sidebar.component.html',
  styleUrls: ['./sidebar.component.scss'],
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate('200ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0, transform: 'translateY(4px)' })),
      ]),
    ]),
    trigger('expandDown', [
      transition(':enter', [
        style({ height: 0, opacity: 0, overflow: 'hidden' }),
        animate('180ms ease-out', style({ height: '*', opacity: 1 })),
      ]),
      transition(':leave', [
        style({ overflow: 'hidden' }),
        animate('140ms ease-in', style({ height: 0, opacity: 0 })),
      ]),
    ]),
  ],
})
export class SidebarComponent extends CommonApp implements OnInit, OnDestroy {

  @Output() collapseChange = new EventEmitter<boolean>();

  readonly chatService = inject(ChatService);
  readonly sidebarService = inject(SidebarService);
  readonly featureFlags = inject(FeatureFlagsService);
  readonly primaryMenuItems = computed(() =>
    this.menuItems().filter(item => !item.isHide)
  );

  // State signals
  isMobile = signal<boolean>(false);
  isRenamingSession = signal<string | null>(null);
  renamingTitle = '';
  showProfileDropdown = signal(false);
  /** Non-null while the delete-confirmation modal is open */
  confirmDeleteSession = signal<{ id: string; title: string } | null>(null);
  navPlacement = computed(() => this.appService.navPlacement());
  activeUrl = signal(this.router.url ?? '/');

  // Profile card computed
  readonly currentUser = computed(() => this.authService.user());
  readonly displayName = computed(() => {
    const u = this.currentUser();
    return u?.displayName ?? u?.name ?? u?.email ?? 'Account';
  });
  readonly userEmail = computed(() => this.currentUser()?.email ?? '');
  readonly initials = computed(() => this.displayName().charAt(0).toUpperCase());
  readonly avatarSrc = computed(() => {
    const url = this.currentUser()?.avatarUrl;
    if (!url) return null;
    // Upgrade Google photo size from s96 → s400 for crisp retina display
    if (url.startsWith('http')) return url.replace(/=s\d+-c$/, '=s400-c');
    // Relative path from local upload
    const base = (window as any).__apiBase ?? 'http://localhost:3000';
    return `${base}${url.startsWith('/') ? url : '/' + url}`;
  });

  /** Tracks whether the avatar <img> failed to load — falls back to initials */
  readonly avatarImgError = signal(false);

  // Computed signals
  profileData = computed(() => this.appService.profile());
  notifications = computed(() => this.appService.notifications());
  chatSessions = computed(() => this.chatService.chatSessions());
  isAuthenticated = computed(() => this.authService.role() === 'USER');

  private readonly _onResize = this._handleResize.bind(this);
  private isBrowser: boolean;

  constructor(
    public override injector: Injector,
    @Inject(PLATFORM_ID) private platformId: Object
  ) {
    super(injector);
    this.isBrowser = isPlatformBrowser(this.platformId);

    effect(() => {
      const authenticated = this.isAuthenticated();
      if (authenticated) {
        this.chatService.loadSessions().subscribe({
          error: () => this.chatService.chatSessions.set([])
        });
      } else {
        this.chatService.clearSessions();
      }
    }, { allowSignalWrites: true });

    // Reset image-error flag whenever the user (and therefore avatarUrl) changes
    effect(() => {
      this.currentUser(); // read to subscribe
      this.avatarImgError.set(false);
    }, { allowSignalWrites: true });
  }

  ngOnInit() {
    if (this.isBrowser) {
      this._handleResize();
      window.addEventListener('resize', this._onResize);
    }
    this.router.events.subscribe(e => {
      if (e instanceof NavigationEnd) this.activeUrl.set(e.urlAfterRedirects);
    });
  }

  ngOnDestroy() {
    if (this.isBrowser) {
      window.removeEventListener('resize', this._onResize);
    }
  }

  toggleSidebarCollapse() {
    const next = !this.appConfig.appConfiguration.collapsed;
    this.appConfig.appConfiguration.collapsed = next;
    this.collapseChange.emit(next);
  }

  onMenuItemClick(item: MenuItem, event?: Event) {
    if (event) event.preventDefault();

    if (item.action) {
      item.action(this.profileData()?.resume_url);
      if (this.appConfig.appConfiguration.isMobile) {
        this.appConfig.appConfiguration.collapsed = true;
      }
      return;
    }
    if (item.subMenu?.length) {
      item.expanded = !item.expanded;
      return;
    }
    if (item.href) {
      this.scrollToSection(event, item.href);
      return;
    }
    if (item.routerLink && this.appConfig.appConfiguration.isMobile) {
      this.appConfig.appConfiguration.collapsed = true;
    }
  }

  toggleTheme() {
    this.themeService.toggleDarkMode();
  }

  navigateToLogin() {
    this.router.navigate(['/auth/login']);
  }

  logout() {
    this.authService.logout();
  }

  // ── Chat Session Management ──────────────────────────────────────────────────

  createNewSession() {
    this.chatService.createSession().subscribe({
      next: (res) => {
        const newSession = res?.data;
        if (newSession) {
          this.chatService.chatSessions.update(sessions => [newSession, ...sessions]);
          this.chatService.selectSession(newSession.id);
        }
      },
      error: () => { }
    });
  }

  /** Click a session row — select it and open its dedicated Analysis Report route */
  selectSession(sessionId: string) {
    this.sidebarService.resetNav();
    this.chatService.selectSession(sessionId);
    this.router.navigate(['/analysis', sessionId]);
    if (this.appConfig.appConfiguration.isMobile) {
      this.appConfig.appConfiguration.collapsed = true;
    }
  }

  /** Click a sub-nav item inside an expanded session */
  setSubNav(key: SubNavKey, event: Event) {
    event.stopPropagation();
    this.sidebarService.setSubNav(key);
    // Make sure we're on the home route where the panels live
    if (!this.router.url.startsWith('/home') && this.router.url !== '/') {
      this.router.navigate(['/']);
    }
  }

  /** Which sub-nav items are available for a given session */
  getSubNavItems(session: ChatSession): SubNavItem[] {
    const hasAnalysis = session.matchScore != null || !!session.resumeId;
    const items: SubNavItem[] = [
      { key: 'chat', label: 'Chat', icon: 'chat_bubble_outline', available: true },
    ];
    if (hasAnalysis) {
      items.push({ key: 'questions', label: 'Questions', icon: 'quiz', available: true });
      items.push({ key: 'ats', label: 'ATS Score', icon: 'fact_check', available: true });
      items.push({ key: 'cover-letter', label: 'Cover Letter', icon: 'mail_outline', available: true });
      items.push({ key: 'tailor', label: 'Tailor Resume', icon: 'auto_fix_high', available: true });
    }
    // Phase 8: Gap analysis — available after pipeline runs (gapAnalysisId stored in session)
    if ((session as any).gapAnalysisId) {
      items.push({ key: 'gap', label: 'Skill Gaps', icon: 'analytics', available: true });
      items.push({ key: 'practice', label: 'Gap Practice', icon: 'school', available: true });
    }
    if (session.roadmapId) {
      items.push({ key: 'roadmap', label: 'Prep Roadmap', icon: 'route', available: true });
    }
    return items;
  }

  startRenaming(sessionId: string, currentTitle: string, event: Event) {
    event.stopPropagation();
    this.isRenamingSession.set(sessionId);
    this.renamingTitle = currentTitle;
  }

  saveRename(sessionId: string) {
    const newTitle = this.renamingTitle.trim();
    if (!newTitle) { this.isRenamingSession.set(null); return; }
    this.chatService.updateSession(sessionId, newTitle).subscribe({
      next: () => {
        this.chatService.chatSessions.update(sessions =>
          sessions.map(s => s.id === sessionId ? { ...s, title: newTitle } : s)
        );
        this.isRenamingSession.set(null);
      },
      error: () => this.isRenamingSession.set(null),
    });
  }

  cancelRename() {
    this.isRenamingSession.set(null);
    this.renamingTitle = '';
  }

  deleteSession(sessionId: string, event: Event) {
    event.stopPropagation();
    const session = this.chatSessions().find(s => s.id === sessionId);
    this.confirmDeleteSession.set({ id: sessionId, title: session?.title ?? 'this chat' });
  }

  confirmSessionDelete(): void {
    const target = this.confirmDeleteSession();
    if (!target) return;
    this.confirmDeleteSession.set(null);
    this.chatService.deleteSession(target.id).subscribe({
      next: () => {
        this.chatService.chatSessions.update(sessions =>
          sessions.filter(s => s.id !== target.id)
        );
        if (this.chatService.selectedSessionId() === target.id) {
          this.chatService.deselectSession();
          if (this.router.url.startsWith('/analysis/')) {
            this.router.navigate(['/home']);
          }
        }
      },
      error: () => { },
    });
  }

  cancelSessionDelete(): void {
    this.confirmDeleteSession.set(null);
  }

  readonly confirmDeleteMessage = computed(() => {
    const t = this.confirmDeleteSession();
    return t ? `"${t.title}" and all its history will be permanently deleted.` : '';
  });

  // ── Profile card dropdown ────────────────────────────────────────────────────

  toggleProfileDropdown(event: Event): void {
    event.stopPropagation();
    this.showProfileDropdown.update(v => !v);
  }

  closeProfileDropdown(): void {
    this.showProfileDropdown.set(false);
  }

  goToProfile(): void {
    this.closeProfileDropdown();
    this.router.navigate(['/profile']);
  }

  goToSettings(): void {
    this.closeProfileDropdown();
    this.router.navigate(['/settings']);
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.showProfileDropdown()) {
      this.closeProfileDropdown();
    }
  }

  isMenuItemActive(item: MenuItem): boolean {
    const url = this.activeUrl();
    switch (item.key) {
      case 'new-chat': return url === '/' || url === '' || url.startsWith('/home') || url.startsWith('/analysis');
      case 'prep-plan': return url.startsWith('/prep-plan') || url.startsWith('/prep-pack');
      case 'mock-interview': return url.startsWith('/interview');
      case 'review': return url.startsWith('/review');
      case 'prep-pack': return url.startsWith('/prep-pack');
      case 'compare': return url.startsWith('/compare');
      case 'insights': return url.startsWith('/insights');
      case 'pricing': return url.startsWith('/pricing');
      case 'history': return url.startsWith('/history');
      case 'job-tracker': return url.startsWith('/jobs');
      case 'resume-builder': return url.startsWith('/resume/builder');
      case 'prep-roadmap': return false;
      default:
        return item.routerLink ? url.startsWith(item.routerLink) : false;
    }
  }

  /** CSS class for the match-score dot on a session row */
  matchScoreClass(score?: number | null): string {
    if (score == null) return 'dot--neutral';
    if (score >= 70) return 'dot--high';
    if (score >= 50) return 'dot--mid';
    return 'dot--low';
  }

  private _handleResize(): void {
    if (!this.isBrowser) return;
    const nowMobile = window.innerWidth <= MOBILE_BREAKPOINT;
    if (this.appConfig.appConfiguration.isMobile === nowMobile) return;
    this.appConfig.appConfiguration.isMobile = nowMobile;
    this.isMobile.set(nowMobile);
  }
}
