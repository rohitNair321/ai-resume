import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-experience-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Work Experience</h4>

      @for (exp of dataSig(); track exp.id; let i = $index) {
        <div class="exp-entry">
          <div class="exp-entry__header">
            <button class="btn-icon" (click)="toggleExpanded(exp.id)">
              <span class="material-icons">{{ isExpanded(exp.id) ? 'expand_less' : 'expand_more' }}</span>
            </button>
            <span class="exp-entry__header-label">
              {{ exp.company || exp.title || ('Experience ' + (i + 1)) }}
            </span>
            <button class="btn-icon" (click)="removeExperience(i)">
              <span class="material-icons">delete_outline</span>
            </button>
          </div>

          @if (isExpanded(exp.id)) {
            <div class="field-grid field-grid--2">
              <div class="field">
                <label>Company</label>
                <input [ngModel]="exp.company" (ngModelChange)="setField(i, 'company', $event)" />
              </div>
              <div class="field">
                <label>Title</label>
                <input [ngModel]="exp.title" (ngModelChange)="setField(i, 'title', $event)" />
              </div>
            </div>

            <div class="field">
              <label>Location</label>
              <input [ngModel]="exp.location" (ngModelChange)="setField(i, 'location', $event)" />
            </div>

            <div class="field-grid field-grid--2">
              <div class="field">
                <label>Start Date</label>
                <input [ngModel]="exp.startDate" (ngModelChange)="setField(i, 'startDate', $event)" />
              </div>
              <div class="field">
                <label>End Date</label>
                <input
                  [ngModel]="exp.isCurrent ? 'Present' : exp.endDate"
                  [disabled]="exp.isCurrent"
                  (ngModelChange)="setField(i, 'endDate', $event)"
                />
                <label class="checkbox-label">
                  <input type="checkbox" [checked]="!!exp.isCurrent" (change)="toggleCurrent(i)" />
                  Currently working here
                </label>
              </div>
            </div>

            <div class="exp-bullets">
              @for (b of exp.bullets ?? []; track b.id; let bi = $index) {
                <div class="bullet-row">
                  <textarea
                    class="bullet-input"
                    [ngModel]="b.text"
                    (ngModelChange)="setBullet(i, bi, $event)"
                  ></textarea>
                  <button
                    class="btn-icon"
                    title="AI rewrite"
                    (click)="enhanceBullet.emit({ expIndex: i, bulletIndex: bi })"
                  >
                    <span class="material-icons">auto_awesome</span>
                  </button>
                  <button class="btn-icon" (click)="removeBullet(i, bi)">
                    <span class="material-icons">remove_circle_outline</span>
                  </button>
                </div>
              }
              <button class="btn-add" (click)="addBullet(i)">
                <span class="material-icons">add</span> Add bullet
              </button>
            </div>
          }
        </div>
      }

      <button class="btn-add" (click)="addExperience()">
        <span class="material-icons">add</span> Add experience
      </button>
    </div>
  `,
})
export class ExperienceEditorComponent {
  readonly dataSig = signal<any[]>([]);
  readonly expanded = signal<Record<string, boolean>>({});

  @Output() readonly changed = new EventEmitter<any[]>();
  @Output() readonly enhanceBullet = new EventEmitter<{ expIndex: number; bulletIndex: number }>();

  /** Guard: JSON equality to prevent input cursor resets during auto-save round-trip. */
  @Input() set data(val: any[]) {
    const next = Array.isArray(val) ? val : [];
    if (JSON.stringify(next) === JSON.stringify(this.dataSig())) return;
    this.dataSig.set(structuredClone(next));
    const map: Record<string, boolean> = {};
    for (const item of next) {
      if (item.id) map[item.id] = this.expanded()[item.id] ?? true;
    }
    this.expanded.set(map);
  }

  private emit(): void {
    this.changed.emit(structuredClone(this.dataSig()));
  }

  addExperience(): void {
    this.dataSig.update(list => [
      ...list,
      { id: crypto.randomUUID(), company: '', title: '', location: '', startDate: '', endDate: '', isCurrent: false, bullets: [] },
    ]);
    this.emit();
  }

  removeExperience(i: number): void {
    this.dataSig.update(list => list.filter((_, idx) => idx !== i));
    this.emit();
  }

  setField(i: number, field: string, value: string): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], [field]: value };
    this.dataSig.set(next);
    this.emit();
  }

  addBullet(i: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], bullets: [...(next[i].bullets ?? []), { id: crypto.randomUUID(), text: '', aiEnhanced: false, originalText: null }] };
    this.dataSig.set(next);
    this.emit();
  }

  setBullet(i: number, bi: number, value: string): void {
    const next = [...this.dataSig()];
    const bullets = [...(next[i].bullets ?? [])];
    bullets[bi] = { ...bullets[bi], text: value };
    next[i] = { ...next[i], bullets };
    this.dataSig.set(next);
    this.emit();
  }

  removeBullet(i: number, bi: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], bullets: (next[i].bullets ?? []).filter((_: any, idx: number) => idx !== bi) };
    this.dataSig.set(next);
    this.emit();
  }

  toggleCurrent(i: number): void {
    const next = [...this.dataSig()];
    const isCurrent = !next[i].isCurrent;
    next[i] = { ...next[i], isCurrent, endDate: isCurrent ? '' : (next[i].endDate ?? '') };
    this.dataSig.set(next);
    this.emit();
  }

  toggleExpanded(id: string): void {
    this.expanded.update(map => ({ ...map, [id]: !map[id] }));
  }

  isExpanded(id: string): boolean {
    return this.expanded()[id] !== false;
  }
}
