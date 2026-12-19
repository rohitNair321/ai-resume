import { Routes } from '@angular/router';
import { MainLayoutComponent } from './layouts/main-layout/main-layout.component';
import { AuthLayoutComponent } from './layouts/auth-layout/auth-layout.component';
import { adminGuard } from './core/app-gards/admin.guard';
import { featureFlagGuard } from './core/app-gards/feature-flag.guard';
import { PageNotFoundComponent } from './layouts/page-not-found/page-not-found.component';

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
        path: 'analysis/:id',
        loadComponent: () =>
          import('./features/analysis-report/analysis-report.component').then(m => m.AnalysisReportComponent),
      },
      {
        path: 'profile',
        pathMatch: 'full',
        redirectTo: 'settings',
      },
      {
        path: 'settings',
        loadComponent: () =>
          import('./features/settings/settings.component').then(m => m.SettingsComponent),
      },
      {
        path: 'pricing',
        canActivate: [featureFlagGuard('pricing')],
        loadComponent: () => import('./features/pricing/pricing.component'),
      },
      {
        path: 'history',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'insights',
        canActivate: [featureFlagGuard('insights')],
        loadComponent: () =>
          import('./features/insights/insights.component').then(m => m.InsightsComponent),
      },
      {
        path: 'compare',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'review',
        pathMatch: 'full',
        redirectTo: 'insights',
      },
      {
        path: 'prep-plan',
        canActivate: [featureFlagGuard('prep-plan')],
        loadComponent: () =>
          import('./features/prep-plan/prep-plan.component').then(m => m.PrepPlanComponent),
      },
      {
        path: 'prep-pack',
        pathMatch: 'full',
        redirectTo: 'prep-plan',
      },
      {
        path: 'interview',
        loadComponent: () =>
          import('./features/mock-interview/mock-interview.component').then(m => m.MockInterviewComponent),
      },
      {
        path: 'jobs',
        pathMatch: 'full',
        redirectTo: 'home',
      },
      {
        path: 'resume/builder',
        canActivate: [featureFlagGuard('resume-builder')],
        data: { fullPage: true }, // hides the "Career Dashboard" header in main-layout
        loadComponent: () =>
          import('./features/resume-builder/resume-builder.component').then(m => m.ResumeBuilderComponent),
      },
      {
        path: 'resume/builder/:id',
        canActivate: [featureFlagGuard('resume-builder')],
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
    canActivate: [adminGuard],
    loadComponent: () =>
      import('./features/admin/admin.component').then(m => m.AdminComponent),
  },
  { path: '**', component: PageNotFoundComponent },
];
