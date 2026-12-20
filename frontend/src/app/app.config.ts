import { ApplicationConfig, importProvidersFrom, inject, provideAppInitializer } from '@angular/core';
import { provideRouter, withHashLocation, withInMemoryScrolling } from '@angular/router';
import { routes } from './app.routes';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { provideAnimations } from '@angular/platform-browser/animations';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { CardModule } from 'primeng/card';
import { DialogModule } from '@angular/cdk/dialog';
import { authInterceptor } from './core/interceptors/app.interceptor';
import { providePrimeNG } from 'primeng/config';
import Aura from '@primeng/themes/aura';
import { provideMarkdown } from 'ngx-markdown';
import { AuthService } from './auth/services/auth.service';
import { provideHighcharts } from 'highcharts-angular';
import { catchError, firstValueFrom, of } from 'rxjs';

export const appConfig: ApplicationConfig = {
  providers: [
    provideMarkdown(),
    provideHighcharts(),
    providePrimeNG({ 
            theme: {
                preset: Aura
            }
        }),
    provideRouter(
      routes, 
      withHashLocation(),
      withInMemoryScrolling({
        scrollPositionRestoration: 'top',
      })
    ),
    provideHttpClient(
      withFetch(),
      withInterceptors([authInterceptor]) // <- add if you have one
    ),
    provideAnimations(),
    importProvidersFrom(
      CommonModule,
      ReactiveFormsModule,
      FormsModule,
      CardModule,
      DialogModule
    ),
    // Restore user session (or redeem one-time Google OAuth code) before Angular activates routes.
    // Works reliably on both desktop cookies AND mobile browsers that block cross-site cookies!
    provideAppInitializer(() => {
      const auth = inject(AuthService);
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const oauthCode = params.get('auth') === 'success' ? params.get('code') : null;
        if (oauthCode) {
          const cleanUrl = window.location.pathname + window.location.hash;
          window.history.replaceState({}, '', cleanUrl);
          return firstValueFrom(auth.exchangeOAuthCode(oauthCode).pipe(catchError(() => of(null))));
        }
      }
      return firstValueFrom(auth.initiateApp().pipe(catchError(() => of(null))));
    }),
  ],
};