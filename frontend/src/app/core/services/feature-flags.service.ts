import { Injectable, computed, inject } from '@angular/core';
import { AuthService } from 'src/app/auth/services/auth.service';

export type FeatureKey =
  | 'core-analysis'
  | 'mock-coding'
  | 'resume-builder'
  | 'insights'
  | 'prep-plan'
  | 'pricing';

export interface FeatureFlagConfig {
  released: boolean;
  disabledBadge: string;
  previewBadge: string;
  description: string;
}

/**
 * Sprint-rollout feature flags:
 * - Guests (unauthenticated) only see released core menus — unreleased items stay hidden
 *   so first-time visitors see a clean, uncluttered navigation bar.
 * - Signed-in regular users see unreleased features visible-but-disabled ("Soon") and cannot navigate to them.
 * - ADMIN / SUPER_ADMIN users retain full access to every feature with a subtle "Preview" tag
 *   so internal testing works directly on staging/production builds.
 */
const FEATURE_FLAGS: Record<FeatureKey, FeatureFlagConfig> = {
  'core-analysis':  { released: true,  disabledBadge: 'Soon', previewBadge: 'Preview', description: 'Resume upload, role fit & focused assessment' },
  'mock-coding':    { released: true,  disabledBadge: 'Soon', previewBadge: 'Preview', description: 'Timed mock interview & Monaco coding arena' },
  'resume-builder': { released: false, disabledBadge: 'Soon', previewBadge: 'Preview', description: 'Visual resume editor & PDF/DOCX export (Sprint 3)' },
  'insights':       { released: false, disabledBadge: 'Soon', previewBadge: 'Preview', description: 'Interactive readiness trends & weak questions (Sprint 3)' },
  'prep-plan':      { released: true,  disabledBadge: 'Soon', previewBadge: 'Preview', description: '4-week resume-based daily study plan (Sprint 2)' },
  'pricing':        { released: false, disabledBadge: 'Soon', previewBadge: 'Preview', description: 'One-time Interview Sprint Pass checkout (Post-Beta)' },
};

@Injectable({ providedIn: 'root' })
export class FeatureFlagsService {
  private readonly auth = inject(AuthService);

  readonly isAuthenticated = computed(() => this.auth.role() === 'USER');

  readonly isAdmin = computed(() => {
    const role = (this.auth.user()?.role ?? '').toUpperCase();
    return role === 'ADMIN' || role === 'SUPER_ADMIN';
  });

  isReleased(key?: FeatureKey): boolean {
    if (!key) return true;
    return FEATURE_FLAGS[key]?.released ?? true;
  }

  canAccess(key?: FeatureKey): boolean {
    if (!key) return true;
    return this.isReleased(key) || this.isAdmin();
  }

  isHiddenForGuest(key?: FeatureKey): boolean {
    if (!key) return false;
    return !this.isReleased(key) && !this.isAuthenticated();
  }

  isDisabledForUser(key?: FeatureKey): boolean {
    if (!key) return false;
    return !this.canAccess(key);
  }

  isAdminPreview(key?: FeatureKey): boolean {
    if (!key) return false;
    return !this.isReleased(key) && this.isAdmin();
  }

  badgeLabel(key?: FeatureKey): string | null {
    if (!key) return null;
    const cfg = FEATURE_FLAGS[key];
    if (!cfg || cfg.released) return null;
    return this.isAdmin() ? cfg.previewBadge : cfg.disabledBadge;
  }
}
