import type { Metadata } from 'next';
import { Nunito, Literata } from 'next/font/google';
import Script from 'next/script';
import { Toaster } from 'sonner';
import Analytics from '@/components/Analytics';
import AuthGuard from '@/components/AuthGuard';
import BillingGuard from '@/components/BillingGuard';
import ChatWidget from '@/components/ChatWidget';
import ConfirmDialogHost from '@/components/ConfirmDialog';
import OfflineSync from '@/components/OfflineSync';
import ServiceWorker from '@/components/ServiceWorker';
import SetupGuard from '@/components/SetupGuard';
import TimeZoneSync from '@/components/TimeZoneSync';
import WhatsNew from '@/components/WhatsNew';
import './globals.css';
import { readerFontVariables } from './reader-font-faces';
import NavHeader from '@/components/NavHeader';
import I18nProvider from '@/i18n/provider';
import en from '@/i18n/messages/en';

// Nunito is the UI/chrome font; Literata stays the reading body (issue #147 §2.1).
// Script subsets beyond Latin are #289 Phase 1.1: Literata ships Cyrillic and
// Greek incl. polytonic (greek-ext), so ru/grc reading is a config flag — the
// files are served per-subset with unicode-range, so browsers only fetch the
// slices a page actually uses. Nunito has no Greek; UI chrome is English, so
// cyrillic alone covers the odd target-language string in the chrome.
const nunito = Nunito({
  variable: '--font-nunito',
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '600', '700', '800'],
});

const literata = Literata({
  variable: '--font-literata',
  subsets: ['latin', 'latin-ext', 'cyrillic', 'greek', 'greek-ext'],
});

// Code that runs before paint, not interface text.
const THEME_INIT_SCRIPT = `(function(){if(!localStorage.getItem('lector-migrated')){var m={'afrikaans-reader-api-key':'lector-api-key','afrikaans-reader-google-api-key':'lector-google-api-key','afrikaans-reader-anki-deck':'lector-anki-deck','afrikaans-reader-anki-cloze-deck':'lector-anki-cloze-deck','afrikaans-reader-card-type':'lector-card-type','afrikaans-reader-tts-speed':'lector-tts-speed','afrikaans-reader-theme':'lector-theme','afrikaans-reader-tts-voice':'lector-tts-voice','afrikaans-reader-tts-mode':'lector-tts-mode'};for(var k in m){var v=localStorage.getItem(k);if(v!==null){localStorage.setItem(m[k],v);localStorage.removeItem(k)}}localStorage.setItem('lector-migrated','1')}var t=localStorage.getItem('theme')||'system';var d=t==='dark'||(t==='system'&&window.matchMedia('(prefers-color-scheme:dark)').matches);if(d)document.documentElement.classList.add('dark');if(navigator.userAgent.indexOf(' LectorNative/')>=0)document.documentElement.dataset.shell='native'})()`;

// The static HTML carries the English text. I18nProvider changes the title and
// the description on the client when the interface language is not English.
export const metadata: Metadata = {
  title: en.metadata.title,
  description: en.metadata.description,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" dir="ltr" suppressHydrationWarning>
      <head>
        {/* Runtime browser config: docker-entrypoint.sh writes /__env.js from
            the container's env (API_URL, LECTOR_MODE); the client reads it as
            window.__ENV__ (src/lib/api-base.ts). NEXT_PUBLIC_* can't carry
            these — it bakes at build, so it can't be set per-deployment on a
            prebuilt image. beforeInteractive so it's set before any fetch. */}
        <Script id="lector-env" src="/__env.js" strategy="beforeInteractive" />
        {/* Runs before paint to migrate legacy localStorage keys and apply the
            saved theme, preventing a flash of the wrong colour scheme. Uses
            next/script (beforeInteractive) rather than a raw <script> so React
            19 doesn't warn about a script tag inside the component tree. */}
        <Script id="lector-theme-init" strategy="beforeInteractive">
          {THEME_INIT_SCRIPT}
        </Script>
        <Analytics />
      </head>

      <body
        className={`${nunito.variable} ${literata.variable} ${readerFontVariables} flex min-h-screen flex-col bg-background font-sans text-foreground antialiased sm:flex-row`}
      >
        <I18nProvider>
          <NavHeader />

          <div className="min-w-0 flex-1">
            {/* AuthGuard outside SetupGuard: in cloud mode the session must
              resolve before SetupGuard's settings probe (which would 401
              unauthenticated). Selfhost passes straight through (#218).
              BillingGuard between them (#224): session first, then the
              subscription check, and only then anything that fires gated
              API calls. */}
            <AuthGuard>
              <BillingGuard>
                <SetupGuard>
                  <OfflineSync />
                  <TimeZoneSync />
                  <WhatsNew />
                  {children}
                </SetupGuard>
              </BillingGuard>
            </AuthGuard>
          </div>
          <ChatWidget />
          <ConfirmDialogHost />
          <ServiceWorker />
          {/* Spacer for mobile bottom nav — invisible on sm+ */}
          <div data-mobile-nav-spacer className="h-16 sm:hidden print:hidden" aria-hidden="true" />
          {/* Move Sonner's focus hotkey off its Alt+T default — Alt+T toggles the
            translation on the Practice page. */}
          <Toaster theme="system" duration={5000} hotkey={['altKey', 'KeyN']} />
        </I18nProvider>
      </body>
    </html>
  );
}
