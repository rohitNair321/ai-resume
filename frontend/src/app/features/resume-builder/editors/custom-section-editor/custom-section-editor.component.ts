import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-custom-section-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Custom Sections</h4>

      @for (item of dataSig(); track item.id; let i = $index) {
        <div class="custom-entry">
          <div class="custom-entry__header">
            <input
              class="custom-entry__title"
              [ngModel]="item.title"
              (ngModelChange)="setField(i, 'title', $event)"
              placeholder="Section title"
            />
            <button class="btn-icon" (click)="removeItem(i)">
              <span class="material-icons">delete_outline</span>
            </button>
          </div>
          <textarea
            class="editor-panel__textarea"
            rows="4"
            [ngModel]="item.content"
            (ngModelChange)="setField(i, 'content', $event)"
            placeholder="Section content..."
          ></textarea>
        </div>
      }

      <button class="btn-add" (click)="addItem()">
        <span class="material-icons">add</span> Add custom section
      </button>
    </div>
  `,
})
export class CustomSectionEditorComponent {
  readonly dataSig = signal<any[]>([]);
  @Output() readonly changed = new EventEmitter<any[]>();

  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
  }

  private emit(): void { this.changed.emit(structuredClone(this.dataSig())); }

  addItem(): void {
    this.dataSig.update(list => [...list, { id: crypto.randomUUID(), title: '', content: '' }]);
    this.emit();
  }

  removeItem(i: number): void {
    this.dataSig.update(list => list.filter((_, idx) => idx !== i));
    this.emit();
  }

  setField(i: number, field: string, value: string): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], [field]: value };
    this.dataSig.set(next);
    this.emit();
  }
}
