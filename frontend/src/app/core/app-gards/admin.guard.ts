import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from 'src/app/auth/services/auth.service';

/**
 * Route guard — only ADMIN and SUPER_ADMIN users can pass.
 * Redirects everyone else to the home page.
 */
export const adminGuard: CanActivateFn = async () => {
  const auth   = inject(AuthService);
  const router = inject(Router);

  // Restore session if the app was cold-loaded directly on an /admin route
  if (!auth.role()) {
    await firstValueFrom(auth.initiateApp());
  }

  if (!['ADMIN', 'SUPER_ADMIN'].includes(auth.user()?.role ?? '')) {
    router.navigate(['/']);
    return false;
  }

  return true;
};
