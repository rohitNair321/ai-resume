import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-certifications-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Certifications</h4>

      @for (item of dataSig(); track item.id; let i = $index) {
        <div class="simple-entry">
          <div class="simple-entry__header">
            <span class="simple-entry__num">{{ i + 1 }}</span>
            <button class="btn-icon" (click)="removeItem(i)">
              <span class="material-icons">delete_outline</span>
            </button>
          </div>

          <div class="field-grid field-grid--2">
            <div class="field">
              <label>Name</label>
              <input [ngModel]="item.name" (ngModelChange)="setField(i, 'name', $event)" />
            </div>
            <div class="field">
              <label>Issuer</label>
              <input [ngModel]="item.issuer" (ngModelChange)="setField(i, 'issuer', $event)" />
            </div>
          </div>

          <div class="field-grid field-grid--2">
            <div class="field">
              <label>Date</label>
              <input [ngModel]="item.date" (ngModelChange)="setField(i, 'date', $event)" />
            </div>
            <div class="field">
              <label>Credential URL</label>
              <input [ngModel]="item.url" (ngModelChange)="setField(i, 'url', $event)" />
            </div>
          </div>
        </div>
      }

      <button class="btn-add" (click)="addItem()">
        <span class="material-icons">add</span> Add certification
      </button>
    </div>
  `,
})
export class CertificationsEditorComponent {
  readonly dataSig = signal<any[]>([]);
  @Output() readonly changed = new EventEmitter<any[]>();

  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
  }

  private emit(): void { this.changed.emit(structuredClone(this.dataSig())); }

  addItem(): void {
    this.dataSig.update(list => [...list, { id: crypto.randomUUID(), name: '', issuer: '', date: '', url: '' }]);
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
