import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, throwError } from 'rxjs';
import { AuthService } from 'src/app/auth/services/auth.service';
import { AlertService } from '../services/alert.service'; // Adjust path
import { LoadingService } from '../services/loading.service'; // Adjust path
import { BillingService } from '../services/billing.service';

// export const authInterceptor: HttpInterceptorFn = (req, next) => {
//   const auth = inject(AuthService);
//   const app = inject(AppService);
//   const router = inject(Router);
//   const alert = inject(AlertService);
//   const loading = inject(LoadingService);
//   const localStorageService = inject(LocalStorageService);
//   const token = auth.token() || localStorageService.getItem('auth_token');

//   // Example: Add another header, e.g., X-User-Role
//   const role = auth.role ? auth.role() : undefined; // Assumes AuthService has a role() method
//   const setHeaders: any = {};
//   if (token) {
//     setHeaders['Authorization'] = `Bearer ${token}`;
//   }
//   if (role) {
//     setHeaders['X-User-Role'] = role;
//   }
//   const cloned = Object.keys(setHeaders).length > 0
//     ? req.clone({ setHeaders, withCredentials: true })
//     : req;

//   return next(cloned).pipe(
//     catchError((err: HttpErrorResponse) => {
//       // 2. Handle Specific Status Codes
//       switch (err.status) {
//         case 401:
//           // Unauthorized: Clear session and redirect
//           alert.showAlert('Login Id or password is incorrect. Please try again.', 'success');
//           auth.logout(); // Assuming you have a logout method that clears signals/localStorage
//           router.navigate(['/login']);
//           break;

//         case 403:
//           // Forbidden
//           alert.showAlert('You do not have permission to perform this action.', 'warning');
//           break;

//         case 400:
//           // Bad Request (Validation errors)
//           const msg = err.error?.message || 'Invalid request. Please check your data.';
//           alert.showAlert(msg, 'error');
//           break;

//         case 500:
//           // Server Error
//           alert.showAlert('Server error! Our team has been notified.', 'error');
//           break;

//         default:
//           alert.showAlert('An unexpected error occurred.', 'error');
//           break;
//       }

//       return throwError(() => err);
//     }),
//     finalize(() => {
//       // 3. Always hide spinner when request finishes (success or error)
//       loading.hide();
//     })
//   );
// };

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const alert = inject(AlertService);
  const loading = inject(LoadingService);
  const billing = inject(BillingService);

  const token = auth.token();
  const setHeaders: any = {};

  if (token) {
    setHeaders['Authorization'] = `Bearer ${token}`;
  }

  // Always enable withCredentials so third-party cookies are transmitted!
  const cloned = req.clone({
    setHeaders,
    withCredentials: true
  });

  return next(cloned).pipe(
    catchError((err: HttpErrorResponse) => {
      const message =
        err.error?.message ||
        err.error?.error ||
        (typeof err.error === 'string' ? err.error : '') ||
        err.message ||
        'Something went wrong. Please try again.';

      switch (err.status) {
        case 401:
          // Only redirect if not already on an auth page — avoids redirect loops
          if (!router.url.includes('/auth/')) {
            auth.logoutState();
            // Don't redirect here — let auth-required components handle the gate
          }
          break;
        case 402:
          // Plan limit / feature gate — open the upgrade modal instead of a toast.
          if (err.error?.upgrade) {
            billing.openUpgrade(err.error?.metric ?? null);
          }
          alert.showAlert('This action is not available on your current plan. You can continue using Core Analysis and Tailored Resumes.', 'warning');
          break;
        case 403:
          alert.showAlert(message || 'Unauthorized access denied.', 'warning');
          break;
        case 0:
          alert.showAlert('Network error. Check your connection and try again.', 'error');
          break;
        case 500:
          alert.showAlert(message || 'Server error! Please try again later.', 'error');
          break;
        default:
          if (err.status >= 400) {
            alert.showAlert(message, 'error');
          }
          break;
      }
      return throwError(() => err);
    }),
    finalize(() => loading.hide())
  );
};
