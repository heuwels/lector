import { ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useTranslations } from '@/i18n';

export default function SidebarCollapseButton({
  collapsed,
  onToggle,
}: {
  collapsed: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations('nav.sidebar');
  const label = collapsed ? t('expand') : t('collapse');
  const Icon = collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <button
      type="button"
      data-testid="sidebar-collapse"
      aria-label={label}
      title={label}
      aria-expanded={!collapsed}
      onClick={onToggle}
      className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      <Icon size={16} />
    </button>
  );
}
