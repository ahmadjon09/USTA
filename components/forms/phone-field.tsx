'use client';
import { useId, useState } from 'react';
import PhoneInput, {
  getCountries,
  getCountryCallingCode,
  isValidPhoneNumber,
  parsePhoneNumber,
  type Country,
  type Value,
} from 'react-phone-number-input';
import { Phone } from 'lucide-react';
import 'react-phone-number-input/style.css';
import { cn } from '@/lib/utils';
import { useI18n } from '../providers';

export { isValidPhoneNumber };

/**
 * The library's default flag icons are `<img>` tags pointing at a third-party
 * host, which the app's CSP correctly blocks and which would not work offline.
 * A compact ISO country badge keeps the selector useful without any network
 * request, extra bundle weight, or weakened security policy.
 */
const countryBadges = Object.fromEntries(
  getCountries().map((country) => [
    country,
    () => <span className="phone-country-badge">{country}</span>,
  ]),
) as Record<Country, () => React.JSX.Element>;

/**
 * Single phone-number control used by every form.
 *
 * `react-phone-number-input` owns the country selector, the +998 prefix and the
 * national-number formatting. The value we expose is always E.164
 * (`+998901234567`) or an empty string, which is exactly what the API validates.
 */
export function PhoneField({
  value,
  onChange,
  placeholder,
  autoComplete = 'tel',
  autoFocus = false,
  required = false,
  disabled = false,
  name,
  id,
  className,
  invalid = false,
  suggestions = [],
  ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  autoFocus?: boolean;
  required?: boolean;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
  invalid?: boolean;
  /** Previously used numbers; clicking one fills the field instead of typing. */
  suggestions?: string[];
  /** Tashqi label bo‘lmasa ekran o‘qish dasturi uchun nom. */
  ariaLabel?: string;
  /** `Field` tomonidan uzatiladi: xato holati va xato matni ichki inputga bog‘lanadi. */
  'aria-invalid'?: boolean | 'true';
  'aria-describedby'?: string;
}) {
  const generatedId = useId(),
    inputId = id ?? generatedId,
    { t } = useI18n(),
    [open, setOpen] = useState(false),
    [country, setCountry] = useState<Country>('UZ');

  /**
   * The country code is not editable, so a number typed or pasted with its own
   * international prefix (`+998 90 ...`) reaches us as `+998998 90 ...`.
   * Accept that input by removing the duplicated prefix, but only when the
   * repaired number is the one that validates.
   */
  const emit = (next: Value | undefined) => {
    if (!next) {
      onChange('');
      setOpen(false);
      return;
    }
    const digits = next.replace(/\D/g, ''),
      code = getCountryCallingCode(country);
    const repaired = digits.startsWith(code + code)
      ? '+' + code + digits.slice(code.length * 2)
      : next;
    onChange(!isValidPhoneNumber(next) && isValidPhoneNumber(repaired) ? repaired : next);
    setOpen(false);
  };
  // Only offer previous numbers once the user has typed a few digits, so the
  // list never covers the field while an empty form is being filled in.
  const typed = value.replace(/\D/g, '').length >= 5;
  const items = typed ? suggestions.filter((phone) => phone !== value).slice(0, 5) : [];
  /**
   * Pasting a full number (`+998 93 ...`) is a common desktop flow and the
   * library's masked caret only consumes part of a bulk insertion, so paste is
   * parsed here instead and the parsed E.164 value is set directly.
   */
  const paste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    const text = event.clipboardData?.getData('text') ?? '';
    if (text.replace(/\D/g, '').length < 7) return;
    const parsed = parsePhoneNumber(text, country);
    if (!parsed) return;
    event.preventDefault();
    onChange(parsed.number);
    setOpen(false);
  };
  return (
    <div
      className={cn(
        'phone-field',
        (invalid || ariaInvalid) && 'phone-field-invalid',
        className,
      )}
      onPasteCapture={paste}
    >
      <PhoneInput
        id={inputId}
        name={name}
        value={(value || undefined) as Value | undefined}
        onChange={emit}
        country={country}
        onCountryChange={(next) => setCountry(next ?? 'UZ')}
        defaultCountry="UZ"
        international
        countryCallingCodeEditable={false}
        placeholder={placeholder ?? '+998 90 123 45 67'}
        aria-label={ariaLabel ?? t('phone')}
        aria-invalid={ariaInvalid ? true : undefined}
        aria-describedby={ariaDescribedBy}
        autoComplete={autoComplete}
        autoFocus={autoFocus}
        required={required}
        disabled={disabled}
        smartCaret
        focusInputOnCountrySelection
        flags={countryBadges}
        countrySelectProps={{ 'aria-label': t('phone') }}
        onFocus={() => items.length > 0 && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
      />
      {open && items.length > 0 && (
        <div className="autocomplete-menu phone-suggestions" role="listbox" aria-label={t('phone')}>
          {items.map((phone) => (
            <button
              key={phone}
              type="button"
              role="option"
              aria-selected={false}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange(phone);
                setOpen(false);
              }}
            >
              <span className="autocomplete-icon">
                <Phone size={14} />
              </span>
              <span>{phone}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// `Field` bu komponentni yerli boshqaruv sifatida bog‘laydi (label, aria-invalid, aria-describedby).
PhoneField.nativeControl = true;
