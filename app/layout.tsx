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
  manifest: '/manifest.json?v=ustaxona',
  applicationName: 'Ustaxona',
  appleWebApp: { capable: true, statusBarStyle: 'default', title: 'Ustaxona' },
  icons: { icon: '/icons/icon.svg?v=ustaxona', apple: '/icons/apple-touch-icon.png?v=ustaxona' },
  robots: { index: false, follow: false },
};
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#f7f8f5',
  colorScheme: 'light',
};
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = (await cookies()).get('xolt_locale')?.value === 'cyrl' ? 'cyrl' : 'latn';
  return (
    <html lang={locale === 'cyrl' ? 'uz-Cyrl' : 'uz'}>
      <body>
        <Providers initialLocale={locale}>
          {children}
          <PWARegistration />
        </Providers>
      </body>
    </html>
  );
}
