import { Injectable } from '@angular/core';
import { environment } from 'src/environments/environments';

const KEEP_ALIVE_INTERVAL_MS = 10 * 60 * 1000; // 10 minutes (under Render Free Tier's 15-min idle sleep)

/**
 * Sends a lightweight, unauthenticated `GET /health` heartbeat every 10 minutes
 * ONLY while the browser tab is actively visible (`document.visibilityState === 'visible'`).
 * Uses native `fetch` with `credentials: 'omit'` to bypass Angular's `authInterceptor`
 * completely (zero global error toasts, zero spinner interference, zero CORS preflights).
 */
@Injectable({ providedIn: 'root' })
export class HealthKeepAliveService {
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private isStarted = false;

  /** Starts the visible-tab heartbeat loop (idempotent; safe to call once in AppComponent). */
  start(): void {
    if (this.isStarted || typeof window === 'undefined' || typeof document === 'undefined') return;
    this.isStarted = true;

    this.intervalHandle = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof fetch !== 'function') return;

      fetch(`${environment.apiBaseUrl}/health`, {
        method: 'GET',
        credentials: 'omit',
        cache: 'no-store',
      }).catch(() => { /* non-fatal background keep-alive */ });
    }, KEEP_ALIVE_INTERVAL_MS);
  }

  /** Stops the heartbeat interval cleanly (prevents leaks on app teardown/tests). */
  stop(): void {
    if (this.intervalHandle !== null) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    this.isStarted = false;
  }
}
