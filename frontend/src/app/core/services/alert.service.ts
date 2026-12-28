import { Injectable, signal } from '@angular/core';
import { miToast } from '@mimas-ui/angular';

export type AlertType = 'success' | 'error' | 'warning' | 'info';

const TITLES: Record<AlertType, string> = {
  success: 'Done',
  error: 'Something went wrong',
  warning: 'Heads up',
  info: 'Notice',
};

/**
 * Unified application toast facade powered by Mimas UI's imperative `miToast`
 * (Shadow DOM auto-mounted container, zero manual template wiring needed).
 */
@Injectable({ providedIn: 'root' })
export class AlertService {
  readonly isOpen = signal(false);
  readonly message = signal('');
  readonly type = signal<AlertType>('info');
  private activeToastId: string | null = null;

  /** Displays a non-blocking Mimas UI toast notification across any route. */
  showAlert(message: string, type: AlertType = 'info'): void {
    const cleanMessage = (message ?? '').trim();
    if (!cleanMessage) return;

    this.message.set(cleanMessage);
    this.type.set(type);
    this.isOpen.set(true);

    if (typeof window === 'undefined') return;

    const opts = { duration: 4800, sound: false } as const;
    const title = TITLES[type] ?? 'Notice';

    if (type === 'success') {
      this.activeToastId = miToast.success(title, cleanMessage, opts);
    } else if (type === 'error') {
      this.activeToastId = miToast.error(title, cleanMessage, opts);
    } else if (type === 'warning') {
      this.activeToastId = miToast.warning(title, cleanMessage, opts);
    } else {
      this.activeToastId = miToast.info(title, cleanMessage, opts);
    }
  }

  /** Dismisses the most recently shown toast notification cleanly. */
  close(): void {
    if (this.activeToastId) {
      miToast.dismiss(this.activeToastId);
      this.activeToastId = null;
    }
    this.isOpen.set(false);
  }
}
