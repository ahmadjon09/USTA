import { PREFERENCES_KEY, resolveTheme, type DisplayPreferences } from '@/lib/display-preferences';

// Mavzu: asosiy ilovadagi sozlama bilan bir xil kalit (bir xil origin).
function savedTheme(): DisplayPreferences['theme'] {
  try {
    const value = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? '{}') as { theme?: string };
    return value.theme === 'light' || value.theme === 'dark' ? value.theme : 'system';
  } catch {
    return 'system';
  }
}

/** Mavzuni qo‘yadi va tizim mavzusi o‘zgarsa moslashadi (tanlov “tizim” bo‘lsa). */
export function applyTopicsTheme() {
  const media = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    document.documentElement.dataset.theme = resolveTheme(savedTheme(), media.matches);
  };
  apply();
  media.addEventListener('change', apply);
}
