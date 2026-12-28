import type { Metadata, Viewport } from 'next';
import { cookies, headers } from 'next/headers';
import { Providers } from '@/components/providers';
import { PWARegistration } from '@/components/pwa';
import { PREFERENCES_KEY } from '@/lib/display-preferences';
import './globals.css';
import './print.css';
export const metadata: Metadata = {
  title: { default: 'Ustaxona: servis markazi boshqaruvi', template: '%s · Ustaxona' },
  description:
    'Qabul qiling. Tuzating. Topshiring. Servis markazingiz uchun sodda va tezkor boshqaruv tizimi.',
  manifest: '/manifest.json?v=ustaxona-2',
  applicationName: 'Ustaxona',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Ustaxona' },
  icons: {
    icon: '/icons/icon.svg?v=ustaxona-2',
    apple: '/icons/apple-touch-icon.png?v=ustaxona-2',
  },
  robots: { index: false, follow: false },
  // Repair order numbers and serial numbers must never turn into phone links.
  formatDetection: { telephone: false, email: false, address: false },
  other: { 'mobile-web-app-capable': 'yes' },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Draw under the notch when installed; the stylesheet adds the safe-area
  // padding only in standalone mode.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f8f5' },
    { media: '(prefers-color-scheme: dark)', color: '#121512' },
  ],
  colorScheme: 'light dark',
  interactiveWidget: 'resizes-content',
};
// Faqat konstantalar: foydalanuvchi ma’lumoti bu skriptga kiritilmaydi.
const THEME_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem(${JSON.stringify(PREFERENCES_KEY)})||'{}');var t=p.theme;var d=t==='dark'||(t!=='light'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.dataset.theme=d?'dark':'light';}catch(e){}})();`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // The middleware issues a per-request CSP nonce (`x-nonce`); this bootstrap
  // must carry it or production CSP blocks it as an inline script. Without
  // the middleware (static export/preview) the script runs nonce-less in dev.
  const nonce = (await headers()).get('x-nonce') ?? undefined;
  const cookie = (await cookies()).get('xolt_locale')?.value;
  const locale = cookie === 'cyrl' || cookie === 'ru' ? cookie : 'latn';
  return (
    // data-theme hujjat yuklanishidan oldin skript bilan qo‘yiladi: React farqini e’tiborsiz qoldiradi.
    <html
      lang={locale === 'cyrl' ? 'uz-Cyrl' : locale === 'ru' ? 'ru' : 'uz'}
      suppressHydrationWarning
    >
      <head>
        {/* Mavzu sahifa chizilishidan oldin qo‘yiladi: qorong‘i rejimda oq chaqnash bo‘lmasin. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers initialLocale={locale}>
          {children}
          <PWARegistration />
        </Providers>
      </body>
    </html>
  );
}
