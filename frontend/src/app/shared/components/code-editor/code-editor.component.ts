import {
  Component, ChangeDetectionStrategy, ElementRef, Input, Output, EventEmitter,
  ViewChild, AfterViewInit, OnDestroy, signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import loader from '@monaco-editor/loader';

/**
 * Phase 14.2 — Monaco code editor wrapper for the coding practice pane. Monaco is loaded
 * from local assets (`assets/monaco/vs`, copied by angular.json) via @monaco-editor/loader,
 * so there's no CDN dependency and no esbuild worker config. Guarded for SSR (only inits in
 * the browser). This isolates Monaco behind a simple value/language API.
 */
@Component({
  selector: 'app-code-editor',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ce-wrap">
      <div #host class="ce-host"></div>
      @if (!ready()) {
        <div class="ce-loading"><div class="ce-spinner"></div> Loading editor…</div>
      }
    </div>
  `,
  styles: [`
    .ce-wrap { position: relative; height: 100%; min-height: 260px; border-radius: 10px; overflow: hidden;
      border: 1px solid var(--border, #2a2a35); background: #1e1e1e; }
    .ce-host { height: 100%; width: 100%; }
    .ce-loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      gap: 0.6rem; color: #bbb; font-size: 0.85rem; background: #1e1e1e; }
    .ce-spinner { width: 18px; height: 18px; border: 2px solid #444; border-top-color: #6c63ff;
      border-radius: 50%; animation: ce-spin 0.8s linear infinite; }
    @keyframes ce-spin { to { transform: rotate(360deg); } }
  `],
})
export class CodeEditorComponent implements AfterViewInit, OnDestroy {
  @ViewChild('host', { static: true }) host!: ElementRef<HTMLElement>;

  @Input() set language(lang: string) {
    this._language = lang || 'javascript';
    if (this._monaco && this._editor) {
      this._monaco.editor.setModelLanguage(this._editor.getModel(), this._language);
    }
  }
  @Input() set value(v: string) {
    this._value = v ?? '';
    if (this._editor && this._editor.getValue() !== this._value) this._editor.setValue(this._value);
  }
  @Output() valueChange = new EventEmitter<string>();

  readonly ready = signal(false);

  private _editor: any = null;
  private _monaco: any = null;
  private _language = 'javascript';
  private _value = '';

  async ngAfterViewInit() {
    if (typeof window === 'undefined') return;   // SSR guard
    try {
      loader.config({ paths: { vs: 'assets/monaco/vs' } });
      this._monaco = await loader.init();
      this._editor = this._monaco.editor.create(this.host.nativeElement, {
        value: this._value,
        language: this._language,
        theme: 'vs-dark',
        automaticLayout: true,
        minimap: { enabled: false },
        fontSize: 14,
        lineNumbers: 'on',
        scrollBeyondLastLine: false,
        tabSize: 2,
        renderLineHighlight: 'line',
        padding: { top: 12, bottom: 12 },
      });
      this._editor.onDidChangeModelContent(() => {
        this._value = this._editor.getValue();
        this.valueChange.emit(this._value);
      });
      this.ready.set(true);
    } catch {
      // If Monaco fails to load, leave `ready` false; the parent shows a textarea fallback.
      this.ready.set(false);
    }
  }

  ngOnDestroy() {
    this._editor?.dispose();
  }
}
