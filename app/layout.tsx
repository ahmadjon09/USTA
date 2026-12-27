import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import { Providers } from '@/components/providers';
import { PWARegistration } from '@/components/pwa';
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
  themeColor: '#f7f8f5',
  colorScheme: 'light',
  interactiveWidget: 'resizes-content',
};
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const cookie = (await cookies()).get('xolt_locale')?.value;
  const locale = cookie === 'cyrl' || cookie === 'ru' ? cookie : 'latn';
  return (
    <html lang={locale === 'cyrl' ? 'uz-Cyrl' : locale === 'ru' ? 'ru' : 'uz'}>
      <body>
        <Providers initialLocale={locale}>
          {children}
          <PWARegistration />
        </Providers>
      </body>
    </html>
  );
}
