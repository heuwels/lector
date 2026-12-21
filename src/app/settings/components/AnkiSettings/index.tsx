import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import { getDeckNames, isAnkiConnected, refreshAnkiUrl } from '@/lib/anki';
import { type AnkiTransport, useAnkiTransport } from '@/lib/anki-transport';
import { apiBase } from '@/lib/api-base';
import { getSetting, setSetting } from '@/lib/data-layer';
import { useLectorMode } from '@/lib/use-env';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { SETTINGS_KEYS } from '../../constants';

/**
 * Two transports (#241), chosen by the user — not inferred from deployment:
 *
 *   - AnkiConnect: browser→localhost, the selfhost default (today's app).
 *   - Lector Sync add-on: server-side queue, pulled from inside Anki. The
 *     only transport that works from a hosted page (Chrome's Local Network
 *     Access blocks public HTTPS → loopback), so cloud locks to it; a
 *     self-hoster can opt in when their Lector is HTTPS or on another box —
 *     the same browser constraints bite there.
 */

/** Setup instructions for the Lector Sync addon — shared by both modes. */
function AnkiAddonBody() {
  const t = useTranslations('settings.anki.addon');
  const code = (chunks: ReactNode) => (
    <code className="rounded bg-muted px-1 py-0.5 text-xs">{chunks}</code>
  );
  return (
    <>
      <p className="text-sm text-muted-foreground">{t('description')}</p>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-foreground">
        <li>
          {t.rich('stepToken', {
            section: (chunks) => <span className="font-medium">{chunks}</span>,
            code,
          })}
        </li>
        <li>
          {t.rich('stepInstall', {
            link: (chunks) => (
              <a
                className="text-primary underline underline-offset-2"
                href="https://github.com/heuwels/lector/tree/master/anki-addon"
                target="_blank"
                rel="noreferrer"
              >
                {chunks}
              </a>
            ),
          })}
        </li>
        <li>{t.rich('stepConfigure', { code })}</li>
      </ol>
      <div>
        <label className="block text-sm font-medium text-foreground">{t('apiUrlLabel')}</label>
        <input
          type="text"
          readOnly
          value={apiBase()}
          data-testid="anki-addon-api-url"
          onFocus={(e) => e.currentTarget.select()}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
        />
      </div>
      <p className="text-xs text-muted-foreground">{t('mobileNote')}</p>
    </>
  );
}

/** The default address of AnkiConnect. It is an example of a URL, not interface text. */
const ANKI_CONNECT_URL = 'http://localhost:8765';

export default function AnkiSettings() {
  const t = useTranslations('settings.anki');
  const mode = useLectorMode();
  const resolvedTransport = useAnkiTransport();
  // The saved choice loads async; a click wins immediately over it.
  const [transportOverride, setTransportOverride] = useState<AnkiTransport | null>(null);
  const transport = transportOverride ?? resolvedTransport;

  const [ankiClozeDeckName, setAnkiClozeDeckName] = useState('');
  const [ankiDeckName, setAnkiDeckName] = useState('');
  const [defaultCardType, setDefaultCardType] = useState('');
  const [ankiConnected, setAnkiConnected] = useState<boolean | null>(null);
  const [ankiDecks, setAnkiDecks] = useState<string[]>([]);
  const [ankiLoading, setAnkiLoading] = useState(false);
  const [ankiError, setAnkiError] = useState<string | null>(null);
  const [ankiConnectUrl, setAnkiConnectUrl] = useState(ANKI_CONNECT_URL);

  const chooseTransport = (next: AnkiTransport) => {
    const previous = transport === 'addon' || transport === 'ankiconnect' ? transport : null;
    setTransportOverride(next);
    void setSetting('ankiTransport', next).catch((error) => {
      setTransportOverride(previous);
      setAnkiError(error instanceof Error ? error.message : t('transportSaveFailed'));
    });
  };

  useEffect(() => {
    if (transport !== 'ankiconnect') return;
    getSetting<string>('ankiConnectUrl').then((url) => {
      if (url) setAnkiConnectUrl(url);
    });
    setAnkiClozeDeckName(localStorage.getItem(SETTINGS_KEYS.ANKI_CLOZE_DECK_NAME) || '');
    setAnkiDeckName(localStorage.getItem(SETTINGS_KEYS.ANKI_DECK_NAME) || '');
    setDefaultCardType(localStorage.getItem(SETTINGS_KEYS.DEFAULT_CARD_TYPE) || '');
  }, [transport]);

  const checkAnkiConnection = useCallback(async () => {
    setAnkiLoading(true);
    setAnkiError(null);
    try {
      const connected = await isAnkiConnected();
      setAnkiConnected(connected);
      if (connected) {
        const decks = await getDeckNames();
        setAnkiDecks(decks);
      }
    } catch {
      setAnkiDecks([]);
      setAnkiError(t('deckLoadFailed'));
    } finally {
      setAnkiLoading(false);
    }
  }, [t]);

  useEffect(() => {
    // Probe only on the browser-direct transport: on 'addon' (and while the
    // choice is still resolving) the fetch is pointless — and from a hosted
    // page it's blocked by Local Network Access and mis-reads as "Anki isn't
    // running".
    if (transport !== 'ankiconnect') return;
    checkAnkiConnection();
  }, [transport, checkAnkiConnection]);

  // Cloud: the add-on is the only transport that can work — no picker.
  if (mode === 'cloud') {
    return (
      <section
        id="anki-integration"
        className="panel scroll-mt-6 space-y-4 p-6"
        data-testid="anki-addon-panel"
      >
        <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
        <AnkiAddonBody />
      </section>
    );
  }

  return (
    <section
      id="anki-integration"
      className="panel scroll-mt-6 space-y-4 p-6"
      data-testid={transport === 'addon' ? 'anki-addon-panel' : undefined}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
        {transport === 'ankiconnect' && (
          <div className="flex items-center gap-2">
            <span
              className={`inline-block h-2 w-2 rounded-full ${
                ankiConnected ? 'bg-primary' : 'bg-destructive'
              }`}
            />
            <span className="text-sm text-muted-foreground">
              {ankiConnected ? t('connected') : t('notConnected')}
            </span>
            <Button variant="link" onClick={checkAnkiConnection} disabled={ankiLoading}>
              {ankiLoading ? t('checking') : t('refresh')}
            </Button>
          </div>
        )}
      </div>

      <div>
        <label className="block text-sm font-medium text-foreground">{t('connectionLabel')}</label>
        <p className="mb-2 text-xs text-muted-foreground">{t('connectionHint')}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button
            data-testid="anki-transport-ankiconnect"
            onClick={() => chooseTransport('ankiconnect')}
            variant={transport === 'ankiconnect' ? 'default' : 'secondary'}
          >
            {t('transportAnkiConnect')}
          </Button>
          <Button
            data-testid="anki-transport-addon"
            onClick={() => chooseTransport('addon')}
            variant={transport === 'addon' ? 'default' : 'secondary'}
          >
            {t('transportAddon')}
          </Button>
        </div>
      </div>

      {transport === 'addon' ? (
        <AnkiAddonBody />
      ) : (
        <>
          {ankiError && (
            <div className="rounded-md bg-[color-mix(in_srgb,var(--destructive)_12%,var(--card))] p-3 text-sm text-destructive">
              {ankiError}
            </div>
          )}

          {transport === 'ankiconnect' && ankiConnected === false && !ankiLoading && (
            <div className="space-y-2 rounded-md bg-muted p-3 text-sm text-foreground">
              <p>{t('connectFailed')}</p>
              <p>{t('connectHelp')}</p>
              <Button variant="secondary" onClick={() => chooseTransport('addon')}>
                {t('switchToAddon')}
              </Button>
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-foreground">{t('urlLabel')}</label>
            <p className="mb-2 text-xs text-muted-foreground">{t('urlHint')}</p>
            <input
              type="text"
              value={ankiConnectUrl}
              onChange={(e) => {
                setAnkiConnectUrl(e.target.value);
                void setSetting('ankiConnectUrl', e.target.value).catch((error) => {
                  setAnkiError(error instanceof Error ? error.message : t('urlSaveFailed'));
                });
                // Invalidate the anki.ts URL cache so the next request
                // (e.g. the connection check below) uses the new value.
                refreshAnkiUrl();
              }}
              placeholder={ANKI_CONNECT_URL}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-foreground">
              {t('vocabDeckLabel')}
            </label>
            <p className="mb-1 text-xs text-muted-foreground">{t('vocabDeckHint')}</p>
            {ankiConnected && ankiDecks.length > 0 ? (
              <select
                value={ankiDeckName}
                onChange={(e) => localStorage.setItem(SETTINGS_KEYS.ANKI_DECK_NAME, e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
              >
                {ankiDecks.map((deck) => (
                  <option key={deck} value={deck}>
                    {deck}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={ankiDeckName}
                onChange={(e) => localStorage.setItem(SETTINGS_KEYS.ANKI_DECK_NAME, e.target.value)}
                placeholder={t('vocabDeckPlaceholder')}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
              />
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-foreground">
              {t('clozeDeckLabel')}
            </label>
            <p className="mb-2 text-xs text-muted-foreground">{t('clozeDeckHint')}</p>
            {ankiConnected && ankiDecks.length > 0 ? (
              <select
                value={ankiClozeDeckName}
                onChange={(e) =>
                  localStorage.setItem(SETTINGS_KEYS.ANKI_CLOZE_DECK_NAME, e.target.value)
                }
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
              >
                {ankiDecks.map((deck) => (
                  <option key={deck} value={deck}>
                    {deck}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={ankiClozeDeckName}
                onChange={(e) => {
                  const newVal = e.target.value;

                  localStorage.setItem(SETTINGS_KEYS.ANKI_CLOZE_DECK_NAME, newVal);
                  setAnkiClozeDeckName(newVal);
                }}
                placeholder={t('clozeDeckPlaceholder')}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none"
              />
            )}
          </div>
          <div>
            <label className="block text-sm font-medium text-foreground">
              {t('cardTypeLabel')}
            </label>
            <p className="mb-2 text-xs text-muted-foreground">{t('cardTypeHint')}</p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                onClick={(e) => {
                  localStorage.setItem(SETTINGS_KEYS.ANKI_CLOZE_DECK_NAME, 'basic');
                  setDefaultCardType('basic');
                }}
                variant={defaultCardType === 'basic' ? 'default' : 'secondary'}
              >
                {t('cardTypeBasic')}
              </Button>
              <Button
                onClick={(e) => {
                  localStorage.setItem(SETTINGS_KEYS.ANKI_CLOZE_DECK_NAME, 'cloze');
                  setDefaultCardType('cloze');
                }}
                variant={defaultCardType === 'cloze' ? 'default' : 'secondary'}
              >
                {t('cardTypeCloze')}
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
