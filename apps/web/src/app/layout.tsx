import type { Metadata } from 'next';
import { Bricolage_Grotesque, Instrument_Sans, TikTok_Sans } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import './globals.css';

const display = Bricolage_Grotesque({ subsets: ['latin'], variable: '--font-bricolage', display: 'swap' });
const sans = Instrument_Sans({ subsets: ['latin'], variable: '--font-instrument', display: 'swap' });
/** The text on post slides (editor font `tiktok`); the server renderer loads the same TTFs. */
const tiktok = TikTok_Sans({ subsets: ['latin', 'latin-ext'], weight: ['500', '600', '700', '800'], variable: '--font-tiktok', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Ellie.ai', template: '%s · Ellie.ai' },
  description: 'Product images for TikTok Shop, made from your own product photos.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${tiktok.variable}`}>
      <body className="min-h-dvh">
        <NextIntlClientProvider>{children}</NextIntlClientProvider>
      </body>
    </html>
  );
}
