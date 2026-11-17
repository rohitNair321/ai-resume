import {
  Component, Input, OnInit, OnDestroy, Output, EventEmitter,
  Injector, computed, PLATFORM_ID, Inject,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { ProfileMenuComponent } from '../profile-menu/profile-menu.component';
import { NotificationBellComponent } from '../notification-bell/notification-bell.component';
import { CommonApp } from 'src/app/core/services/common';
import { RouterModule } from '@angular/router';
import { MenuItem } from 'src/app/core/config/menuItem.config';

const MOBILE_BREAKPOINT = 900;

@Component({
  selector: 'app-navigation',
  standalone: true,
  imports: [CommonModule, ProfileMenuComponent, RouterModule, NotificationBellComponent],
  templateUrl: './navigation.component.html',
  styleUrls: ['./navigation.component.scss'],
})
export class NavigationComponent extends CommonApp implements OnInit, OnDestroy {
  @Input() config: any;
  @Output() isSidebarCollapsedChange = new EventEmitter<boolean>();

  isMobile = false;
  isAuthenticated = computed(() => this.authService.role() === 'USER');
  navPlacement    = computed(() => this.appService.navPlacement());

  private readonly _onResize = this._handleResize.bind(this);
  private isBrowser: boolean;

  constructor(
    public override injector: Injector,
    @Inject(PLATFORM_ID) private platformId: Object,
  ) {
    super(injector);
    this.isBrowser = isPlatformBrowser(this.platformId);
  }

  ngOnInit() {
    if (this.isBrowser) {
      this._handleResize();
      window.addEventListener('resize', this._onResize);
    }
  }

  ngOnDestroy() {
    if (this.isBrowser) window.removeEventListener('resize', this._onResize);
  }

  toggleMenu(): void {
    if (this.config?.appConfiguration?.type === 'sidebar') {
      const next = !this.config.appConfiguration.collapsed;
      this.config.appConfiguration.collapsed = next;
      this.isSidebarCollapsedChange.emit(next);
    }
  }

  onMenuItemClick(item: MenuItem) {
    if (item.action) item.action();
  }

  private _handleResize(): void {
    if (!this.isBrowser) return;
    const nowMobile = window.innerWidth <= MOBILE_BREAKPOINT;
    if (this.isMobile === nowMobile) return;
    this.isMobile = nowMobile;
    this.config.appConfiguration.isMobile = nowMobile;
  }
}
