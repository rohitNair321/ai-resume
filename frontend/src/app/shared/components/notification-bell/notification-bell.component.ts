import {
  Component, ChangeDetectionStrategy, HostListener, ElementRef, OnInit, computed, signal, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { trigger, transition, style, animate } from '@angular/animations';
import { AuthService } from 'src/app/auth/services/auth.service';
import { BillingService } from 'src/app/core/services/billing.service';
import { NotificationService, AppNotification } from 'src/app/core/services/notification.service';

@Component({
  selector: 'app-notification-bell',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './notification-bell.component.html',
  styleUrls: ['./notification-bell.component.scss'],
  animations: [
    trigger('drop', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(-8px) scale(0.98)' }),
        animate('160ms cubic-bezier(0.16,1,0.3,1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [animate('120ms ease-in', style({ opacity: 0 }))]),
    ]),
  ],
})
export class NotificationBellComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly billing = inject(BillingService);
  private readonly notifications = inject(NotificationService);
  private readonly router = inject(Router);
  private readonly host = inject(ElementRef);

  readonly open = signal(false);
  readonly readIds = signal<Set<string>>(new Set(this._readList()));

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly notes = computed<AppNotification[]>(() => this.notifications.notifications());
  readonly unread = computed(() => this.notes().filter(n => !this.readIds().has(n.id)).length);

  ngOnInit(): void {
    // Ensure plan + usage are available so usage/plan notifications can be derived.
    if (this.isAuthenticated() && !this.billing.summary()) this.billing.loadBilling();
  }

  private uid(): string { return this.authService.user()?.id ?? 'anon'; }
  private get key() { return `prepai_notes_read_${this.uid()}`; }

  toggle(): void {
    const opening = !this.open();
    this.open.set(opening);
    if (opening) {
      const all = new Set(this.notes().map(n => n.id));
      this.readIds.set(all);
      this._write(JSON.stringify([...all]));
    }
  }

  goTo(note: AppNotification): void {
    this.open.set(false);
    if (note.route) this.router.navigate([note.route]);
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target)) this.open.set(false);
  }

  private _readList(): string[] {
    try { return typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(this.key) ?? '[]') : []; }
    catch { return []; }
  }
  private _write(v: string): void {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(this.key, v); } catch { /* ignore */ }
  }
}
