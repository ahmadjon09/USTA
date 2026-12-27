import { DEFAULT_QR_PAGE_SETTINGS, type DeviceKind, type Locale } from './types';
import { DEFAULT_PREFERENCES, type DisplayPreferences } from './display-preferences';
import { translate } from './i18n';
import { normalizeSearch } from './search-normalize';
export function cn(...classes: (string | undefined | false | null)[]) {
  return classes.filter(Boolean).join(' ');
}
export function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((x) => x[0])
    .join('')
    .toUpperCase();
}
export function formatPhone(input: string) {
  const d = input.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('998'))
    return `+998 ${d.slice(3, 5)} ${d.slice(5, 8)} ${d.slice(8, 10)} ${d.slice(10, 12)}`;
  return input;
}
export function normalizePhone(input: string) {
  let digits = input.replace(/[^0-9]/g, '');
  if (digits.length === 9) digits = '998' + digits;
  return '+' + digits;
}
export function formatTime(value: string, preferences: DisplayPreferences = DEFAULT_PREFERENCES) {
  const d = new Date(new Date(value).getTime() + 5 * 3600000);
  if (Number.isNaN(d.getTime())) return translate(preferences.locale, 'notAvailable');
  const hour = d.getUTCHours();
  const shownHour = preferences.timeFormat === '12h' ? hour % 12 || 12 : hour;
  return `${String(shownHour).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}${preferences.showSeconds ? ':' + String(d.getUTCSeconds()).padStart(2, '0') : ''}${preferences.timeFormat === '12h' ? (hour >= 12 ? ' PM' : ' AM') : ''}`;
}
export function formatDate(
  value: string,
  locale: Locale = 'latn',
  time = false,
  preferences: DisplayPreferences = DEFAULT_PREFERENCES,
) {
  // All pages use the same deterministic formatter; no browser-specific uz ICU data.
  const d = new Date(new Date(value).getTime() + 5 * 3600000);
  if (Number.isNaN(d.getTime())) return translate(locale, 'notAvailable');
  const months =
    locale === 'cyrl' || locale === 'ru'
      ? ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек']
      : ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const year = String(d.getUTCFullYear());
  const text = {
    'dd.MM.yyyy': `${day}.${month}.${year}`,
    'dd/MM/yyyy': `${day}/${month}/${year}`,
    'yyyy-MM-dd': `${year}-${month}-${day}`,
    'dd MMM yyyy': `${day} ${months[d.getUTCMonth()]} ${year}`,
    'dd-MMM': `${day}-${months[d.getUTCMonth()]}`,
  }[preferences.dateFormat];
  return text + (time ? ', ' + formatTime(value, preferences) : '');
}
export function weekDay(value: string, locale: Locale = 'latn') {
  const d = new Date(new Date(value).getTime() + 5 * 3600000);
  const labels =
    locale === 'ru'
      ? ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб']
      : locale === 'cyrl'
        ? ['Якш', 'Душ', 'Сеш', 'Чор', 'Пай', 'Жум', 'Шан']
        : ['Yak', 'Dush', 'Sesh', 'Chor', 'Pay', 'Jum', 'Shan'];
  return labels[d.getUTCDay()];
}
export function formatDuration(
  fromIso: string | null | undefined,
  toIso: string | null | undefined,
  t: (key: string) => string,
): string | null {
  if (!fromIso || !toIso) return null;
  const from = new Date(fromIso).getTime();
  const to = new Date(toIso).getTime();
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  const diffMs = Math.max(0, to - from);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return t('lessThanMinute');
  if (totalMinutes < 60) return `${totalMinutes} ${t('minutesShort')}`;
  const totalHours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (totalHours < 24) {
    return remMinutes > 0
      ? `${totalHours} ${t('hoursShort')} ${remMinutes} ${t('minutesShort')}`
      : `${totalHours} ${t('hoursShort')}`;
  }
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  return remHours > 0
    ? `${days} ${t('daysShort')} ${remHours} ${t('hoursShort')}`
    : `${days} ${t('daysShort')}`;
}
export function inferKind(name: string): DeviceKind {
  // Normalize first: the device name may be typed in Cyrillic ("Принтер").
  const value = normalizeSearch(name);
  if (/iphone|samsung|redmi|telefon|telephone|phone|galaxy|poco|xiaomi|planshet/.test(value))
    return 'phone';
  if (/macbook|lenovo|notebook|noutbuk|asus|acer|dell|hp.*book/.test(value)) return 'laptop';
  if (/print|canon|epson|laserjet|pantum/.test(value)) return 'printer';
  if (/monitor|display|televizor|lg.*tv|artel.*(?:ah|tv)/.test(value)) return 'monitor';
  if (/bosch|dyson|sovut|artel|konditsioner|delonghi/.test(value)) return 'appliance';
  return 'other';
}
/**
 * Intake fields that may be left empty. Labels and the device card always show
 * a printable placeholder instead of a blank line.
 */
export const FALLBACK_SERIAL_NUMBER = 'xxxxxxxx';
export const FALLBACK_OWNER_NAME = '####';
export function fallbackSerialNumber(value: string | null | undefined) {
  return value?.trim() || FALLBACK_SERIAL_NUMBER;
}
export function fallbackOwnerName(value: string | null | undefined) {
  return value?.trim() || FALLBACK_OWNER_NAME;
}
/**
 * The three stage dates that follow from a status change.
 *
 * The database keeps one date column per outcome of the repair stage and
 * enforces it with a CHECK constraint (see migration 0011): `ready` stamps
 * `repairedAt`, `unrepaired` stamps `unrepairedAt`, reopening the device clears
 * both, and handing it over keeps whichever outcome was recorded. A direct
 * repairing -> returned jump still closes the stage as fixed, so the constraint
 * can never be violated by an old client.
 *
 * Both repositories share this function: the demo store and D1 must answer with
 * the same dates for the same transition.
 */
export function repairStageDates(
  status: import('./types').EquipmentStatus,
  current: { repairedAt: string | null; unrepairedAt: string | null; returnedAt: string | null },
  now: string,
) {
  const repairedAt =
      status === 'ready'
        ? (current.repairedAt ?? now)
        : status === 'returned'
          ? (current.repairedAt ?? (current.unrepairedAt ? null : now))
          : null,
    unrepairedAt =
      status === 'unrepaired'
        ? (current.unrepairedAt ?? now)
        : status === 'returned'
          ? current.unrepairedAt
          : null,
    returnedAt = status === 'returned' ? (current.returnedAt ?? now) : null;
  return { repairedAt, unrepairedAt, returnedAt };
}
export function publicRecord(
  e: import('./types').Equipment,
  workspaceName: string,
): import('./types').PublicEquipment {
  return {
    qrSettings: { ...DEFAULT_QR_PAGE_SETTINGS },
    shortId: e.shortId,
    orderNumber: e.orderNumber,
    name: e.name,
    status: e.status,
    breakdownAt: e.breakdownAt,
    createdAt: e.createdAt,
    repairedAt: e.repairedAt,
    unrepairedAt: e.unrepairedAt,
    returnedAt: e.returnedAt,
    workspaceName,
    photoUrl: null,
    // The customer sees who accepted the device: name, avatar and phone.
    acceptedBy: e.createdByName
      ? {
          fullName: e.createdByName,
          phone: e.createdByPhone ?? '',
          avatarUrl: e.createdByAvatarUrl ?? null,
        }
      : null,
  };
}
