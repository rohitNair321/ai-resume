import {
  Component, ChangeDetectionStrategy, Injector,
  computed, effect, signal, HostListener,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { environment } from 'src/environments/environments';

@Component({
  selector: 'app-profile-menu',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './profile-menu.component.html',
  styleUrls: ['./profile-menu.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeDown', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(-8px)' }),
        animate('200ms cubic-bezier(0.16, 1, 0.3, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('150ms ease-in', style({ opacity: 0, transform: 'translateY(-4px)' })),
      ]),
    ]),
  ],
})
export class ProfileMenuComponent extends CommonApp {

  showDropdown = signal(false);

  readonly currentUser = computed(() => this.authService.user());
  readonly displayName = computed(() => {
    const u = this.currentUser();
    return u?.displayName ?? u?.name ?? u?.email ?? 'Account';
  });
  readonly userEmail = computed(() => this.currentUser()?.email ?? '');
  readonly initials  = computed(() => this.displayName().charAt(0).toUpperCase());

  readonly avatarSrc = computed(() => {
    const url = this.currentUser()?.avatarUrl;
    if (!url) return null;
    // Upgrade Google photo size from s96 → s400 for crisp retina display
    if (url.startsWith('http')) return url.replace(/=s\d+-c$/, '=s400-c');
    // Relative path from local upload
    const origin = (environment.apiBaseUrl ?? '').split('/api')[0] || 'http://localhost:3000';
    return `${origin}${url.startsWith('/') ? url : '/' + url}`;
  });

  /** Tracks whether the avatar <img> failed to load */
  readonly avatarImgError = signal(false);

  constructor(override injector: Injector) {
    super(injector);
    // Reset error flag when user (and therefore avatarUrl) changes
    effect(() => {
      this.currentUser();
      this.avatarImgError.set(false);
    }, { allowSignalWrites: true });
  }

  toggleDropdown(event: Event): void {
    event.stopPropagation();
    this.showDropdown.update(v => !v);
  }

  @HostListener('document:click')
  onDocumentClick(): void {
    if (this.showDropdown()) this.showDropdown.set(false);
  }

  goToProfile(): void {
    this.showDropdown.set(false);
    this.router.navigate(['/profile']);
  }

  goToSettings(): void {
    this.showDropdown.set(false);
    this.router.navigate(['/settings']);
  }

  doLogout(): void {
    this.showDropdown.set(false);
    this.authService.logout();
  }
}
