import { CommonModule } from '@angular/common';
import { Component, Injector } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { AlertComponent } from './shared/components/ui/alert-dialog/alert.component';
import { SpinnerComponent } from './shared/components/ui/spinner-overlay/spinner.component';
import { CommonApp } from './core/services/common';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, SpinnerComponent, AlertComponent],
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
})
export class AppComponent extends CommonApp {

  constructor(public override injector: Injector) {
    super(injector);
  }

  ngOnInit() {
    // After Google OAuth callback the backend redirects to /?auth=success.
    // initiateApp() will restore the session cookie set by the callback.
    // Then clean the param from the URL so it doesn't persist on reload.
    const params = new URLSearchParams(window.location.search);
    const isOAuthReturn = params.get('auth') === 'success';

    this.authService.initiateApp().subscribe((res) => {
      if (isOAuthReturn) {
        // Remove ?auth=success from the URL without triggering a reload
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, '', cleanUrl);

        if (res?.authenticated) {
          const returnUrl = this.authService.consumePendingReturnUrl();
          if (returnUrl) {
            this.router.navigateByUrl(returnUrl, { replaceUrl: true });
          }
        }
      }
    });
  }
}
