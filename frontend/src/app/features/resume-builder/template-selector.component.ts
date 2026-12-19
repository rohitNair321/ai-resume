import {
  ChangeDetectionStrategy, Component, computed, EventEmitter,
  Output, inject, input,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { renderTemplate } from './templates/template.registry';
import { RESUME_DUMMY_DATA } from './templates/dummy-data';
import { ResumeDocument } from './templates/template.types';

const TEMPLATE_KEYS = ['classic', 'modern', 'minimal', 'professional', 'tech', 'creative', 'executive', 'compact'] as const;

@Component({
  selector: 'app-template-selector',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="template-selector__strip">
      @for (key of templates; track key) {
        <button
          class="template-thumb"
          [class.template-thumb--active]="selected() === key"
          (click)="templateChange.emit(key)"
        >
          <div class="template-thumb__preview">
            <!--
              Memoized inline HTML preview of static RESUME_DUMMY_DATA (all strings escaped
              and accent validated to #RRGGBB in resume-templates.ts). Avoids 8 sandboxed
              about:blank iframes that trigger browser-extension "Blocked script execution"
              console noise and reload on every change detection cycle.
            -->
            <div
              class="template-thumb__frame"
              [innerHTML]="thumbnails()[key]"
              aria-hidden="true"
            ></div>
          </div>
          <span class="template-thumb__name">{{ key }}</span>
        </button>
      }
    </div>
  `,
  styles: [`
    .template-selector__strip {
      display: flex; gap: .4rem; overflow-x: auto; overflow-y: hidden;
      padding: .15rem .1rem .3rem; flex: 1;
    }
    .template-thumb {
      display: flex; flex-direction: column; align-items: center;
      gap: .25rem; flex-shrink: 0; padding: .2rem;
      border: 2px solid var(--border); border-radius: 6px;
      background: var(--surface); cursor: pointer;
    }
    .template-thumb__preview {
      width: 90px; height: 127px; overflow: hidden;
      border-radius: 3px; background: #fff;
      position: relative; flex-shrink: 0;
    }
    /*
     * The iframe renders the template at 595px (A4 width) then is scaled
     * down to fit in the 90px thumbnail slot.
     * scale = 90 / 595 ≈ 0.1513
     */
    .template-thumb__frame {
      position: absolute; top: 0; left: 0;
      width: 595px; height: 842px;
      background: #fff;
      color: #111;
      text-align: left;
      overflow: hidden;
      contain: layout style paint;
      transform: scale(0.1513);
      transform-origin: top left;
      pointer-events: none;
      user-select: none;
    }
    .template-thumb__name {
      font-size: .6rem; text-transform: capitalize;
      color: var(--text-secondary); line-height: 1;
    }
    .template-thumb--active {
      border-color: var(--brand-6);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--brand-6) 20%, transparent);
    }
    .template-thumb--active .template-thumb__name {
      color: var(--brand-6); font-weight: 700;
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TemplateSelectorComponent {
  private readonly sanitizer = inject(DomSanitizer);

  readonly selected  = input.required<string>();
  readonly accent    = input<string>('#22c55e');
  @Output() readonly templateChange = new EventEmitter<string>();

  readonly templates = TEMPLATE_KEYS;

  readonly baseDoc = computed<ResumeDocument>(() => ({
    ...RESUME_DUMMY_DATA,
    colorScheme: this.accent(),
  }));

  /**
   * Memoized map of template thumbnails — only recalculates when `accent()` changes
   * instead of re-rendering on every change-detection cycle.
   */
  readonly thumbnails = computed<Record<string, SafeHtml>>(() => {
    const base = this.baseDoc();
    const map: Record<string, SafeHtml> = {};
    for (const key of this.templates) {
      map[key] = this.sanitizer.bypassSecurityTrustHtml(renderTemplate({ ...base, template: key }));
    }
    return map;
  });
}
