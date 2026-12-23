import { Button } from '@/components/ui/button';
import { useTranslations } from '@/i18n';
import {
  getSpeakOnWordClick,
  getTTSMode,
  isGoogleTTSConfigured,
  setSpeakOnWordClick,
  setTTSMode,
  speak,
  TTSMode,
} from '@/lib/tts';
import { lectorMode } from '@/lib/api-base';
import { getEntitlements } from '@/lib/data-layer';
import { useActiveLanguage } from '@/utils/hooks';
import { ChangeEvent, useCallback, useEffect, useState } from 'react';
import { SETTINGS_KEYS } from '../../constants';
import SpeechServerSettings from './SpeechServerSettings';

export default function TTSSettings() {
  const t = useTranslations('settings.tts');
  const [ttsSpeed, setTTSSpeed] = useState(1);
  const [speakOnWordClick, setSpeakOnWordClickState] = useState(true);
  const activeLang = useActiveLanguage();
  const [currentTTSMode, setCurrentTTSMode] = useState<TTSMode>('browser');
  const [googleTTSAvailable, setGoogleTTSAvailable] = useState<boolean | null>(null);
  const [managedTTSIncluded, setManagedTTSIncluded] = useState<boolean | null>(null);

  // Languages without a Google voice (eo) always speak through the server's
  // self-hosted eSpeak NG engine — no engine choice, no plan gating, no
  // browser fallback (#307 §3.2c). The picker below absents itself.
  const noAudio = activeLang.pronunciation.audio === 'none';
  const espeakOnly =
    activeLang.pronunciation.audio !== 'none' && !activeLang.pronunciation.audio.includes('google');

  useEffect(() => {
    const init = async () => {
      setCurrentTTSMode(getTTSMode());
      setTTSSpeed(parseFloat(localStorage.getItem(SETTINGS_KEYS.TTS_SPEED) || '1.0'));
      setSpeakOnWordClickState(getSpeakOnWordClick());

      // eSpeak-only languages skip the managed-voice probe entirely: the
      // Google mode/upsell UI is hidden, and probing /api/tts would just
      // synthesize a throwaway espeak clip.
      if (espeakOnly) return;

      if (lectorMode() === 'cloud') {
        const entitlements = await getEntitlements();
        const allowance = entitlements?.limits.ttsCharsPerMonth;
        if (allowance === 0) {
          // Free and Free+BYOK always use the browser voice. Clear a stale
          // managed preference left by a lapsed paid subscription so every
          // future Speak action stays local without a doomed API request.
          setManagedTTSIncluded(false);
          setGoogleTTSAvailable(false);
          setCurrentTTSMode('browser');
          setTTSMode('browser');
          return;
        }
        setManagedTTSIncluded(allowance === null || typeof allowance === 'number');
      }

      // Paid cloud and self-hosted deployments still verify that managed TTS
      // is configured before enabling it.
      setGoogleTTSAvailable(await isGoogleTTSConfigured());
    };

    void init();
  }, [espeakOnly]);

  const handleTTSModeChanged = (ttsMode: TTSMode) => {
    setCurrentTTSMode(ttsMode);
    setTTSMode(ttsMode);
  };

  const handleSpeakOnWordClickChanged = (enabled: boolean) => {
    setSpeakOnWordClickState(enabled);
    setSpeakOnWordClick(enabled);
  };

  const handleTTSSpeedChanged = (e: ChangeEvent<HTMLInputElement>) => {
    const newVal = parseFloat(e.target.value);

    setTTSSpeed(newVal);
    localStorage.setItem(SETTINGS_KEYS.TTS_SPEED, `${newVal}`);
  };

  const testSpeaking = useCallback(() => {
    // Every pack carries a sample sentence — no per-language switch needed.
    speak(activeLang.testPhrase, ttsSpeed);
  }, [activeLang, ttsSpeed]);

  if (noAudio) {
    return (
      <section className="panel space-y-4 p-6" data-testid="tts-settings">
        <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
        <p className="text-xs text-muted-foreground" data-testid="no-audio-note">
          {t('noAudioNote', { language: activeLang.name })}
        </p>
      </section>
    );
  }

  return (
    <section className="panel space-y-4 p-6" data-testid="tts-settings">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-foreground">{t('heading')}</h2>
        {espeakOnly ? (
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-primary" />
            <span className="text-sm text-muted-foreground">{t('statusSynthesized')}</span>
          </div>
        ) : (
          googleTTSAvailable !== null && (
            <div className="flex items-center gap-2">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  googleTTSAvailable ? 'bg-primary' : 'bg-yellow-500'
                }`}
              />
              <span className="text-sm text-muted-foreground">
                {managedTTSIncluded === false
                  ? t('statusFree')
                  : googleTTSAvailable
                    ? t('statusManaged')
                    : t('statusBrowser')}
              </span>
            </div>
          )
        )}
      </div>

      {espeakOnly ? (
        <p className="text-xs text-muted-foreground" data-testid="espeak-voice-note">
          {t('espeakNote', { language: activeLang.name })}
        </p>
      ) : (
        <div>
          <label className="block text-sm font-medium text-foreground">{t('engineLabel')}</label>
          <p className="mb-2 text-xs text-muted-foreground">
            {managedTTSIncluded === false ? t('engineHintFree') : t('engineHint')}
          </p>
          <div className="flex gap-2">
            <Button
              disabled={!googleTTSAvailable}
              onClick={() => handleTTSModeChanged('google')}
              variant={currentTTSMode === 'google' ? 'default' : 'secondary'}
            >
              {t('engineManaged')}
            </Button>
            <Button
              onClick={() => handleTTSModeChanged('browser')}
              variant={currentTTSMode === 'browser' ? 'default' : 'secondary'}
            >
              {t('engineBrowser')}
            </Button>
          </div>
          {managedTTSIncluded === false && (
            <p className="mt-3 rounded-lg border border-border bg-[var(--primary-soft)] p-3 text-xs text-foreground">
              {t.rich('upgradeNote', {
                link: (chunks) => (
                  <a href="/subscribe" className="font-semibold text-primary hover:underline">
                    {chunks}
                  </a>
                ),
              })}
            </p>
          )}
        </div>
      )}

      <div>
        <p className="text-sm font-medium text-foreground">{t('speakOnWordClickLabel')}</p>
        <p className="mb-2 text-xs text-muted-foreground">{t('speakOnWordClickHint')}</p>
        <div className="flex gap-2" role="group" aria-label={t('speakOnWordClickLabel')}>
          <Button
            onClick={() => handleSpeakOnWordClickChanged(true)}
            variant={speakOnWordClick ? 'default' : 'secondary'}
            aria-pressed={speakOnWordClick}
            data-testid="speak-on-word-click-on"
          >
            {t('speakOnWordClickOn')}
          </Button>
          <Button
            onClick={() => handleSpeakOnWordClickChanged(false)}
            variant={speakOnWordClick ? 'secondary' : 'default'}
            aria-pressed={!speakOnWordClick}
            data-testid="speak-on-word-click-off"
          >
            {t('speakOnWordClickOff')}
          </Button>
        </div>
      </div>

      {/* Always shown for a server language, also when the voice test fails:
          a wrong model or voice is what the learner must be able to correct. */}
      {!espeakOnly && (
        <SpeechServerSettings language={activeLang.code} languageName={activeLang.name} />
      )}

      <div>
        <Button onClick={testSpeaking}>{t('test')}</Button>
      </div>

      <div>
        <label className="mb-2 flex items-center justify-between text-sm font-medium text-foreground">
          <span>{t('speedLabel')}</span>
          <span className="font-mono text-muted-foreground">
            {t('speedValue', { speed: ttsSpeed.toFixed(1) })}
          </span>
        </label>
        <input
          type="range"
          min="0.5"
          max="1.5"
          step="0.1"
          value={ttsSpeed}
          onChange={handleTTSSpeedChanged}
          className="w-full accent-blue-500"
        />
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{t('speedSlow')}</span>
          <span>{t('speedNormal')}</span>
          <span>{t('speedFast')}</span>
        </div>
      </div>
    </section>
  );
}
