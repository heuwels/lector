import '../test-guard';
import { describe, test, expect, beforeEach, afterEach, setSystemTime } from 'bun:test';
import { db } from '../db';
import { dateStringInTimeZone, getTodayDate } from './dates';
import { LOCAL_USER_ID } from './user';

// 08:00 on 19 Dec in Sydney (UTC+11) is still 18 Dec in UTC.
const SYDNEY_MORNING = new Date('2026-12-18T21:00:00Z');

function reset() {
  db.prepare("DELETE FROM settings WHERE key = 'timezone'").run();
  setSystemTime();
}

function setTimeZone(value: string) {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('timezone', ?)").run(
    JSON.stringify(value),
  );
}

describe('getTodayDate', () => {
  beforeEach(() => {
    reset();
    setSystemTime(SYDNEY_MORNING);
  });
  afterEach(reset);

  test('uses the request zone when the setting is empty', () => {
    expect(getTodayDate(LOCAL_USER_ID, 'Australia/Sydney')).toBe('2026-12-19');
  });

  test('uses the request zone when the setting is an empty string', () => {
    setTimeZone('');
    expect(getTodayDate(LOCAL_USER_ID, 'Australia/Sydney')).toBe('2026-12-19');
  });

  test('the saved setting wins over the request zone', () => {
    setTimeZone('America/New_York');
    expect(getTodayDate(LOCAL_USER_ID, 'Australia/Sydney')).toBe('2026-12-18');
  });

  test('ignores an invalid request zone and uses the server zone', () => {
    const serverToday = dateStringInTimeZone(
      SYDNEY_MORNING,
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    expect(getTodayDate(LOCAL_USER_ID, 'Not/AZone')).toBe(serverToday);
    expect(getTodayDate(LOCAL_USER_ID)).toBe(serverToday);
  });
});
