import {
  Component, ChangeDetectionStrategy, Injector, signal, computed,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { trigger, transition, style, animate } from '@angular/animations';
import { CommonApp } from 'src/app/core/services/common';
import { PrepPack } from 'src/app/core/services/chat-api.service';
import { AuthRequiredComponent } from 'src/app/shared/components/auth-required/auth-required.component';

@Component({
  selector: 'app-prep-pack',
  standalone: true,
  imports: [CommonModule, FormsModule, AuthRequiredComponent],
  templateUrl: './prep-pack.component.html',
  styleUrls: ['./prep-pack.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('fadeUp', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(10px)' }),
        animate('260ms ease-out', style({ opacity: 1, transform: 'none' })),
      ]),
    ]),
  ],
})
export class PrepPackComponent extends CommonApp {
  readonly company   = signal('');
  readonly role      = signal('');
  readonly isLoading = signal(false);
  readonly error     = signal<string | null>(null);
  readonly pack      = signal<PrepPack | null>(null);

  readonly isAuthenticated = computed(() => this.authService.role() === 'USER');
  readonly canGenerate = computed(() => this.company().trim().length > 1 && !this.isLoading());

  /** Popular targets for one-tap fill. */
  readonly suggestions = ['Google', 'Amazon', 'Stripe', 'Microsoft', 'Meta', 'Netflix', 'Uber', 'Atlassian'];

  constructor(override injector: Injector) { super(injector); }

  pick(name: string) { this.company.set(name); }

  generate() {
    if (!this.canGenerate()) return;
    this.isLoading.set(true);
    this.error.set(null);
    this.pack.set(null);
    this.aiChatService.generatePrepPack({
      targetCompany: this.company().trim(),
      role: this.role().trim() || undefined,
    }).subscribe({
      next: (p: PrepPack) => { this.pack.set(p); this.isLoading.set(false); },
      error: (err: any) => {
        if (err?.status === 402) this.error.set('Company prep packs are a Pro feature. Upgrade to generate them.');
        else this.error.set(err?.error?.message ?? 'Could not generate the prep pack. Please try again.');
        this.isLoading.set(false);
      },
    });
  }

  reset() { this.pack.set(null); this.error.set(null); }

  difficultyClass(d: string): string {
    const x = (d || '').toLowerCase();
    return x === 'hard' ? 'diff--hard' : x === 'easy' ? 'diff--easy' : 'diff--medium';
  }
  categoryIcon(c: string): string {
    const x = (c || '').toLowerCase();
    if (x.includes('coding')) return 'code';
    if (x.includes('system')) return 'hub';
    if (x.includes('behav')) return 'psychology';
    return 'quiz';
  }
}

export default PrepPackComponent;
