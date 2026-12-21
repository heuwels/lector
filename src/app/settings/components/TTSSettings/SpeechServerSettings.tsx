import { Input } from '@/components/ui/input';
import { useTranslations } from '@/i18n';
import { getSetting, setSetting } from '@/lib/data-layer';
import { getSpeechOptions, type SpeechOptions } from '@/lib/tts';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

const FIELD_CLASS =
  'w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground focus:border-ring focus:ring-1 focus:ring-ring focus:outline-none';

/**
 * The model and the voice of the OpenAI-compatible speech server (#663). It
 * shows only on a self-host with TTS_URL, for a language that the server
 * speaks. The voice is per study language. Each field is a list when the
 * server gives one, and a text field when it does not.
 */
export default function SpeechServerSettings({
  language,
  languageName,
}: {
  language: string;
  languageName: string;
}) {
  const t = useTranslations('settings.tts.speechServer');
  const [options, setOptions] = useState<SpeechOptions | null>(null);
  const [model, setModel] = useState('');
  const [voice, setVoice] = useState('');

  useEffect(() => {
    let cancelled = false;
    void getSpeechOptions(language).then((result) => {
      if (cancelled) return;
      setOptions(result);
      setModel(result.model ?? '');
      setVoice(result.voice ?? '');
    });
    return () => {
      cancelled = true;
    };
  }, [language]);

  if (!options?.configurable) return null;

  const models = options.models ?? [];
  const modelVoices = models.find((item) => item.id === model)?.voices ?? [];
  const voices = modelVoices.length > 0 ? modelVoices : (options.voices ?? []);

  async function saveVoice(next: string) {
    setVoice(next);
    if (!next) return;
    const stored = (await getSetting<Record<string, string>>('ttsVoices')) ?? {};
    await setSetting('ttsVoices', { ...stored, [language]: next });
  }

  async function saveModel(next: string) {
    setModel(next);
    if (!next) return;
    try {
      await setSetting('ttsModel', next);
      // A voice belongs to a model. Move to the first voice of the new model
      // when the current voice is not one of its voices.
      const nextVoices = models.find((item) => item.id === next)?.voices ?? [];
      if (nextVoices.length > 0 && !nextVoices.includes(voice)) await saveVoice(nextVoices[0]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('modelSaveFailed'));
    }
  }

  function handleVoice(next: string) {
    saveVoice(next).catch((err) => {
      toast.error(err instanceof Error ? err.message : t('voiceSaveFailed'));
    });
  }

  return (
    <div className="space-y-3" data-testid="speech-server-settings">
      <div>
        <label htmlFor="tts-model" className="block text-sm font-medium text-foreground">
          {t('modelLabel')}
        </label>
        <p className="mb-2 text-xs text-muted-foreground">{t('modelHint')}</p>
        {models.length > 0 ? (
          <select
            id="tts-model"
            value={model}
            onChange={(event) => void saveModel(event.target.value)}
            className={FIELD_CLASS}
            data-testid="tts-model-select"
          >
            {!models.some((item) => item.id === model) && <option value={model}>{model}</option>}
            {models.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id="tts-model"
            value={model}
            onChange={(event) => setModel(event.target.value)}
            onBlur={() => void saveModel(model.trim())}
            data-testid="tts-model-input"
          />
        )}
      </div>

      <div>
        <label htmlFor="tts-voice" className="block text-sm font-medium text-foreground">
          {t('voiceLabel', { language: languageName })}
        </label>
        <p className="mb-2 text-xs text-muted-foreground">
          {t('voiceHint', { language: languageName })}
        </p>
        {voices.length > 0 ? (
          <select
            id="tts-voice"
            value={voice}
            onChange={(event) => handleVoice(event.target.value)}
            className={FIELD_CLASS}
            data-testid="tts-voice-select"
          >
            {!voices.includes(voice) && <option value={voice}>{voice}</option>}
            {voices.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id="tts-voice"
            value={voice}
            onChange={(event) => setVoice(event.target.value)}
            onBlur={() => handleVoice(voice.trim())}
            data-testid="tts-voice-input"
          />
        )}
      </div>
    </div>
  );
}
