import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-summary-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Professional Summary</h4>
      <textarea
        class="editor-panel__textarea"
        rows="6"
        [ngModel]="text()"
        (ngModelChange)="setText($event)"
      ></textarea>
      <div class="editor-panel__ai-row">
        <div class="tone-chips">
          @for (t of tones; track t) {
            <button class="tone-chip" [class.tone-chip--active]="tone() === t" (click)="tone.set(t)">
              {{ t }}
            </button>
          }
        </div>
        <div style="display:flex;gap:.5rem">
          @if (canUndo) {
            <button class="btn btn-ghost btn-sm" (click)="undo.emit()">Undo</button>
          }
          <button class="btn btn-ai btn-sm" (click)="enhance.emit(tone())">
            ✨ AI Enhance
          </button>
        </div>
      </div>
    </div>
  `,
})
export class SummaryEditorComponent {
  readonly tones = ['professional', 'startup', 'concise'];
  readonly text = signal('');
  readonly tone = signal('professional');

  @Input() canUndo = false;
  @Output() readonly changed = new EventEmitter<any>();
  @Output() readonly enhance = new EventEmitter<string>();
  @Output() readonly undo = new EventEmitter<void>();

  /** Guard: skip if text is the same to prevent cursor reset. */
  @Input() set data(val: any) {
    const incoming = val?.text ?? '';
    if (incoming === this.text()) return;
    this.text.set(incoming);
  }

  setText(value: string): void {
    this.text.set(value);
    this.changed.emit({ text: value, aiEnhanced: false });
  }
}
