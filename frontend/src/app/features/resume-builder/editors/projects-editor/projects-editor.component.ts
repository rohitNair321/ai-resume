import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

@Component({
  selector: 'app-projects-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Projects</h4>

      @for (item of dataSig(); track item.id; let i = $index) {
        <div class="exp-entry">
          <div class="exp-entry__header">
            <span class="exp-entry__header-label">
              {{ item.name || ('Project ' + (i + 1)) }}
            </span>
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
              <label>URL</label>
              <input [ngModel]="item.url" (ngModelChange)="setField(i, 'url', $event)" />
            </div>
          </div>

          <div class="field">
            <label>Description</label>
            <textarea
              class="bullet-input"
              rows="2"
              [ngModel]="item.description"
              (ngModelChange)="setField(i, 'description', $event)"
            ></textarea>
          </div>

          <div class="field">
            <label>Technologies</label>
            <div class="skill-tags">
              @for (tech of item.technologies ?? []; track tech; let ti = $index) {
                <span class="skill-tag">
                  {{ tech }}
                  <button (click)="removeTech(i, ti)" type="button">×</button>
                </span>
              }
              <input
                class="skill-tag-input"
                placeholder="Add tech"
                (keydown.enter)="addTech(i, $event)"
              />
            </div>
          </div>

          <div class="exp-bullets">
            <span class="exp-bullets__label">Highlights</span>
            @for (b of item.bullets ?? []; track $index; let bi = $index) {
              <div class="bullet-row">
                <textarea
                  class="bullet-input"
                  [ngModel]="b"
                  (ngModelChange)="setBullet(i, bi, $event)"
                ></textarea>
                <button class="btn-icon" (click)="removeBullet(i, bi)">
                  <span class="material-icons">remove_circle_outline</span>
                </button>
              </div>
            }
            <button class="btn-add" (click)="addBullet(i)">
              <span class="material-icons">add</span> Add highlight
            </button>
          </div>
        </div>
      }

      <button class="btn-add" (click)="addItem()">
        <span class="material-icons">add</span> Add project
      </button>
    </div>
  `,
})
export class ProjectsEditorComponent {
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
      { id: crypto.randomUUID(), name: '', description: '', url: '', technologies: [], bullets: [] },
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

  addTech(i: number, event: Event): void {
    event.preventDefault();
    const input = event.target as HTMLInputElement;
    const v = input.value.trim();
    if (!v) return;
    const next = [...this.dataSig()];
    next[i] = { ...next[i], technologies: [...(next[i].technologies ?? []), v] };
    input.value = '';
    this.dataSig.set(next);
    this.emit();
  }

  removeTech(i: number, ti: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], technologies: (next[i].technologies ?? []).filter((_: string, idx: number) => idx !== ti) };
    this.dataSig.set(next);
    this.emit();
  }

  addBullet(i: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], bullets: [...(next[i].bullets ?? []), ''] };
    this.dataSig.set(next);
    this.emit();
  }

  setBullet(i: number, bi: number, value: string): void {
    const next = [...this.dataSig()];
    const bullets = [...(next[i].bullets ?? [])];
    bullets[bi] = value;
    next[i] = { ...next[i], bullets };
    this.dataSig.set(next);
    this.emit();
  }

  removeBullet(i: number, bi: number): void {
    const next = [...this.dataSig()];
    next[i] = { ...next[i], bullets: (next[i].bullets ?? []).filter((_: string, idx: number) => idx !== bi) };
    this.dataSig.set(next);
    this.emit();
  }
}
