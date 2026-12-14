import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EDITOR_STYLES } from '../editor-styles';

type PersonalInfo = Record<string, any>;

@Component({
  selector: 'app-personal-info-editor',
  standalone: true,
  imports: [CommonModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: EDITOR_STYLES,
  template: `
    <div class="editor-panel">
      <h4 class="editor-panel__title">Personal Information</h4>
      <div class="field-grid field-grid--2">
        <div class="field">
          <label>First Name</label>
          <input [ngModel]="model()['firstName']" (ngModelChange)="setField('firstName', $event)" />
        </div>
        <div class="field">
          <label>Last Name</label>
          <input [ngModel]="model()['lastName']" (ngModelChange)="setField('lastName', $event)" />
        </div>
      </div>
      <div class="field">
        <label>Job Title</label>
        <input [ngModel]="model()['jobTitle']" (ngModelChange)="setField('jobTitle', $event)" />
      </div>
      <div class="field-grid field-grid--2">
        <div class="field">
          <label>Email</label>
          <input [ngModel]="model()['email']" (ngModelChange)="setField('email', $event)" />
        </div>
        <div class="field">
          <label>Phone</label>
          <input [ngModel]="model()['phone']" (ngModelChange)="setField('phone', $event)" />
        </div>
      </div>
      <div class="field">
        <label>Location</label>
        <input [ngModel]="model()['location']" (ngModelChange)="setField('location', $event)" />
      </div>
      <div class="field">
        <label>LinkedIn URL</label>
        <input [ngModel]="model()['linkedinUrl']" (ngModelChange)="setField('linkedinUrl', $event)" />
      </div>
      <div class="field">
        <label>GitHub URL</label>
        <input [ngModel]="model()['githubUrl']" (ngModelChange)="setField('githubUrl', $event)" />
      </div>
    </div>
  `,
})
export class PersonalInfoEditorComponent {
  @Output() readonly changed = new EventEmitter<PersonalInfo>();
  readonly model = signal<PersonalInfo>({});

  /**
   * Guard against the auto-save feedback loop:
   *   user types → setField → changed.emit → parent document.update →
   *   [data] binding re-fires → model.set → ngModel re-writes DOM → cursor jumps.
   *
   * Solution: only call model.set() when at least one field value genuinely differs.
   */
  @Input() set data(val: PersonalInfo) {
    const incoming: PersonalInfo = { ...(val ?? {}) };
    const current = this.model();
    const keys = Array.from(new Set([...Object.keys(incoming), ...Object.keys(current)]));
    if (keys.every(k => incoming[k] === current[k])) return;
    this.model.set(incoming);
  }

  setField(field: string, value: string): void {
    this.model.set({ ...this.model(), [field]: value });
    this.changed.emit({ ...this.model() });
  }
}
