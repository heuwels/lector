import { getFormatter } from '@/i18n';

export function formatDisplayDate(date: string): string {
  return getFormatter().dateTime(new Date(date), {
    month: 'short',
    day: 'numeric',
  });
}
