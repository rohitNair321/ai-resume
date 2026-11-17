import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-languages-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Languages</h4>

      @for (item of dataSig(); track item.id; let i = $index) {
        <div class="lang-entry">
          <div class="field">
            <label>Language</label>
            <input [ngModel]="item.name" (ngModelChange)="setField(i, 'name', $event)" />
          </div>
          <div class="field">
            <label>Proficiency</label>
            <select [ngModel]="item.proficiency ?? 'professional'" (ngModelChange)="setField(i, 'proficiency', $event)">
              <option value="native">Native</option>
              <option value="fluent">Fluent</option>
              <option value="professional">Professional</option>
              <option value="basic">Basic</option>
            </select>
          </div>
          <button class="btn-icon lang-entry__delete" (click)="removeItem(i)">
            <span class="material-icons">delete_outline</span>
          </button>
        </div>
      }

      <button class="btn-add" (click)="addItem()">
        <span class="material-icons">add</span> Add language
      </button>
    </div>
  `,
})
export class LanguagesEditorComponent {
  readonly dataSig = signal<any[]>([]);
  @Output() readonly changed = new EventEmitter<any[]>();

  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
  }

  private emit(): void { this.changed.emit(structuredClone(this.dataSig())); }

  addItem(): void {
    this.dataSig.update(list => [...list, { id: crypto.randomUUID(), name: '', proficiency: 'professional' }]);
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
