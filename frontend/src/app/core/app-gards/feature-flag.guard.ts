import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { FeatureFlagsService, FeatureKey } from '../services/feature-flags.service';

/**
 * Blocks direct URL access to upcoming Sprint features for regular users while
 * allowing ADMIN / SUPER_ADMIN users to preview and test them live.
 */
export function featureFlagGuard(feature: FeatureKey): CanActivateFn {
  return () => {
    const flags = inject(FeatureFlagsService);
    const router = inject(Router);
    if (flags.canAccess(feature)) return true;
    return router.createUrlTree(['/home']);
  };
}
