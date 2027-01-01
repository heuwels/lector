import { Button } from '@/components/ui/button';
import { getFormatter, useTranslations } from '@/i18n';
import { confirmDialog } from '@/lib/confirm';
import { ApiTokenMeta, createApiToken, getApiTokens, revokeApiToken } from '@/lib/data-layer';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import ConnectAssistant from './components/ConnectAssistant';

// The order of the scopes in the form. Each `labelKey` is a key of `settings.apiTokens.scopes`.
const SCOPES = [
  { value: '*', labelKey: 'fullAccess' },
  { value: 'collections:read', labelKey: 'collectionsRead' },
  { value: 'collections:write', labelKey: 'collectionsWrite' },
  { value: 'vocab:read', labelKey: 'vocabRead' },
  { value: 'vocab:write', labelKey: 'vocabWrite' },
  { value: 'stats:read', labelKey: 'statsRead' },
  { value: 'stats:write', labelKey: 'statsWrite' },
  { value: 'settings:read', labelKey: 'settingsRead' },
  { value: 'settings:write', labelKey: 'settingsWrite' },
  { value: 'data:export', labelKey: 'dataExport' },
  { value: 'data:import', labelKey: 'dataImport' },
  { value: 'chat:read', labelKey: 'chatRead' },
  { value: 'chat:write', labelKey: 'chatWrite' },
  // The Anki addon's token (#241) — its setup copy points here.
  { value: 'anki:read', labelKey: 'ankiRead' },
  { value: 'anki:write', labelKey: 'ankiWrite' },
] as const;

export default function APITokens() {
  const t = useTranslations('settings.apiTokens');
  const [apiTokens, setApiTokens] = useState<ApiTokenMeta[]>([]);
  const [showTokenForm, setShowTokenForm] = useState(false);
  const [newTokenName, setNewTokenName] = useState('');
  const [newTokenScopes, setNewTokenScopes] = useState<string[]>(['*']);
  const [createdToken, setCreatedToken] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);

  useEffect(() => {
    getApiTokens()
      .then(setApiTokens)
      .catch(() => {
        toast.error(t('fetchFailed'));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load the tokens one time, not again when the interface language changes
  }, []);

  const handleCopyTokenButtonPressed = () => {
    if (!createdToken) {
      return;
    }

    navigator.clipboard.writeText(createdToken);
    toast.success(t('copied'));
  };

  return (
    <section className="panel p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
        {!showTokenForm && !createdToken && (
          <Button
            onClick={() => {
              setShowTokenForm(true);
              setTokenError(null);
            }}
          >
            {t('generate')}
          </Button>
        )}
      </div>

      <p className="mb-4 text-sm text-muted-foreground">{t('description')}</p>

      {tokenError && (
        <div className="mb-4 rounded-md bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))] p-3 text-sm text-destructive">
          {tokenError}
        </div>
      )}

      {/* One-time token display */}
      {createdToken && (
        <div className="mb-4 rounded-md border border-[var(--gold-lip)] bg-[var(--gold-soft)] p-4">
          <p className="mb-2 text-sm font-medium text-[var(--gold-strong)]">{t('copyNow')}</p>
          <div className="mb-2 flex items-center gap-2">
            <code className="flex-1 rounded border border-[var(--gold-lip)] bg-muted px-3 py-2 font-mono text-sm break-all text-foreground select-all">
              {createdToken}
            </code>
            <Button onClick={handleCopyTokenButtonPressed}>{t('copy')}</Button>
          </div>
          <Button variant="outline" onClick={() => setCreatedToken(null)}>
            {t('saved')}
          </Button>
        </div>
      )}

      {/* Create token form */}
      {showTokenForm && (
        <div className="mb-4 rounded-md border border-border bg-muted p-4">
          <div className="mb-3">
            <label className="mb-1 block text-sm font-medium text-foreground">
              {t('nameLabel')}
            </label>
            <input
              type="text"
              value={newTokenName}
              onChange={(e) => setNewTokenName(e.target.value)}
              placeholder={t('namePlaceholder')}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>

          <div className="mb-3">
            <label className="mb-2 block text-sm font-medium text-foreground">
              {t('scopesLabel')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {SCOPES.map(({ value, labelKey }) => (
                <label
                  key={value}
                  className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors ${
                    newTokenScopes.includes(value)
                      ? 'border-primary bg-[var(--primary-soft)] text-primary'
                      : 'border-input bg-background text-foreground'
                  } ${
                    newTokenScopes.includes('*') && value !== '*'
                      ? 'cursor-not-allowed opacity-50'
                      : 'cursor-pointer hover:bg-accent'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={newTokenScopes.includes('*') || newTokenScopes.includes(value)}
                    disabled={newTokenScopes.includes('*') && value !== '*'}
                    onChange={(e) => {
                      if (value === '*') {
                        setNewTokenScopes(e.target.checked ? ['*'] : []);
                      } else {
                        setNewTokenScopes((prev) =>
                          e.target.checked
                            ? [...prev.filter((s) => s !== '*'), value]
                            : prev.filter((s) => s !== value),
                        );
                      }
                    }}
                    className="rounded"
                  />
                  {t(`scopes.${labelKey}`)}
                </label>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={async () => {
                if (!newTokenName.trim()) {
                  setTokenError(t('nameRequired'));
                  return;
                }
                if (newTokenScopes.length === 0) {
                  setTokenError(t('scopeRequired'));
                  return;
                }
                try {
                  setTokenError(null);
                  const result = await createApiToken({
                    name: newTokenName.trim(),
                    scopes: newTokenScopes,
                  });
                  setCreatedToken(result.token);
                  setShowTokenForm(false);
                  setNewTokenName('');
                  setNewTokenScopes(['*']);
                  const tokens = await getApiTokens();
                  setApiTokens(tokens);
                } catch (err) {
                  setTokenError(err instanceof Error ? err.message : t('createFailed'));
                }
              }}
              disabled={!newTokenName.trim() || newTokenScopes.length === 0}
              className="rounded-md bg-primary px-4 py-2 text-sm font-bold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {t('create')}
            </button>
            <button
              onClick={() => {
                setShowTokenForm(false);
                setNewTokenName('');
                setNewTokenScopes(['*']);
                setTokenError(null);
              }}
              className="rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      )}

      {/* Token list */}
      {apiTokens.length > 0 ? (
        <div className="space-y-2">
          {apiTokens.map((token) => (
            <div
              key={token.id}
              className="flex items-center justify-between rounded-md border border-border bg-muted px-4 py-3"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">{token.name}</span>
                  <div className="flex flex-wrap gap-1">
                    {(token.scopes.includes('*') ? [t('scopes.fullAccess')] : token.scopes).map(
                      (scope) => (
                        <span
                          key={scope}
                          className="rounded-full bg-[var(--primary-soft)] px-2 py-0.5 text-xs font-medium text-primary"
                        >
                          {scope}
                        </span>
                      ),
                    )}
                  </div>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {token.lastUsedAt
                    ? t('usedSummary', {
                        created: getFormatter().dateTime(new Date(token.createdAt), 'date'),
                        lastUsed: getFormatter().dateTime(new Date(token.lastUsedAt), 'date'),
                      })
                    : t('neverUsedSummary', {
                        created: getFormatter().dateTime(new Date(token.createdAt), 'date'),
                      })}
                </div>
              </div>
              <Button
                variant="destructive"
                onClick={async () => {
                  const accepted = await confirmDialog({
                    message: t('revokeConfirm', { name: token.name }),
                    confirmLabel: t('revoke'),
                  });
                  if (!accepted) return;
                  try {
                    await revokeApiToken(token.id);
                    setApiTokens((prev) => prev.filter((item) => item.id !== token.id));
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : t('revokeFailed'));
                  }
                }}
                className="ml-3"
              >
                {t('revoke')}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        !showTokenForm && <p className="text-sm text-muted-foreground">{t('empty')}</p>
      )}

      <ConnectAssistant token={createdToken} />
    </section>
  );
}
