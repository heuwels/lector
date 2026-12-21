import type { Formats } from 'use-intl';

/** Named formats for `useFormatter()` and for ICU arguments such as `{count, number, compact}`. */
export const formats = {
  number: {
    compact: { notation: 'compact', maximumFractionDigits: 1 },
    percent: { style: 'percent', maximumFractionDigits: 0 },
  },
  dateTime: {
    date: { day: 'numeric', month: 'short', year: 'numeric' },
    dateTime: {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    },
  },
} satisfies Formats;
