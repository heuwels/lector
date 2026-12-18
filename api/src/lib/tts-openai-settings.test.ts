import { describe, expect, test } from 'bun:test';
import { validateSettingWrite } from './settings-keys';

describe('the ttsModel and ttsVoices settings', () => {
  test('accepts a model id and a voice per language', () => {
    expect(validateSettingWrite('ttsModel', 'google/gemini-2.5-flash-tts')).toBeNull();
    expect(validateSettingWrite('ttsModel', '')).toBeNull();
    expect(
      validateSettingWrite('ttsVoices', { es: 'Kore', de: 'de-DE-Grant:MAI-Voice-2.1' }),
    ).toBeNull();
  });

  test('rejects a wrong shape', () => {
    expect(validateSettingWrite('ttsModel', 7)).toBe('ttsModel must be a string');
    expect(validateSettingWrite('ttsModel', 'x'.repeat(200))).not.toBeNull();
    expect(validateSettingWrite('ttsVoices', ['Kore'])).not.toBeNull();
    expect(validateSettingWrite('ttsVoices', { zz: 'Kore' })).toBe(
      'ttsVoices must use supported language codes',
    );
    expect(validateSettingWrite('ttsVoices', { es: '' })).not.toBeNull();
    expect(validateSettingWrite('ttsVoices', { es: 'x'.repeat(200) })).not.toBeNull();
  });
});
