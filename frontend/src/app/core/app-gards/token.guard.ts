import { inject } from "@angular/core";
import { CanActivateFn, Router } from "@angular/router";
import { AppService } from "../services/app.service";
import { AuthService } from "src/app/auth/services/auth.service";
import { map, catchError, of } from "rxjs";
import { CommonApp } from "../services/common";

export const tokenGuard: CanActivateFn = (route, state) => {
  const router = inject(Router);
  const authService = inject(AuthService);

  return authService.initiateApp().pipe(
    map((res: any) => {
      const isAuthenticated = res?.authenticated === true;
      const isProtectedRoute = !!route.data?.['roles']?.length;

      if (isProtectedRoute && !isAuthenticated) {
        router.navigate(['/auth/login']);
        return false;
      }
      return true;
    }),
    catchError(() => {
      const isProtectedRoute = !!route.data?.['roles']?.length;
      if (isProtectedRoute) {
        router.navigate(['/auth/login']);
        return of(false);
      }
      return of(true);
    })
  );
};