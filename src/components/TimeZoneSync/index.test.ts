import { describe, it, expect, beforeEach, vi } from 'vitest';

const getSetting = vi.fn();
const setSetting = vi.fn();
const markTimeZoneSaved = vi.fn();

vi.mock('@/lib/data-layer', () => ({ getSetting, setSetting }));
vi.mock('@/lib/api-base', () => ({ markTimeZoneSaved }));

const { syncTimeZoneSetting } = await import('./index');
const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

beforeEach(() => {
  vi.clearAllMocks();
  setSetting.mockResolvedValue('timezone');
});

describe('syncTimeZoneSetting', () => {
  it('saves the device zone when the setting is empty', async () => {
    getSetting.mockResolvedValue(null);
    await syncTimeZoneSetting();
    expect(setSetting).toHaveBeenCalledWith('timezone', deviceZone);
    expect(markTimeZoneSaved).toHaveBeenCalled();
  });

  it('replaces the old "auto" value, an empty string', async () => {
    getSetting.mockResolvedValue('');
    await syncTimeZoneSetting();
    expect(setSetting).toHaveBeenCalledWith('timezone', deviceZone);
  });

  it('keeps a zone that the user chose', async () => {
    getSetting.mockResolvedValue('America/New_York');
    await syncTimeZoneSetting();
    expect(setSetting).not.toHaveBeenCalled();
    expect(markTimeZoneSaved).toHaveBeenCalled();
  });

  it('writes nothing when the read fails', async () => {
    getSetting.mockResolvedValue(undefined);
    await syncTimeZoneSetting();
    expect(setSetting).not.toHaveBeenCalled();
    expect(markTimeZoneSaved).not.toHaveBeenCalled();
  });

  it('keeps sending the header when the save fails', async () => {
    getSetting.mockResolvedValue(null);
    setSetting.mockRejectedValue(new Error('offline'));
    await expect(syncTimeZoneSetting()).rejects.toThrow('offline');
    expect(markTimeZoneSaved).not.toHaveBeenCalled();
  });
});
