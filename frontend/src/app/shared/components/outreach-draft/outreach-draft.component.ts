import {
  Component, Input, inject, signal, ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import { ChatApiService, OutreachDraft } from 'src/app/core/services/chat-api.service';

@Component({
  selector: 'app-outreach-draft',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './outreach-draft.component.html',
  styleUrls: ['./outreach-draft.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(8px)' }),
        animate('240ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class OutreachDraftComponent {
  @Input() jobTrackerId!: string;
  @Input() resumeId!: string;

  private readonly api = inject(ChatApiService);

  readonly draft = signal<string>('');
  readonly isGenerating = signal(false);
  readonly isCopied = signal(false);
  readonly channel = signal<'linkedin' | 'email'>('linkedin');
  readonly tone = signal<'professional' | 'casual' | 'startup'>('professional');
  readonly recipientName = signal('');
  readonly recipientRole = signal('');

  channels: Array<{ value: 'linkedin' | 'email'; label: string }> = [
    { value: 'linkedin', label: 'LinkedIn DM' },
    { value: 'email', label: 'Email' },
  ];

  tones: Array<{ value: 'professional' | 'casual' | 'startup'; label: string }> = [
    { value: 'professional', label: 'Professional' },
    { value: 'casual', label: 'Casual' },
    { value: 'startup', label: 'Startup' },
  ];

  generate(): void {
    if (this.isGenerating()) return;
    this.isGenerating.set(true);
    this.draft.set('');

    this.api.generateOutreachDraft({
      jobTrackerId: this.jobTrackerId,
      resumeId: this.resumeId,
      recipientName: this.recipientName() || undefined,
      recipientRole: this.recipientRole() || undefined,
      channel: this.channel(),
      tone: this.tone(),
    }).subscribe({
      next: (res: OutreachDraft) => {
        this.draft.set(res.draft);
        this.isGenerating.set(false);
      },
      error: () => this.isGenerating.set(false),
    });
  }

  copy(): void {
    navigator.clipboard.writeText(this.draft()).then(() => {
      this.isCopied.set(true);
      setTimeout(() => this.isCopied.set(false), 2000);
    });
  }

  updateDraft(value: string): void {
    this.draft.set(value);
  }
}
