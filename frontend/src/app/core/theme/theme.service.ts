import {
  Injectable,
  signal,
  effect,
  computed,
  inject,
  PLATFORM_ID,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { LocalStorageService } from 'src/app/shared/services/local-storage.service';

export interface ThemeDefinition {
  id: string;
  name: string;
  tokens: Record<string, string>;
  dark_tokens: Record<string, string>;
}

export interface ApiThemePayload {
  id: string;
  name: string;
  tokens: Record<string, string>;
  dark_tokens: Record<string, string>;
  darkTokens?: Record<string, string>;
}

const BUILT_IN_THEMES: ThemeDefinition[] = [
  {
    id: 'minimax',
    name: 'MiniMax',
    tokens: {
      background: '#FFFFFF',
      surface: '#FFFFFF',
      'surface-alt': '#F7F6FF',
      'text-primary': '#1A1523',
      'text-secondary': '#4A4558',
      'text-muted': '#9B97A8',
      primary: '#6C52E3',
      accent: '#6C52E3',
      'primary-glow': 'rgba(108, 82, 227, 0.16)',
      border: '#E8E5F0',
      'border-light': '#F0EEF8',
      success: '#16A34A',
      warning: '#D97706',
      error: '#DC2626',
      'logo-primary': '#6C52E3',
      'logo-secondary': '#F97066',
      'logo-border': '#D4CCFF',
      'logo-border-hover': '#A89AF7',
      'logo-shadow': 'rgba(108, 82, 227, 0.16)',
    },
    dark_tokens: {
      background: '#0D0B14',
      surface: '#16121F',
      'surface-alt': '#201A2E',
      'text-primary': '#EBE8F5',
      'text-secondary': '#B8B0D0',
      'text-muted': '#8E87A6',
      primary: '#9D89F5',
      accent: '#9D89F5',
      'primary-glow': 'rgba(157, 137, 245, 0.20)',
      border: '#2E2840',
      'border-light': '#241E35',
      success: '#22C55E',
      warning: '#F59E0B',
      error: '#EF4444',
      'logo-primary': '#9D89F5',
      'logo-secondary': '#FF8A7A',
      'logo-border': 'rgba(157, 137, 245, 0.30)',
      'logo-border-hover': 'rgba(157, 137, 245, 0.50)',
      'logo-shadow': 'rgba(0, 0, 0, 0.50)',
    },
  },
];

const DEFAULT_THEME_ID = 'minimax';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private readonly THEME_KEY = 'selected-theme-id';
  private readonly DARK_KEY = 'is-dark-mode';

  private platformId = inject(PLATFORM_ID);
  private localStorageService = inject(LocalStorageService);

  currentThemeId = signal<string>(
    this.localStorageService.getItem(this.THEME_KEY) || DEFAULT_THEME_ID
  );
  isDark = signal<boolean>(
    this.localStorageService.getItem(this.DARK_KEY) === 'true'
  );

  private _registry = new Map<string, ThemeDefinition>();

  constructor() {
    BUILT_IN_THEMES.forEach(t => this._registry.set(t.id, t));
    this._ensureValidThemeSelection();

    // Force initial apply so the HTML tag gets the correct data-attribute immediately
    if (isPlatformBrowser(this.platformId)) {
      this._applyTheme(this.currentThemeId(), this.isDark());
    }

    effect(() => {
      this._applyTheme(this.currentThemeId(), this.isDark());
    });
  }

  activeTheme = computed(() => this._registry.get(this.currentThemeId()));
  availableThemes = computed(() => Array.from(this._registry.values()));

  registerThemes(themes: ThemeDefinition[]): void {
    themes
      .map(theme => this._normalizeTheme(theme as unknown as ApiThemePayload))
      .forEach(t => {
        const existing = this._registry.get(t.id);
        this._registry.set(t.id, this._mergeTheme(existing, t));
      });
    this._ensureValidThemeSelection();
    this._applyTheme(this.currentThemeId(), this.isDark());
  }

  setThemeFromAPI(themes: ApiThemePayload[]): void {
    themes.forEach(t => {
      const normalized = this._normalizeTheme(t);
      const existing = this._registry.get(normalized.id);
      this._registry.set(normalized.id, this._mergeTheme(existing, normalized));
    });
    this._ensureValidThemeSelection();
    this._applyTheme(this.currentThemeId(), this.isDark());
  }

  setTheme(themeId: string): void {
    const resolvedId = this._resolveThemeId(themeId);
    this.localStorageService.setItem(this.THEME_KEY, resolvedId);
    this.currentThemeId.set(resolvedId);
  }

  toggleDarkMode(): void {
    const next = !this.isDark();
    this.localStorageService.setItem(this.DARK_KEY, String(next));
    this.isDark.set(next);
  }

  private _applyTheme(id: string, dark: boolean): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const resolvedId = this._resolveThemeId(id);
    const theme = this._registry.get(resolvedId);
    if (!theme) return;

    const tokens = dark ? (theme.dark_tokens ?? theme.tokens) : theme.tokens;

    const root = document.documentElement;
    const body = document.body;

    // ✅ Apply attribute
    root.setAttribute('data-theme', resolvedId);
    root.setAttribute('data-mode', dark ? 'dark' : 'light');

    // ✅ ALSO apply class (important for Angular repaint)
    body.classList.remove('light', 'dark');
    body.classList.add(dark ? 'dark' : 'light');

    // ✅ Apply variables
    Object.entries(tokens).forEach(([key, value]) => {
      root.style.setProperty(`--${key}`, value);
    });
  }

  private _resolveThemeId(id?: string | null): string {
    if (id && this._registry.has(id)) return id;
    return DEFAULT_THEME_ID;
  }

  private _ensureValidThemeSelection(): void {
    const resolved = this._resolveThemeId(this.currentThemeId());
    if (resolved === this.currentThemeId()) return;
    this.currentThemeId.set(resolved);
    this.localStorageService.setItem(this.THEME_KEY, resolved);
  }

  private _normalizeTheme(theme: ApiThemePayload): ThemeDefinition {
    return {
      id: theme.id,
      name: theme.name,
      tokens: theme.tokens ?? {},
      dark_tokens: theme.dark_tokens ?? theme.darkTokens ?? theme.tokens ?? {},
    };
  }

  private _mergeTheme(
    existing: ThemeDefinition | undefined,
    incoming: ThemeDefinition
  ): ThemeDefinition {
    if (!existing) return incoming;

    const hasIncomingDark =
      incoming.dark_tokens && Object.keys(incoming.dark_tokens).length > 0;

    return {
      id: incoming.id,
      name: incoming.name || existing.name,
      tokens:
        incoming.tokens && Object.keys(incoming.tokens).length > 0
          ? incoming.tokens
          : existing.tokens,
      dark_tokens: hasIncomingDark ? incoming.dark_tokens : existing.dark_tokens,
    };
  }
}
