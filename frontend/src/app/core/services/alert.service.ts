import { Injectable, signal } from '@angular/core';

export type AlertType = 'success' | 'error' | 'warning' | 'info';

@Injectable({ providedIn: 'root' })
export class AlertService {
  isOpen = signal(false);
  message = signal('');
  type = signal<AlertType>('info');
  private dismissTimer: ReturnType<typeof setTimeout> | null = null;

  showAlert(message: string, type: AlertType = 'info') {
    if (this.dismissTimer) clearTimeout(this.dismissTimer);
    this.message.set(message);
    this.type.set(type);
    this.isOpen.set(true);

    // Auto-hide after 5 seconds
    this.dismissTimer = setTimeout(() => this.close(), 5000);
  }

  close() {
    if (this.dismissTimer) clearTimeout(this.dismissTimer);
    this.dismissTimer = null;
    this.isOpen.set(false);
  }
}
