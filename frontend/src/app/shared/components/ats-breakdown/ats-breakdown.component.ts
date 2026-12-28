import {
  Component, ChangeDetectionStrategy, Input, signal, computed, Injector, OnChanges,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
import { trigger, transition, style, animate } from '@angular/animations';

export type AtsParser = 'generic' | 'naukri' | 'workday' | 'greenhouse';

export interface AtsResult {
  score: number;
  parser: AtsParser;
  sections: Record<string, boolean>;
  missing_sections: string[];
  formatting_issues: string[];
  keyword_density: { total_words: number; action_verb_count: number; action_verb_ratio: number };
  suggestions: string[];
  naukri?: {
    has_mobile: boolean; has_email: boolean; has_linkedin: boolean;
    has_dob: boolean; has_photo_reference: boolean;
    has_salary_mentioned: boolean; has_references: boolean;
  };
}

@Component({
  selector: 'app-ats-breakdown',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './ats-breakdown.component.html',
  styleUrls: ['./ats-breakdown.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(12px)' }),
        animate('280ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class AtsBreakdownComponent extends CommonApp implements OnChanges {
  @Input() resumeId: string | null = null;

  private readonly http = inject(HttpClient);

  readonly isLoading  = signal(false);
  readonly result     = signal<AtsResult | null>(null);
  readonly error      = signal<string | null>(null);
  readonly parser     = signal<AtsParser>('generic');

  readonly scoreColor = computed(() => {
    const s = this.result()?.score ?? 0;
    if (s >= 80) return 'high';
    if (s >= 55) return 'mid';
    return 'low';
  });

  readonly circumference = 2 * Math.PI * 26;
  readonly dashArray = computed(() => {
    const s = this.result()?.score ?? 0;
    return (s / 100) * this.circumference;
  });

  readonly sectionList = computed(() => {
    const s = this.result()?.sections;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return [];
    return Object.entries(s).map(([name, found]) => ({ name, found }));
  });

  readonly parsers: { id: AtsParser; label: string }[] = [
    { id: 'generic',    label: 'Generic ATS'  },
    { id: 'naukri',     label: 'Naukri'       },
    { id: 'workday',    label: 'Workday'      },
    { id: 'greenhouse', label: 'Greenhouse'   },
  ];

  constructor(override injector: Injector) {
    super(injector);
  }

  ngOnChanges() {
    if (this.resumeId && !this.result()) {
      this.runAnalysis();
    }
  }

  runAnalysis() {
    if (!this.resumeId || this.isLoading()) return;
    this.isLoading.set(true);
    this.error.set(null);

    this.http.post<any>(
      `${this.appService.api.resume}/ats-score`,
      { resumeId: this.resumeId, parser: this.parser() },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        this.result.set(res.data ?? res);
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'ATS analysis failed. Please try again.');
        this.isLoading.set(false);
      },
    });
  }

  selectParser(p: AtsParser) {
    this.parser.set(p);
    this.result.set(null);
    this.runAnalysis();
  }

  capitalize(s: string) {
    return s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');
  }
}
