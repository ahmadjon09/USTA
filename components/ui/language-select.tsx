'use client';

import { Globe2 } from 'lucide-react';
import { useI18n } from '@/components/providers';
import type { Locale } from '@/lib/types';
import { CustomSelect, type CustomSelectOption } from './custom-select';

const OPTIONS: CustomSelectOption<Locale>[] = [
  { value: 'latn', label: 'O‘zbekcha (lotin)', shortLabel: 'O‘zbekcha' },
  { value: 'cyrl', label: 'Ўзбекча (кирилл)', shortLabel: 'Ўзбекча' },
  { value: 'ru', label: 'Русский', shortLabel: 'Русский' },
];

/** Language selector built on the shared accessible CustomSelect component. */
export function LanguageSelect({
  variant = 'topbar',
  className = '',
}: {
  variant?: 'topbar' | 'login' | 'compact';
  className?: string;
}) {
  const { t, locale, setLocale } = useI18n();

  return (
    <CustomSelect<Locale>
      value={locale}
      options={OPTIONS}
      onChange={setLocale}
      ariaLabel={t('language')}
      icon={<Globe2 size={15} aria-hidden />}
      variant={variant}
      className={className}
      testId="language-select"
    />
  );
}
