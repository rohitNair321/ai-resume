import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-skills-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Skills</h4>

      @for (group of dataSig(); track group.id; let gi = $index) {
        <div class="skill-group">
          <input
            class="skill-group__name"
            [ngModel]="group.category"
            (ngModelChange)="setGroupField(gi, 'category', $event)"
            placeholder="Skill group name"
          />
          <div class="skill-tags">
            @for (item of group.items ?? []; track item; let ii = $index) {
              <span class="skill-tag">
                {{ item }}
                <button (click)="removeSkill(gi, ii)" type="button">×</button>
              </span>
            }
            <input
              class="skill-tag-input"
              placeholder="Add skill"
              (keydown.enter)="addSkill(gi, $event)"
            />
          </div>
          <div style="display:flex;justify-content:flex-end">
            <button class="btn-icon" (click)="removeGroup(gi)" title="Remove group">
              <span class="material-icons">delete_outline</span>
            </button>
          </div>
        </div>
      }

      <div style="display:flex;gap:.5rem;flex-wrap:wrap">
        <button class="btn-add" (click)="addGroup()">
          <span class="material-icons">add</span> Add group
        </button>
        <button class="btn btn-ghost btn-sm" (click)="suggest.emit()">
          ✨ Suggest skills
        </button>
      </div>
    </div>
  `,
})
export class SkillsEditorComponent {
  readonly dataSig = signal<any[]>([]);
  @Output() readonly changed = new EventEmitter<any[]>();
  @Output() readonly suggest = new EventEmitter<void>();

  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
  }

  private emit(): void { this.changed.emit(structuredClone(this.dataSig())); }

  addGroup(): void {
    this.dataSig.update(list => [...list, { id: crypto.randomUUID(), category: 'New Group', items: [] }]);
    this.emit();
  }

  removeGroup(i: number): void {
    this.dataSig.update(list => list.filter((_, idx) => idx !== i));
    this.emit();
  }

  setGroupField(i: number, field: string, value: string): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], [field]: value };
    this.dataSig.set(next);
    this.emit();
  }

  addSkill(i: number, event: Event): void {
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const v = input.value.trim();
    if (!v) return;
    const next = [...this.dataSig()];
    next[i] = { ...next[i], items: [...(next[i].items ?? []), v] };
    input.value = '';
    this.dataSig.set(next);
    this.emit();
  }

  removeSkill(i: number, j: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], items: (next[i].items ?? []).filter((_: string, idx: number) => idx !== j) };
    this.dataSig.set(next);
    this.emit();
  }
}
