import {
  ChangeDetectionStrategy, Component, computed, ElementRef,
  inject, input, OnDestroy, signal, ViewChild, AfterViewInit,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ResumeDocument } from './templates/template.types';
import { renderTemplate } from './templates/template.registry';

const A4_W = 595; // A4 width in px (72-dpi points)

@Component({
  selector: 'app-resume-preview',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="preview-bg" #bg>
      <!--
        .a4-paper is exactly 595px wide (A4).
        CSS zoom scales the paper + its content so it fits the container
        without affecting layout flow (unlike transform:scale).
      -->
      <div class="a4-paper"
           [style.width.px]="A4_W"
           [style.zoom]="zoom()"
           [innerHTML]="safeHtml()">
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; width: 100%; }

    .preview-bg {
      width: 100%;
      display: flex;
      justify-content: center;
      align-items: flex-start;
    }

    .a4-paper {
      background: #fff;
      box-shadow: 0 2px 12px rgba(0, 0, 0, .18);
      flex-shrink: 0;
      /* width + zoom applied via [style] bindings above */
    }
  `],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ResumePreviewComponent implements AfterViewInit, OnDestroy {
  readonly A4_W = A4_W;

  private readonly sanitizer = inject(DomSanitizer);

  @ViewChild('bg') bgRef!: ElementRef<HTMLDivElement>;

  readonly document = input.required<ResumeDocument>();

  /** Reactive zoom updated by ResizeObserver — drives [style.zoom] binding. */
  readonly zoom = signal(1);

  /** Dedicated <style> element in <head> — replaced on every template change. */
  private _styleEl: HTMLStyleElement | null = null;
  private _ro?: ResizeObserver;

  readonly safeHtml = computed<SafeHtml>(() => {
    const html = renderTemplate(this.document());
    return this.sanitizer.bypassSecurityTrustHtml(this._manageStyle(html));
  });

  ngAfterViewInit(): void {
    this._ro = new ResizeObserver(entries => {
      // bgRef = .preview-bg; its width reflects the available container width
      const w         = entries[0]?.contentRect.width ?? A4_W;
      const z         = Math.min(1, Math.max(0.3, w / A4_W));
      this.zoom.set(Math.round(z * 1000) / 1000);
    });
    this._ro.observe(this.bgRef.nativeElement);
  }

  ngOnDestroy(): void {
    this._ro?.disconnect();
    this._styleEl?.remove();
    this._styleEl = null;
  }

  /**
   * Extracts the <style> block from the template HTML and injects it into
   * <head> via a single managed element (id="rv-preview-style"). Replacing
   * rather than appending prevents stale display:flex/block rules from a
   * previous template applying to the newly-selected one.
   *
   * Returns the HTML minus the <style> block (the .rv div only).
   */
  private _manageStyle(fullHtml: string): string {
    const match = fullHtml.match(/<style>([\s\S]*?)<\/style>/i);

    if (!this._styleEl) {
      this._styleEl = document.createElement('style');
      this._styleEl.id = 'rv-preview-style';
      document.head.appendChild(this._styleEl);
    }

    if (match) {
      this._styleEl.textContent = match[1];
      return fullHtml.replace(/<style>[\s\S]*?<\/style>/i, '');
    }

    return fullHtml;
  }
}
