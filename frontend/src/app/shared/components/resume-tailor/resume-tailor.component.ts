import {
  Component, ChangeDetectionStrategy, Input, signal, computed,
  Injector, OnChanges,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { finalize } from 'rxjs';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { trigger, transition, style, animate } from '@angular/animations';

interface BulletDiff {
  original: string;
  rewritten: string;
  approved: boolean;
}

interface TailoredSection {
  title: string;
  bullets: BulletDiff[];
}

interface TailorResult {
  resumeId: string;
  candidateName: string;
  sections: TailoredSection[];
}

@Component({
  selector: 'app-resume-tailor',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './resume-tailor.component.html',
  styleUrls: ['./resume-tailor.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('260ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class ResumeTailorComponent extends CommonApp implements OnChanges {
  @Input() resumeId: string | null = null;
  @Input() jobDescription = '';

  private readonly http = inject(HttpClient);
  private readonly analysisState = inject(AnalysisStateService);

  readonly isLoading = signal(false);
  readonly isExporting = signal(false);
  readonly isExportingPdf = signal(false);
  readonly isExportingNaukri = signal(false);
  readonly result = signal<TailorResult | null>(null);
  readonly error = signal<string | null>(null);
  readonly selectedTemplate = signal('classic');

  readonly templates = [
    { id: 'classic', label: 'Classic', desc: 'Calibri, blue headers' },
    { id: 'modern', label: 'Modern', desc: 'Arial, bold blue accents' },
    { id: 'minimal', label: 'Minimal', desc: 'Clean, max white space' },
    { id: 'professional', label: 'Professional', desc: 'Times New Roman, formal' },
    { id: 'tech', label: 'Tech', desc: 'Monospace, green headers' },
    { id: 'creative', label: 'Creative', desc: 'Trebuchet, purple accents' },
    { id: 'executive', label: 'Executive', desc: 'Garamond, premium feel' },
    { id: 'compact', label: 'Compact', desc: 'Dense, space-efficient' },
  ];

  readonly approvedCount = computed(() => {
    const r = this.result();
    if (!r) return 0;
    return r.sections.flatMap(s => s.bullets).filter(b => b.approved).length;
  });

  readonly totalBullets = computed(() => {
    const r = this.result();
    if (!r) return 0;
    return r.sections.flatMap(s => s.bullets).length;
  });

  constructor(override injector: Injector) { super(injector); }

  ngOnChanges() {
    // Restore cached tailored bullets immediately without firing a repeat LLM call.
    if (this.resumeId && this.jobDescription) {
      const cached = this.analysisState.getTailor<TailorResult>(this.resumeId, this.jobDescription);
      this.result.set(cached);
    } else {
      this.result.set(null);
    }
  }

  tailor() {
    if (!this.resumeId || !this.jobDescription || this.isLoading()) return;
    this.isLoading.set(true);
    this.error.set(null);
    this.result.set(null);
    const releaseLoader = this.loading.start('Tailoring your resume bullets to this job description…');

    const rid = this.resumeId;
    const jd = this.jobDescription;

    this.http.post<any>(
      `${this.appService.api.resume}/tailor`,
      { resumeId: rid, jobDescription: jd },
      { withCredentials: true },
    ).pipe(
      finalize(() => {
        this.isLoading.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (res) => {
        const data: TailorResult = res.data ?? res;
        this.result.set(data);
        this.analysisState.setTailor(rid, jd, data);
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Tailoring failed. Please try again.');
      },
    });
  }

  toggleBullet(sectionIdx: number, bulletIdx: number) {
    this.result.update(r => {
      if (!r) return r;
      const sections = r.sections.map((s, si) => {
        if (si !== sectionIdx) return s;
        return {
          ...s,
          bullets: s.bullets.map((b, bi) =>
            bi === bulletIdx ? { ...b, approved: !b.approved } : b
          ),
        };
      });
      const updated = { ...r, sections };
      if (this.resumeId && this.jobDescription) {
        this.analysisState.setTailor(this.resumeId, this.jobDescription, updated);
      }
      return updated;
    });
  }

  approveAll() {
    this.result.update(r => {
      if (!r) return r;
      const updated = {
        ...r,
        sections: r.sections.map(s => ({
          ...s,
          bullets: s.bullets.map(b => ({ ...b, approved: true })),
        })),
      };
      if (this.resumeId && this.jobDescription) {
        this.analysisState.setTailor(this.resumeId, this.jobDescription, updated);
      }
      return updated;
    });
  }

  private _download(endpoint: string, ext: string, loadingSig: ReturnType<typeof signal<boolean>>, includeTemplate = false) {
    const r = this.result();
    if (!r || loadingSig()) return;
    loadingSig.set(true);
    const releaseLoader = this.loading.start(`Generating ${ext.toUpperCase()} resume download…`);

    const body: any = { resumeId: r.resumeId, candidateName: r.candidateName, sections: r.sections };
    if (includeTemplate) body.template = this.selectedTemplate();

    this.http.post(
      `${this.appService.api.resume}/${endpoint}`,
      body,
      { withCredentials: true, responseType: 'blob' },
    ).pipe(
      finalize(() => {
        loadingSig.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (blob) => {
        const url = URL.createObjectURL(blob as Blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `tailored_resume_${r.candidateName.replace(/\s+/g, '_')}.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
      },
      error: () => {
        this.error.set('Export failed. Please try again.');
      },
    });
  }

  downloadDocx() { this._download('export/docx', 'docx', this.isExporting, true); }
  downloadPdf() { this._download('export/pdf', 'pdf', this.isExportingPdf, false); }
  // downloadNaukriDocx() { this._download('export/naukri-docx', 'docx', this.isExportingNaukri, false); }
}
