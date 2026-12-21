import { getTranslator } from '@/i18n/translator';

export function lookupAnnouncement({
  isOpen,
  word,
  isLoading,
  error,
  hasResult,
}: {
  isOpen: boolean;
  word: string;
  isLoading: boolean;
  error?: string | null;
  hasResult: boolean;
}): string {
  if (!isOpen || !word) return '';
  const t = getTranslator('reader.drawer.announcement');
  if (isLoading) return t('lookingUp', { word });
  if (error) return t('failed', { word, error });
  if (hasResult) return t('loaded', { word });
  return t('notFound', { word });
}
