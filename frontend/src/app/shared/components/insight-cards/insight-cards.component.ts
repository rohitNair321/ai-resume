import { Component, Input, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { JobMatchData, SkillGap } from 'src/app/core/services/chat-api.service';

@Component({
  selector: 'app-insight-cards',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './insight-cards.component.html',
  styleUrls: ['./insight-cards.component.scss'],
})
export class InsightCardsComponent {
  @Input() set jobMatch(val: JobMatchData | null) {
    this._jobMatch.set(val);
  }
  get jobMatch() { return this._jobMatch(); }

  /** Real readiness score from Phase 8 gap analysis (0-100). When provided
   *  this overrides the rough estimate derived from matchScore. */
  @Input() set gapReadiness(val: number | null | undefined) {
    this._gapReadiness.set(val ?? null);
  }

  readonly _jobMatch      = signal<JobMatchData | null>(null);
  readonly _gapReadiness  = signal<number | null>(null);

  readonly matchScore   = computed(() => this._jobMatch()?.matchScore ?? 0);
  readonly missingCount = computed(() => this._jobMatch()?.missingSkills?.length ?? 0);

  /** Phase 13.3 — per-gap JD evidence, keyed by skill for chip tooltips. */
  readonly gapBySkill = computed(() => {
    const map = new Map<string, SkillGap>();
    for (const g of this._jobMatch()?.gaps ?? []) map.set(g.skill, g);
    return map;
  });

  /** Tooltip text: the exact JD phrase that requires this skill + its priority. */
  evidenceFor(skill: string): string {
    const g = this.gapBySkill().get(skill);
    if (!g?.evidence) return skill;
    return `JD: “${g.evidence}”${g.priority ? ` · ${g.priority} priority` : ''}`;
  }

  /** Accent class for critical/high gaps (falls back to plain chip). */
  chipClass(skill: string): string {
    const p = this.gapBySkill().get(skill)?.priority;
    return p === 'critical' ? 'insight-chip--critical' : p === 'high' ? 'insight-chip--high' : '';
  }

  /** Use the real gap-analysis score when available; fall back to a rough
   *  estimate derived from matchScore so the card always shows something. */
  readonly readinessScore = computed(() => {
    const real = this._gapReadiness();
    if (real !== null) return Math.round(real);
    // Estimate from match score until gap analysis arrives
    const score = this.matchScore();
    if (score >= 80) return 92;
    if (score >= 60) return 74;
    if (score >= 40) return 55;
    return 38;
  });

  /** True once real gap-analysis data has arrived — drives footer label. */
  readonly hasRealReadiness = computed(() => this._gapReadiness() !== null);

  readonly matchLabel = computed(() => {
    const s = this.matchScore();
    if (s >= 80) return 'Excellent';
    if (s >= 60) return 'Good';
    if (s >= 40) return 'Fair';
    return 'Low';
  });

  readonly matchClass = computed(() => {
    const s = this.matchScore();
    if (s >= 80) return 'card--high';
    if (s >= 60) return 'card--mid';
    return 'card--low';
  });

  readonly circumference = 2 * Math.PI * 26; // r=26

  readonly matchDash = computed(() =>
    (this.matchScore() / 100) * this.circumference
  );

  readonly readinessDash = computed(() =>
    (this.readinessScore() / 100) * this.circumference
  );
}