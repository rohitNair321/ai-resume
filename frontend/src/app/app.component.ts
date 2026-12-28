import { CommonModule } from '@angular/common';
import { Component, Injector, OnDestroy, OnInit, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { SpinnerComponent } from './shared/components/ui/spinner-overlay/spinner.component';
import { CommonApp } from './core/services/common';
import { HealthKeepAliveService } from './core/services/health-keep-alive.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, SpinnerComponent],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
})
export class AppComponent extends CommonApp implements OnInit, OnDestroy {
  private readonly keepAlive = inject(HealthKeepAliveService);

  constructor(public override injector: Injector) {
    super(injector);
  }

  ngOnInit(): void {
    // Keep Render backend warm silently while the user is actively studying in a visible tab
    this.keepAlive.start();

    // Session restoration & Google OAuth code exchange already ran inside provideAppInitializer
    // (avoiding a duplicate GET /auth/init call on every page load).
    const params = new URLSearchParams(window.location.search);
    if (params.has('auth')) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, '', cleanUrl);
    }

    if (this.authService.role() === 'USER') {
      const returnUrl = this.authService.consumePendingReturnUrl();
      if (returnUrl) {
        this.router.navigateByUrl(returnUrl, { replaceUrl: true });
      }
    }
  }

  ngOnDestroy(): void {
    this.keepAlive.stop();
  }
}
