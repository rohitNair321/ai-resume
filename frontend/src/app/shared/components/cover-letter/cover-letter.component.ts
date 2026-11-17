import {
  Component, ChangeDetectionStrategy, Input, signal, computed,
  Injector, OnChanges,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { inject } from '@angular/core';
import { CommonApp } from 'src/app/core/services/common';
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
    // Auto-generate when resumeId arrives for the first time
    if (this.resumeId && this.jobDescription && !this.letterText()) {
      this.generate();
    }
  }

  generate() {
    if (!this.resumeId || !this.jobDescription || this.isLoading()) return;
    this.isLoading.set(true);
    this.error.set(null);
    this.letterText.set('');

    const language = (this.authService.user() as any)?.language ?? 'en';
    this.http.post<any>(
      `${this.appService.api.career}/cover-letter`,
      { resumeId: this.resumeId, jobDescription: this.jobDescription, tone: this.selectedTone(), language },
      { withCredentials: true },
    ).subscribe({
      next: (res) => {
        this.letterText.set(res.data?.text ?? res.text ?? '');
        this.isLoading.set(false);
      },
      error: (err) => {
        this.error.set(err?.error?.message ?? 'Cover letter generation failed.');
        this.isLoading.set(false);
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
