import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { trigger, transition, style, animate } from '@angular/animations';

export interface SelectOption<T = string> {
  value: T;
  label: string;
  subtitle?: string;
  badge?: string;
  icon?: string;
}

@Component({
  selector: 'app-select',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  animations: [
    trigger('menuIn', [
      transition(':enter', [
        style({ opacity: 0, transform: 'translateY(-6px) scale(0.98)' }),
        animate('160ms cubic-bezier(0.22, 1, 0.36, 1)', style({ opacity: 1, transform: 'none' })),
      ]),
      transition(':leave', [
        animate('110ms ease-in', style({ opacity: 0, transform: 'translateY(-4px) scale(0.98)' })),
      ]),
    ]),
  ],
  template: `
    <div class="cs" [class.cs--open]="isOpen()" [class.cs--disabled]="disabled()">
      <button
        type="button"
        class="cs__trigger"
        [disabled]="disabled()"
        [attr.aria-expanded]="isOpen()"
        aria-haspopup="listbox"
        (click)="toggle()"
        (keydown)="onTriggerKeydown($event)">

        @if (activeIcon()) {
        <span class="cs__lead-icon material-icons" aria-hidden="true">{{ activeIcon() }}</span>
        }

        <span class="cs__value">
          @if (selectedOption(); as opt) {
            <span class="cs__label">{{ opt.label }}</span>
            @if (opt.subtitle) {
            <span class="cs__sub">{{ opt.subtitle }}</span>
            }
          } @else {
            <span class="cs__placeholder">{{ placeholder() }}</span>
          }
        </span>

        @if (selectedOption()?.badge; as badge) {
        <span class="cs__badge">{{ badge }}</span>
        }

        <span class="cs__chevron material-icons" aria-hidden="true">expand_more</span>
      </button>

      @if (isOpen()) {
      <ul class="cs__menu" role="listbox" @menuIn>
        @for (opt of options(); track opt.value; let i = $index) {
        <li
          role="option"
          class="cs__option"
          [class.cs__option--selected]="opt.value === value()"
          [class.cs__option--active]="highlightedIndex() === i"
          [attr.aria-selected]="opt.value === value()"
          (mouseenter)="highlightedIndex.set(i)"
          (click)="select(opt)">

          @if (opt.icon || leadingIcon()) {
          <span class="cs__opt-icon material-icons" aria-hidden="true">{{ opt.icon || leadingIcon() }}</span>
          }

          <span class="cs__opt-copy">
            <span class="cs__opt-label">{{ opt.label }}</span>
            @if (opt.subtitle) {
            <span class="cs__opt-sub">{{ opt.subtitle }}</span>
            }
          </span>

          @if (opt.badge) {
          <span class="cs__opt-badge">{{ opt.badge }}</span>
          }

          @if (opt.value === value()) {
          <span class="cs__check material-icons" aria-hidden="true">check</span>
          }
        </li>
        } @empty {
        <li class="cs__empty">{{ emptyText() }}</li>
        }
      </ul>
      }
    </div>
  `,
  styleUrls: ['./custom-select.component.scss'],
})
export class CustomSelectComponent<T = string> {
  private readonly hostRef = inject(ElementRef<HTMLElement>);

  readonly options     = input<SelectOption<T>[]>([]);
  readonly value       = input<T | null>(null);
  readonly placeholder = input('Select an option');
  readonly emptyText   = input('No options available');
  readonly leadingIcon = input<string | null>(null);
  readonly disabled    = input(false);

  readonly valueChange = output<T>();

  readonly isOpen           = signal(false);
  readonly highlightedIndex = signal(-1);

  readonly selectedOption = computed(() =>
    this.options().find(o => o.value === this.value()) ?? null
  );

  readonly activeIcon = computed(() =>
    this.selectedOption()?.icon ?? this.leadingIcon()
  );

  toggle(): void {
    if (this.disabled()) return;
    if (this.isOpen()) {
      this.close();
      return;
    }
    const idx = this.options().findIndex(o => o.value === this.value());
    this.highlightedIndex.set(idx >= 0 ? idx : 0);
    this.isOpen.set(true);
  }

  close(): void {
    this.isOpen.set(false);
    this.highlightedIndex.set(-1);
  }

  select(opt: SelectOption<T>): void {
    this.valueChange.emit(opt.value);
    this.close();
  }

  onTriggerKeydown(event: KeyboardEvent): void {
    const list = this.options();
    if (!list.length) return;

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!this.isOpen()) {
        this.toggle();
      } else {
        this.highlightedIndex.update(i => (i + 1) % list.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!this.isOpen()) {
        this.toggle();
      } else {
        this.highlightedIndex.update(i => (i <= 0 ? list.length - 1 : i - 1));
      }
    } else if (event.key === 'Enter' || event.key === ' ') {
      if (this.isOpen()) {
        event.preventDefault();
        const item = list[this.highlightedIndex()];
        if (item) this.select(item);
      }
    } else if (event.key === 'Escape' && this.isOpen()) {
      event.preventDefault();
      this.close();
    }
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (this.isOpen() && !this.hostRef.nativeElement.contains(event.target as Node)) {
      this.close();
    }
  }
}
