import {
  Component, ChangeDetectionStrategy, Input, signal, computed,
  Injector, OnChanges,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { finalize } from 'rxjs';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
import { AnalysisStateService } from 'src/app/core/services/analysis-state.service';
import { trigger, transition, style, animate } from '@angular/animations';

type Tone = 'professional' | 'startup' | 'faang' | 'concise';

const TONES: { id: Tone; label: string; icon: string; desc: string }[] = [
  { id: 'professional', label: 'Professional', icon: 'business_center', desc: 'Formal, enterprise-ready' },
  { id: 'startup',      label: 'Startup',      icon: 'rocket_launch',   desc: 'Energetic, adaptable' },
  { id: 'faang',        label: 'FAANG',         icon: 'code',            desc: 'Impact-driven, technical' },
  { id: 'concise',      label: 'Concise',       icon: 'short_text',      desc: '3–4 sentences max' },
];

@Component({
  selector: 'app-cover-letter',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './cover-letter.component.html',
  styleUrls: ['./cover-letter.component.scss'],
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
export class CoverLetterComponent extends CommonApp implements OnChanges {
  @Input() resumeId: string | null = null;
  @Input() jobDescription = '';

  private readonly http = inject(HttpClient);
  private readonly analysisState = inject(AnalysisStateService);

  readonly tones = TONES;
  readonly selectedTone = signal<Tone>('professional');
  readonly isLoading    = signal(false);
  readonly letterText   = signal('');
  readonly error        = signal<string | null>(null);
  readonly copied       = signal(false);

  readonly wordCount = computed(() =>
    this.letterText().trim() ? this.letterText().trim().split(/\s+/).length : 0
  );

  constructor(override injector: Injector) { super(injector); }

  ngOnChanges() {
    // Restore cached cover letter for the current tone without firing an automatic LLM call.
    this._restoreFromCache();
  }

  selectTone(tone: Tone) {
    this.selectedTone.set(tone);
    if (!this._restoreFromCache() && this.letterText()) {
      // User already generated a letter and switched tone — generate for the newly picked tone
      this.generate();
    }
  }

  onLetterEdit(text: string) {
    this.letterText.set(text);
    if (this.resumeId && this.jobDescription) {
      this.analysisState.setCoverLetter(this.resumeId, this.selectedTone(), this.jobDescription, text);
    }
  }

  private _restoreFromCache(): boolean {
    if (!this.resumeId || !this.jobDescription) {
      this.letterText.set('');
      return false;
    }
    const cached = this.analysisState.getCoverLetter(this.resumeId, this.selectedTone(), this.jobDescription);
    if (cached) {
      this.letterText.set(cached);
      return true;
    }
    this.letterText.set('');
    return false;
  }

  generate() {
    if (!this.resumeId || !this.jobDescription || this.isLoading()) return;
    this.isLoading.set(true);
    this.error.set(null);
    this.letterText.set('');
    const releaseLoader = this.loading.start('Drafting your tailored cover letter…');

    const rid = this.resumeId;
    const jd = this.jobDescription;
    const tone = this.selectedTone();
    const language = (this.authService.user() as any)?.language ?? 'en';
    this.http.post<any>(
      `${this.appService.api.career}/cover-letter`,
      { resumeId: rid, jobDescription: jd, tone, language },
      { withCredentials: true },
    ).pipe(
      finalize(() => {
        this.isLoading.set(false);
        releaseLoader();
      }),
    ).subscribe({
      next: (res) => {
        const text = res.data?.text ?? res.text ?? '';
        this.letterText.set(text);
        if (text) this.analysisState.setCoverLetter(rid, tone, jd, text);
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Cover letter generation failed.');
      },
    });
  }

  async copyToClipboard() {
    try {
      await navigator.clipboard.writeText(this.letterText());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch { /* ignore */ }
  }

  downloadTxt() {
    const blob = new Blob([this.letterText()], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'cover_letter.txt';
    a.click();
    URL.revokeObjectURL(url);
  }
}
