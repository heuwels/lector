import type { MetadataRoute } from 'next';
import en from '@/i18n/messages/en';

// A browser reads the manifest one time, when the app installs. It has no
// interface language, so the manifest carries the English text.

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: en.metadata.title,
    short_name: en.metadata.title,
    description: en.metadata.manifestDescription,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#f3eee3',
    theme_color: '#b45309',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      {
        src: '/icons/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
