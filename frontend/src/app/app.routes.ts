import { Routes } from '@angular/router';
import { MainLayoutComponent } from './layouts/main-layout/main-layout.component';
import { AuthLayoutComponent } from './layouts/auth-layout/auth-layout.component';
import { tokenGuard } from './core/app-gards/token.guard';
import { superAdminGuard } from './core/app-gards/super-admin.guard';
import { PageNotFoundComponent } from './layouts/page-not-found/page-not-found.component';
import { canDeactivateGuard } from './core/app-gards/can-deactivate.guard';

export const routes: Routes = [
  // Main application routes - accessible to everyone (guest + authenticated)
  {
    path: '',
    component: MainLayoutComponent,
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./features/home/home.component').then(m => m.HomeComponent),
      },
      {
        path: 'home',
        loadComponent: () =>
          import('./features/home/home.component').then(m => m.HomeComponent),
      },
      {
        path: 'profile',
        loadComponent: () =>
          import('./features/profile/profile.component').then(m => m.ProfileComponent),
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/settings.component').then(m => m.SettingsComponent),
      },
      {
        path: 'pricing',
        loadComponent: () => import('./features/pricing/pricing.component'),
      },
      {
        path: 'history',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'insights',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'compare',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'review',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'prep-pack',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'interview',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'jobs',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'resume/builder',
        data: { fullPage: true }, // hides the "Career Dashboard" header in main-layout
        loadComponent: () =>
          import('./features/resume-builder/resume-builder.component').then(m => m.ResumeBuilderComponent),
      },
      {
        path: 'resume/builder/:id',
        data: { fullPage: true }, // hides the "Career Dashboard" header in main-layout
        loadComponent: () =>
          import('./features/resume-builder/resume-builder.component').then(m => m.ResumeBuilderComponent),
      },
      {
        path: 'how-it-works',
        pathMatch: 'full',
        redirectTo: 'home',
      },
    ],
  },
  
  // Auth routes - for login/register (separate layout)
  {
    path: 'auth',
    component: AuthLayoutComponent,
    children: [
      {
        path: 'login',
        loadComponent: () =>
          import('./auth/login/login.component').then(m => m.LoginComponent),
      },
      {
        path: 'register',
        loadComponent: () =>
          import('./auth/register/register.component').then(m => m.RegisterComponent),
      },
      {
        path: 'forgot-password',
        loadComponent: () =>
          import('./auth/forgot-password/forgot-password.component')
            .then(m => m.ForgotPasswordComponent),
      },
      {
        path: 'reset-password',
        loadComponent: () =>
          import('./auth/reset-password/reset-password.component')
            .then(m => m.ResetPasswordComponent),
      },
    ],
  },
  
  // Admin-only route - requires SUPER_ADMIN role
  {
    path: 'admin',
    canActivate: [superAdminGuard],
    loadComponent: () =>
      import('./features/admin/admin.component').then(m => m.AdminComponent),
  },
  { path: '**', component: PageNotFoundComponent },
];
