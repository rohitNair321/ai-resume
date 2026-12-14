export interface ThemeConfig {
  id: string;
  label: string;
  hasEffects: boolean;
  effects?: ('snow' | 'fireworks' | 'neon')[];
}

export const THEME_NAME_MAP: Record<string, string> = {
  'theme-1': 'minimax',
  'theme-2': 'minimax',
  'theme-3': 'minimax',
  'theme-4': 'minimax',
  'theme-5': 'minimax',
  'theme-6': 'minimax'
};

export const THEMES: ThemeConfig[] = [
  { id: 'minimax', label: 'MiniMax', hasEffects: false }
];
