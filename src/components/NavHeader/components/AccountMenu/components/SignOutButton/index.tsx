import { cn } from '@/lib/utils';
import { LogOut } from 'lucide-react';
import { useTranslations } from '@/i18n';
import { ISignOutButtonProps } from './types';

export default function SignOutButton({ disabled, onClick, compact = false }: ISignOutButtonProps) {
  const t = useTranslations('nav.account');
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={t('signOut')}
      data-testid="account-sign-out"
      className={cn(
        'rounded-lg p-2 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
        !compact ? 'shrink-0' : '',
      )}
    >
      <LogOut className="h-4 w-4" />
    </button>
  );
}
