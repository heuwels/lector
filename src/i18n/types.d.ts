import type { formats } from './formats';
import type { Messages } from './messages';

declare module 'use-intl' {
  interface AppConfig {
    Messages: Messages;
    Formats: typeof formats;
  }
}
