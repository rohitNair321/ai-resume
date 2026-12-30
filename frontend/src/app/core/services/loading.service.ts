import { Injectable, computed, inject, signal } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';

const ESCAPE_HATCH_DELAY_MS = 20_000;

interface ActiveBusyEntry {
  id: number;
  message: string;
}

/**
 * Selective reference-counted busy overlay service for slow, quota-consuming AI mutations
 * and file exports (e.g., generating a 4-week prep plan, starting a mock session, or exporting PDF/DOCX).
 *
 * Prevents accidental mid-flight clicks without blocking routine background GET requests,
 * automatically clears on route transitions (e.g. Browser/Mobile Back), and exposes a 20s
 * safety escape hatch if a network stall occurs.
 */
@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly router = inject(Router);
  private _nextId = 1;
  private _escapeTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly _entries = signal<ActiveBusyEntry[]>([]);

  readonly isLoading = computed(() => this._entries().length > 0);
  readonly loadingMessage = computed<string | null>(() => {
    const list = this._entries();
    return list.length > 0 ? list[list.length - 1].message : null;
  });
  readonly canDismiss = signal(false);

  constructor() {
    // Never let an abandoned slow request trap an unrelated route after Browser/Mobile Back
    this.router.events.subscribe(event => {
      if (event instanceof NavigationStart && this._entries().length > 0) {
        this.forceClear();
      }
    });
  }

  /**
   * Starts a tracked busy overlay and returns an idempotent release function.
   * Always pair with RxJS `.pipe(finalize(release))` or `try/finally` so errors or cancellations never leak.
   */
  start(message = 'Working on it…'): () => void {
    const id = this._nextId++;
    const label = message.trim() || 'Working on it…';
    const wasEmpty = this._entries().length === 0;
    this._entries.update(list => [...list, { id, message: label }]);
    if (wasEmpty) {
      this._armEscapeTimer();
    }

    let released = false;
    return () => {
      if (released) return;
      released = true;
      this._entries.update(list => list.filter(item => item.id !== id));
      if (this._entries().length === 0) {
        this._clearEscapeTimer();
      }
    };
  }

  /** Backward-compatible imperative show (prefers `start()` for safe ref-counting). */
  show(message: string | null = null): void {
    const label = message?.trim() || 'Working on it…';
    const wasEmpty = this._entries().length === 0;
    this._entries.update(list => [...list, { id: this._nextId++, message: label }]);
    if (wasEmpty) {
      this._armEscapeTimer();
    }
  }

  /** Pops the most recent active loader entry cleanly. */
  hide(): void {
    this._entries.update(list => (list.length > 0 ? list.slice(0, -1) : list));
    if (this._entries().length === 0) {
      this._clearEscapeTimer();
    }
  }

  /** Safety escape hatch invoked on route change or if a user dismisses a stalled overlay. */
  forceClear(): void {
    this._entries.set([]);
    this._clearEscapeTimer();
  }

  private _armEscapeTimer(): void {
    this._clearEscapeTimer();
    this.canDismiss.set(false);
    this._escapeTimer = setTimeout(() => {
      if (this._entries().length > 0) {
        this.canDismiss.set(true);
      }
    }, ESCAPE_HATCH_DELAY_MS);
  }

  private _clearEscapeTimer(): void {
    if (this._escapeTimer !== null) {
      clearTimeout(this._escapeTimer);
      this._escapeTimer = null;
    }
    this.canDismiss.set(false);
  }
}
