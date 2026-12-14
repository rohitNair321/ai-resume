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
              srcdoc gives each thumbnail its own CSS scope — no style bleeding
              between templates. scrolling="no" & tabindex="-1" prevent user
              interaction with the tiny frame.
            -->
            <iframe
              class="template-thumb__frame"
              [srcdoc]="thumbnailDoc(key)"
              sandbox=""
              scrolling="no"
              tabindex="-1"
              title="{{ key }} template preview"
              loading="lazy"
            ></iframe>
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
      border: none;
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
   * Build a complete HTML document string for the iframe's srcdoc.
   * Each template renders in its own document scope — CSS cannot bleed
   * between thumbnails or into the live preview.
   */
  thumbnailDoc(template: string): SafeHtml {
    const doc = { ...this.baseDoc(), template };
    const body = renderTemplate(doc);
    const fullDoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; }
</style>
</head>
<body>${body}</body>
</html>`;
    return this.sanitizer.bypassSecurityTrustHtml(fullDoc);
  }
}
