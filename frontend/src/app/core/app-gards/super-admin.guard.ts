import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from 'src/app/auth/services/auth.service';

/**
 * Route guard — only users with role === 'SUPER_ADMIN' can pass.
 * Redirects everyone else to the home page.
 */
export const superAdminGuard: CanActivateFn = async () => {
  const auth   = inject(AuthService);
  const router = inject(Router);

  // Restore session if the app was cold-loaded directly on an /admin route
  if (!auth.role()) {
    await firstValueFrom(auth.initiateApp());
  }

  if (auth.user()?.role !== 'SUPER_ADMIN') {
    router.navigate(['/']);
    return false;
  }

  return true;
};
