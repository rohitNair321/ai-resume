import { Injectable, signal } from '@angular/core';

/**
 * Which sub-panel is currently active within the analysis session view.
 * Driven by the sidebar sub-nav; consumed by HomeComponent to decide
 * which content panel to render.
 */
export type SubNavKey =
  | 'chat'
  | 'questions'
  | 'ats'
  | 'cover-letter'
  | 'tailor'
  | 'roadmap'
  | 'gap'        // Phase 8: Skill gap analysis panel
  | 'practice'   // Phase 8: Gap practice session panel
  | 'mock';      // Milestone A.3: Mock & Coding launchpad tab

export interface SubNavItem {
  key:       SubNavKey;
  label:     string;
  icon:      string;
  badge?:    number;
  available: boolean;
}

@Injectable({ providedIn: 'root' })
export class SidebarService {
  /** Active sub-panel within the current analysis session */
  readonly activeSubNav = signal<SubNavKey>('questions');

  setSubNav(key: SubNavKey): void {
    this.activeSubNav.set(key);
  }

  /** Reset to default workbench view (call on new analysis or session switch) */
  resetNav(): void {
    this.activeSubNav.set('questions');
  }
}
