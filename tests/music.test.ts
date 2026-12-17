import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LEGACY_MUSIC_KEY,
  SPOTIFY_URL,
  SPOTIFY_WINDOW_NAME,
  clearLegacyMusicStorage,
  spotifyPopupFeatures,
  spotifyPopupRect,
} from '../src/music';
import { MARKED_NOTE, ShulDayCache, getNextMinyan, minyanNote, parseShulSchedule, type ShulSchedule } from '../src/shul';
import { formatTimeIn } from '../src/time';
import { buildSchedule } from '../scripts/lib/aishkodesh-parse.mjs';

describe('Spotify side-window geometry & features', () => {
  it('uses open.spotify.com and the fixed window name', () => {
    expect(SPOTIFY_URL).toBe('https://open.spotify.com');
    expect(SPOTIFY_WINDOW_NAME).toBe('aishkodesh-spotify');
  });

  it('positions the popup over the right two thirds for standard tablet viewports', () => {
    expect(spotifyPopupRect({ availLeft: 0, availTop: 0, availWidth: 1280, availHeight: 800 })).toEqual({
      left: 427,
      top: 0,
      width: 853,
      height: 800,
    });
    expect(spotifyPopupRect({ availLeft: 0, availTop: 0, availWidth: 1024, availHeight: 600 })).toEqual({
      left: 341,
      top: 0,
      width: 683,
      height: 600,
    });
    expect(spotifyPopupRect({ availLeft: 0, availTop: 0, availWidth: 800, availHeight: 480 })).toEqual({
      left: 267,
      top: 0,
      width: 533,
      height: 480,
    });
  });

  it('falls back to 0 when availLeft/availTop are missing and to width/height when avail size is missing', () => {
    expect(spotifyPopupRect({ availWidth: 1024, availHeight: 720 })).toEqual({
      left: 341,
      top: 0,
      width: 683,
      height: 720,
    });
    expect(spotifyPopupRect({ width: 1280, height: 720 })).toEqual({
      left: 427,
      top: 0,
      width: 853,
      height: 720,
    });
  });

  it('honours non-zero availLeft/availTop (taskbar on left/top or secondary display) and Windows DIP scaling', () => {
    // 1920x1080 display at 150% Windows scaling reports availWidth=1280, availHeight=680 (DIPs)
    expect(spotifyPopupRect({ availLeft: 40, availTop: 24, availWidth: 1240, availHeight: 680 })).toEqual({
      left: 453,
      top: 24,
      width: 827,
      height: 680,
    });
  });

  it('builds popup=yes features without noopener or noreferrer', () => {
    const f = spotifyPopupFeatures({ availLeft: 0, availTop: 0, availWidth: 1024, availHeight: 720 });
    expect(f).toBe('popup=yes,left=341,top=0,width=683,height=720');
    expect(f).not.toMatch(/noopener|noreferrer/i);
  });
});

/** Minimal in-memory localStorage for the node test environment. */
class MemoryStorage {
  private m = new Map<string, string>();
  getItem(k: string): string | null {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    this.m.set(k, String(v));
  }
  removeItem(k: string): void {
    this.m.delete(k);
  }
}

const g = globalThis as unknown as { localStorage?: MemoryStorage };

describe('Legacy music storage migration', () => {
  beforeEach(() => {
    g.localStorage = new MemoryStorage();
  });
  afterEach(() => {
    delete g.localStorage;
  });

  it('deletes the retired aishkodesh-board:music:v1 key without touching other keys', () => {
    expect(LEGACY_MUSIC_KEY).toBe('aishkodesh-board:music:v1');
    localStorage.setItem(LEGACY_MUSIC_KEY, JSON.stringify({ view: 'music', link: 'https://open.spotify.com/playlist/abc' }));
    localStorage.setItem('aishkodesh-board:settings:v1', '{"theme":"dark"}');
    clearLegacyMusicStorage();
    expect(localStorage.getItem(LEGACY_MUSIC_KEY)).toBeNull();
    expect(localStorage.getItem('aishkodesh-board:settings:v1')).toBe('{"theme":"dark"}');
  });

  it('is a safe no-op when the key is absent or localStorage is unavailable', () => {
    expect(() => clearLegacyMusicStorage()).not.toThrow();
    delete g.localStorage;
    expect(() => clearLegacyMusicStorage()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------- next minyan
// Same frozen winter-5787 sheet as tests/shul.test.ts, so these keep passing after the weekly
// workflow publishes next season's sheet.
const TZ = 'Asia/Jerusalem';
const SHEET = readFileSync(new URL('./fixtures/aishkodesh-condensed.txt', import.meta.url), 'utf8');
const AISH = parseShulSchedule(
  buildSchedule(SHEET, { title: 'זמנים חורף תשפז.xlsx', now: new Date('2026-12-13T10:00:00Z'), updatedAt: '2026-12-13T16:22:46.165Z' }).schedule,
) as ShulSchedule;
const next = (iso: string) => getNextMinyan(new ShulDayCache(AISH), Date.parse(iso));
const hhmm = (t: number) => formatTimeIn(t, '24h', TZ).main;
const brief = (iso: string) => {
  const v = next(iso);
  return v.item ? `${v.item.label} ${hhmm(v.item.time)}${v.tag ? ` [${v.tag}]` : ''} · ${v.context}` : v.status;
};

describe('Music mode: the next minyan (shul module)', () => {
  it('weekday: the very next minyan, with the week as context', () => {
    expect(brief('2026-12-13T08:00:00+02:00')).toBe('Shacharit 08:15 · Vayigash week');
    expect(brief('2026-12-13T12:00:00+02:00')).toBe('Mincha Gedola 13:20 · Vayigash week');
  });

  it('after the last Maariv: tomorrow’s netz minyan, tagged "Tomorrow"', () => {
    expect(brief('2026-12-13T21:20:00+02:00')).toBe('Netz 06:00 [Tomorrow] · Vayigash week');
  });

  it('Friday: Friday’s own Shacharit and Mincha Gedola first, then Kabbalat Shabbat', () => {
    expect(brief('2026-12-18T07:30:00+02:00')).toBe('Shacharit 08:15 · Erev Shabbat Vayigash');
    expect(brief('2026-12-18T13:30:00+02:00')).toBe('Kabbalat Shabbat 16:25 · Erev Shabbat Vayigash');
    expect(brief('2026-12-18T15:50:00+02:00')).toBe('Kabbalat Shabbat 16:25 · Erev Shabbat Vayigash');
  });

  it('Friday night → Shabbat morning (tagged "Shabbat"), then the Shabbat column', () => {
    expect(brief('2026-12-18T17:00:00+02:00')).toBe('Netz 05:45 [Shabbat] · Shabbat Vayigash');
    expect(brief('2026-12-19T10:00:00+02:00')).toBe('Mincha Gedola 13:20 · Shabbat Vayigash');
  });

  it('Motzei Shabbat → the fast day; fast-day minyanim replace the usual ones', () => {
    expect(brief('2026-12-19T18:00:00+02:00')).toBe("Netz 06:04 [Tomorrow] · Asara B'Tevet · Fast");
    expect(brief('2026-12-20T12:00:00+02:00')).toBe("Mincha Gedola 13:20 · Asara B'Tevet · Fast");
    expect(brief('2026-12-20T14:00:00+02:00')).toBe("Mincha 16:10 · Asara B'Tevet · Fast");
  });

  it('"**" days: the label gets ** and the card a short note', () => {
    const v = next('2026-12-07T06:00:00+02:00'); // Chanukah, Monday (6:50 Torah-reading minyan)
    expect(v.item).toMatchObject({ label: 'Shacharit', marked: true });
    expect(hhmm(v.item!.time)).toBe('06:50');
    expect(minyanNote(v, false)).toBe(`Miketz week · ${MARKED_NOTE}`);
    expect(next('2026-11-08T06:00:00+02:00').item?.marked).toBe(false); // same marked week, ordinary day
  });

  it('a flagged "check" value is never the next minyan; the card says to check it', () => {
    expect(brief('2027-02-27T12:00:00+02:00')).toBe('Mincha Gedola 13:20 · Shabbat Ki Tisa');
    const v = next('2027-02-27T14:00:00+02:00'); // the suspect Shabbat Mincha 14:45 is next on the sheet
    expect(v.item?.flagged).toBe(false);
    expect(hhmm(v.item!.time)).toBe('18:13');
    expect(v.skipped).toMatchObject({ label: 'Mincha', flagged: true, sheetTime: '14:45' });
    expect(minyanNote(v, false)).toBe('Shabbat Ki Tisa · Mincha: sheet says 14:45 — check with the shul.');
  });

  it('outside the sheet: "Schedule out of date" / not started, never a guessed time', () => {
    expect(next('2027-02-27T19:00:00+02:00')).toMatchObject({ status: 'outdated', item: null });
    expect(next('2027-03-01T09:00:00+02:00')).toMatchObject({ status: 'outdated', item: null });
    expect(next('2026-10-01T09:00:00+02:00')).toMatchObject({ status: 'notyet', item: null });
  });

  it('a board in another time zone than the shul says "local time"', () => {
    expect(minyanNote(next('2026-12-13T08:00:00+02:00'), true)).toBe('Vayigash week · local time');
  });
});
