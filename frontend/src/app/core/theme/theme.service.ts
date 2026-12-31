import {
  Injectable,
  signal,
  effect,
  computed,
  inject,
  PLATFORM_ID,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import { getMimasTheme } from '@mimas-ui/angular';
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
    id: 'prepai-emerald',
    name: 'PrepAI Obsidian Emerald',
    tokens: {
      background: '#F8FAF9',
      surface: '#FFFFFF',
      'surface-alt': '#EFF7F3',
      'text-primary': '#111D18',
      'text-secondary': '#374B43',
      'text-muted': '#5F756C',
      primary: '#16A34A',
      accent: '#059669',
      'brand-6': '#16A34A',
      'primary-glow': 'rgba(22, 163, 74, 0.16)',
      border: '#D5E8DE',
      'border-light': '#E8F4EE',
      success: '#16A34A',
      warning: '#D97706',
      error: '#DC2626',
      'logo-primary': '#16A34A',
      'logo-secondary': '#059669',
      'logo-border': '#A7F3D0',
      'logo-border-hover': '#6EE7B7',
      'logo-shadow': 'rgba(22, 163, 74, 0.18)',
    },
    dark_tokens: {
      // Deep pine-charcoal surfaces with soft anti-glare off-white text (WCAG AAA without harsh #FFF glare)
      background: '#0B1210',
      surface: '#121C19',
      'surface-alt': '#182622',
      'text-primary': '#E2EBE8',
      'text-secondary': '#9EB3AC',
      'text-muted': '#70877F',
      primary: '#10B981',
      accent: '#34D399',
      'brand-6': '#10B981',
      'primary-glow': 'rgba(16, 185, 129, 0.22)',
      border: '#22352F',
      'border-light': '#1A2B26',
      success: '#34D399',
      warning: '#FBBF24',
      error: '#F87171',
      'logo-primary': '#10B981',
      'logo-secondary': '#34D399',
      'logo-border': 'rgba(52, 211, 153, 0.28)',
      'logo-border-hover': 'rgba(52, 211, 153, 0.52)',
      'logo-shadow': 'rgba(0, 0, 0, 0.55)',
    },
  },
];

const DEFAULT_THEME_ID = 'prepai-emerald';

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
    this.setDarkMode(!this.isDark());
  }

  /** Sets explicit Light/Dark mode and persists to localStorage as the single source of truth. */
  setDarkMode(dark: boolean): void {
    this.localStorageService.setItem(this.DARK_KEY, String(dark));
    this.isDark.set(dark);
  }

  private _applyTheme(id: string, dark: boolean): void {
    if (!isPlatformBrowser(this.platformId)) return;

    const resolvedId = this._resolveThemeId(id);
    const theme = this._registry.get(resolvedId);
    if (!theme) return;

    const tokens = dark ? (theme.dark_tokens ?? theme.tokens) : theme.tokens;

    const root = document.documentElement;
    const body = document.body;

    // Apply PrepAI + Mimas UI theme attributes and classes in lockstep
    root.setAttribute('data-theme', resolvedId);
    root.setAttribute('data-mode', dark ? 'dark' : 'light');
    root.setAttribute('data-mi-mode', dark ? 'dark' : 'light');
    root.classList.toggle('dark', dark);
    root.classList.toggle('light', !dark);

    body.classList.remove('light', 'dark');
    body.classList.add(dark ? 'dark' : 'light');

    // Apply PrepAI CSS variables
    Object.entries(tokens).forEach(([key, value]) => {
      root.style.setProperty(`--${key}`, value);
    });

    // Keep mobile Safari/Chrome browser status bar color synchronized with active Light/Dark mode
    const themeColorMeta = document.querySelector('meta[name="theme-color"]');
    if (themeColorMeta) {
      themeColorMeta.setAttribute('content', tokens['background'] || (dark ? '#0B1210' : '#F8FAF9'));
    }

    // Keep Mimas UI's global theme controller synchronized
    try {
      getMimasTheme().setMode(dark ? 'dark' : 'light');
    } catch { /* SSR / test fallback */ }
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
