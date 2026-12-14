import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-education-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Education</h4>

      @for (item of dataSig(); track item.id; let i = $index) {
        <div class="edu-entry">
          <div class="exp-entry__header">
            <span class="exp-entry__header-label">
              {{ item.institution || ('Education ' + (i + 1)) }}
            </span>
            <button class="btn-icon" (click)="removeItem(i)">
              <span class="material-icons">delete_outline</span>
            </button>
          </div>

          <div class="field">
            <label>Institution</label>
            <input [ngModel]="item.institution" (ngModelChange)="setField(i, 'institution', $event)" />
          </div>

          <div class="field-grid field-grid--2">
            <div class="field">
              <label>Degree</label>
              <input [ngModel]="item.degree" (ngModelChange)="setField(i, 'degree', $event)" />
            </div>
            <div class="field">
              <label>Field of Study</label>
              <input [ngModel]="item.field" (ngModelChange)="setField(i, 'field', $event)" />
            </div>
          </div>

          <div class="field-grid field-grid--2">
            <div class="field">
              <label>Start Date</label>
              <input [ngModel]="item.startDate" (ngModelChange)="setField(i, 'startDate', $event)" />
            </div>
            <div class="field">
              <label>End Date</label>
              <input [ngModel]="item.endDate" (ngModelChange)="setField(i, 'endDate', $event)" />
            </div>
          </div>

          <div class="field">
            <label>GPA (optional)</label>
            <input [ngModel]="item.gpa" (ngModelChange)="setField(i, 'gpa', $event)" />
          </div>
        </div>
      }

      <button class="btn-add" (click)="addItem()">
        <span class="material-icons">add</span> Add education
      </button>
    </div>
  `,
})
export class EducationEditorComponent {
  readonly dataSig = signal<any[]>([]);
  @Output() readonly changed = new EventEmitter<any[]>();

  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
  }

  private emit(): void { this.changed.emit(structuredClone(this.dataSig())); }

  addItem(): void {
    this.dataSig.update(list => [
      ...list,
      { id: crypto.randomUUID(), institution: '', degree: '', field: '', startDate: '', endDate: '', gpa: '' },
    ]);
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
