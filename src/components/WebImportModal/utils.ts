import type { ExtractedArticle } from './types';
import { apiFetch } from '@/lib/api-base';
import { getTranslator } from '@/i18n/translator';

export type ExtractResult = { ok: true; data: ExtractedArticle } | { ok: false; message: string };

export async function extractArticle(url: string): Promise<ExtractResult> {
  try {
    const response = await apiFetch('/api/extract-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });

    const data = await response.json();

    if (!response.ok) {
      return {
        ok: false,
        message: data.error || getTranslator('library.webImport')('extractFailed'),
      };
    }

    return { ok: true, data };
  } catch (error) {
    console.error('Error extracting URL:', error);
    return { ok: false, message: getTranslator('library.webImport')('networkError') };
  }
}
