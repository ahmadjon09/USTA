'use client';

import { Monitor, Moon, Sun } from 'lucide-react';
import { useI18n, usePreferences } from '@/components/providers';
import { nextTheme, type DisplayPreferences } from '@/lib/display-preferences';

const ICON = { system: Monitor, light: Sun, dark: Moon } as const;

/** Mavzuni bir tugma bilan almashtiradi. Tanlov sozlamalarda ham saqlanadi. */
export function ThemeSwitch({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const { preferences, updatePreferences } = usePreferences();
  const theme = preferences.theme;
  const Icon = ICON[theme];
  const label = `${t('theme')}: ${t(
    theme === 'system' ? 'themeSystem' : theme === 'light' ? 'themeLight' : 'themeDark',
  )}`;
  return (
    <button
      type="button"
      className={`icon-button theme-switch ${className}`.trim()}
      aria-label={label}
      title={label}
      data-testid="theme-switch"
      data-theme-choice={theme}
      onClick={() => updatePreferences({ theme: nextTheme(theme) })}
    >
      <Icon size={17} aria-hidden="true" />
    </button>
  );
}
