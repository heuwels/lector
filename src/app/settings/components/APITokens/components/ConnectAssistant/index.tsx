import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { apiBase } from '@/lib/api-base';
import { useSyncExternalStore } from 'react';
import { toast } from 'sonner';
import { claudeCodeCommand, mcpConfigExample, mcpEndpointUrl } from './utils';

/** The API origin is fixed for the page's lifetime, so there is nothing to subscribe to. */
const noSubscription = () => () => {};

function CopyBlock({ label, value }: { label: string; value: string }) {
  const t = useTranslations('settings.apiTokens.connectAssistant');
  return (
    <div className="mb-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="text-sm font-medium text-foreground">{label}</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            navigator.clipboard.writeText(value);
            toast.success(t('copied', { label }));
          }}
        >
          {t('copy')}
        </Button>
      </div>
      <pre className="overflow-x-auto rounded border border-border bg-background px-3 py-2 font-mono text-xs whitespace-pre text-foreground">
        {value}
      </pre>
    </div>
  );
}

/** How to point an MCP client at this Lector. `token` fills the examples while it is on screen. */
export default function ConnectAssistant({ token }: { token: string | null }) {
  const t = useTranslations('settings.apiTokens.connectAssistant');
  const endpoint = useSyncExternalStore(
    noSubscription,
    () => mcpEndpointUrl(apiBase(), window.location.origin),
    () => '',
  );

  if (!endpoint) return null;

  return (
    <div className="mt-6 border-t border-border pt-4" data-testid="connect-assistant">
      <h3 className="mb-2 text-base font-semibold text-foreground">{t('heading')}</h3>
      <p className="mb-2 text-sm text-muted-foreground">{t('description')}</p>
      <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
        <li>{t('stepToken')}</li>
        <li>{t('stepEndpoint')}</li>
        <li>{t('stepAsk')}</li>
      </ol>
      <CopyBlock label={t('endpointLabel')} value={endpoint} />
      <CopyBlock label={t('configLabel')} value={mcpConfigExample(endpoint, token)} />
      <CopyBlock label={t('commandLabel')} value={claudeCodeCommand(endpoint, token)} />
    </div>
  );
}
