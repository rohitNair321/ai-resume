import {
  Component,
  HostListener,
  Injector,
  OnInit,
  OnDestroy,
  inject,
  signal,
} from '@angular/core';
import { RouterOutlet, Router, NavigationEnd } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { filter } from 'rxjs/operators';
import { THEME_NAME_MAP } from 'src/app/core/config/theme.config';
import { CommonApp } from 'src/app/core/services/common';
import { NavigationComponent } from 'src/app/shared/components/navigation/navigation.component';
import { SidebarComponent } from 'src/app/shared/components/sidebar/sidebar.component';
import { FooterComponent } from 'src/app/shared/components/footer/footer.component';
import { WorkflowFabComponent } from 'src/app/shared/components/workflow-fab/workflow-fab.component';
import { UpgradeModalComponent } from 'src/app/shared/components/upgrade-modal/upgrade-modal.component';
import { ConfirmationService } from 'primeng/api';
import { ConfirmDialogModule } from 'primeng/confirmdialog';

const MOBILE_BREAKPOINT = 900;

@Component({
  selector: 'app-main-layout',
  standalone: true,
  imports: [
    RouterOutlet,
    FormsModule,
    NavigationComponent,
    SidebarComponent,
    // FooterComponent,
    WorkflowFabComponent,
    UpgradeModalComponent,
    ConfirmDialogModule,
  ],
  providers: [ConfirmationService],
  templateUrl: './main-layout.component.html',
  styleUrls: ['./main-layout.component.scss'],
})
export class MainLayoutComponent extends CommonApp implements OnInit, OnDestroy {
  private readonly _router = inject(Router);

  /** True when the current child route has data.fullPage = true (e.g. resume builder).
   *  Hides the "Career Dashboard" content-header so the child fills the full height. */
  readonly isFullPage = signal<boolean>(false);

  constructor(
    public override injector: Injector,
    private confirmationService: ConfirmationService
  ) {
    super(injector);
    this._initializeAppConfig();
  }

  ngOnInit(): void {
    const themeId = THEME_NAME_MAP[this.appConfig.theme?.name ?? 'theme-1'] ?? 'minimax';
    this.themeService.setTheme(themeId);

    // Track route changes to toggle fullPage header visibility
    this._router.events
      .pipe(filter(e => e instanceof NavigationEnd))
      .subscribe(() => {
        const url = this._router.url;
        this.isFullPage.set(url.startsWith('/resume/builder'));
      });

    // Set initial state on first load
    this.isFullPage.set(this._router.url.startsWith('/resume/builder'));
  }

  ngOnDestroy(): void { }

  onSidebarCollapse(collapsed: boolean): void {
    this.appConfig.appConfiguration.collapsed = collapsed;
  }

  @HostListener('window:resize')
  onResize(): void {
    const wasMobile = this.appConfig.appConfiguration.isMobile;
    const nowMobile = this._isMobile();
    if (wasMobile === nowMobile) return;
    this.appConfig.appConfiguration.isMobile = nowMobile;
    if (nowMobile) this.appConfig.appConfiguration.collapsed = true;
  }

  private _initializeAppConfig(): void {
    // Fix 1: provide all required theme fields — avoids "missing properties" error
    if (!this.appConfig.theme) {
      this.appConfig.theme = {
        name: 'theme-1',
        primary: '#2563eb',
        secondary: '#4f46e5',
        background: '#ffffff',
        text: '#1f2937',
        darkMode: false
      };
    }

    // Fix 2: provide isMobile upfront — avoids "required property missing" error
    if (!this.appConfig.appConfiguration) {
      this.appConfig.appConfiguration = { isMobile: this._isMobile() };
    }

    // Fix 3: set each property directly — avoids "no index signature" error
    const cfg = this.appConfig.appConfiguration;

    if (cfg.type === undefined) cfg.type = 'sidebar';
    if (cfg.sidebarPosition === undefined) cfg.sidebarPosition = 'left';
    if (cfg.collapsed === undefined) cfg.collapsed = true;
    if (cfg.isMobile === undefined) cfg.isMobile = this._isMobile();
    if (cfg.showUserProfileView === undefined) cfg.showUserProfileView = true;
    if (cfg.showNotifications === undefined) cfg.showNotifications = this.appService.role() === 'USER';
  }

  private _isMobile(): boolean {
    return typeof window !== 'undefined' && window.innerWidth <= MOBILE_BREAKPOINT;
  }

  private startSessionTimer(): void {
    if (this.appService.role() !== 'USER') {
      setTimeout(() => {
        this.confirmationService.confirm({
          header: 'Session Expiring',
          message: 'Your session is about to expire. Refresh to continue?',
          acceptLabel: 'Refresh',
          acceptIcon: 'none',
          rejectVisible: false,
          closeOnEscape: false,
          closable: false,
          accept: () => window.location.reload(),
        });
      }, 10 * 60 * 1000);
    }
  }
}
