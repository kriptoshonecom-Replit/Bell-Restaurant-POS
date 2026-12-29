export type ThemeSurface = 'pos' | 'web' | 'kds' | 'office';

const keys: Record<ThemeSurface, string> = {
  pos: 'bell-theme-pos',
  web: 'bell-theme-web',
  kds: 'bell-theme-kds',
  office: 'bell-theme-office',
};

export function readSurfaceTheme(surface: ThemeSurface): boolean {
  const saved = localStorage.getItem(keys[surface]);
  if (saved === 'dark') return true;
  if (saved === 'light') return false;
  // Preserve a user's existing preference once while initializing each surface.
  return localStorage.getItem('bell-theme') !== 'light';
}

export function saveSurfaceTheme(surface: ThemeSurface, isDark: boolean): void {
  localStorage.setItem(keys[surface], isDark ? 'dark' : 'light');
}

export function applySurfaceTheme(isDark: boolean): void {
  document.documentElement.classList.toggle('dark', isDark);
}
