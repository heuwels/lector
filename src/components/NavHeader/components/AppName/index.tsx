import Link from 'next/link';
import Image from 'next/image';
import { useTranslations } from '@/i18n';
import type { IAppNameProps } from './types';

export default function AppName({ hideName = false }: IAppNameProps) {
  const t = useTranslations('common');
  return (
    <Link href="/" className="flex items-center gap-2" title={t('appName')}>
      <Image src="/logo.svg" alt={t('appName')} width={28} height={28} className="rounded" />
      {!hideName && (
        <span
          data-testid="app-name-label"
          className="text-md font-extrabold tracking-tight text-foreground sm:text-lg"
        >
          {t('appName')}
        </span>
      )}
    </Link>
  );
}
