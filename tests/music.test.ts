import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MUSIC, MUSIC_KEY, loadMusicPrefs, parseMusicPrefs, saveMusicPrefs } from '../src/music';
import { MARKED_NOTE, ShulDayCache, getNextMinyan, minyanNote, parseShulSchedule, type ShulSchedule } from '../src/shul';
import { SPOTIFY_TYPES, parseSpotifyLink } from '../src/spotify';
import { formatTimeIn } from '../src/time';
import { buildSchedule } from '../scripts/lib/aishkodesh-parse.mjs';

const ID = '37i9dQZF1DXcBWIGoYBM5M'; // 22-character base-62 Spotify id
const embed = (type: string, id = ID) => `https://open.spotify.com/embed/${type}/${id}`;
const parsed = (s: string) => {
  const r = parseSpotifyLink(s);
  if (!r.ok) throw new Error(`not recognised: ${s} (${r.reason})`);
  return r.link;
};

describe('Spotify link → official embed URL', () => {
  it('all six types from share links', () => {
    for (const type of SPOTIFY_TYPES) {
      const l = parsed(`https://open.spotify.com/${type}/${ID}`);
      expect(l).toMatchObject({ type, id: ID, embedUrl: embed(type), shareUrl: `https://open.spotify.com/${type}/${ID}` });
    }
    expect(parsed(`https://open.spotify.com/track/${ID}`).label).toBe('Song');
    expect(parsed(`https://open.spotify.com/show/${ID}`).label).toBe('Podcast');
    expect(parsed(`https://open.spotify.com/episode/${ID}`).label).toBe('Podcast episode');
  });

  it('drops ?si=… and other query strings / fragments', () => {
    expect(parsed(`https://open.spotify.com/playlist/${ID}?si=a1b2c3d4e5f6&utm_source=copy-link`).embedUrl).toBe(embed('playlist'));
    expect(parsed(`https://open.spotify.com/album/${ID}?si=XyZ#frag`).embedUrl).toBe(embed('album'));
    expect(parsed(`https://open.spotify.com/track/${ID}#t=30`).embedUrl).toBe(embed('track'));
  });

  it('handles intl-xx/ path segments', () => {
    expect(parsed(`https://open.spotify.com/intl-he/playlist/${ID}?si=abc`).embedUrl).toBe(embed('playlist'));
    expect(parsed(`https://open.spotify.com/intl-de/album/${ID}`).embedUrl).toBe(embed('album'));
    expect(parsed(`https://open.spotify.com/intl-pt-BR/artist/${ID}`).embedUrl).toBe(embed('artist'));
  });

  it('spotify:<type>:<id> URIs (and the legacy user playlist URI)', () => {
    for (const type of SPOTIFY_TYPES) expect(parsed(`spotify:${type}:${ID}`).embedUrl).toBe(embed(type));
    expect(parsed(`spotify:user:someone:playlist:${ID}`).embedUrl).toBe(embed('playlist'));
  });

  it('tolerates what people actually paste', () => {
    expect(parsed(`  open.spotify.com/playlist/${ID}  `).embedUrl).toBe(embed('playlist')); // no scheme, spaces
    expect(parsed(`http://open.spotify.com/show/${ID}`).embedUrl).toBe(embed('show'));
    expect(parsed(`https://open.spotify.com/embed/episode/${ID}?utm_source=generator`).embedUrl).toBe(embed('episode'));
    expect(parsed(`https://open.spotify.com/user/spotify/playlist/${ID}`).embedUrl).toBe(embed('playlist'));
    expect(parsed(`Listen: https://open.spotify.com/album/${ID}?si=1 — enjoy`).embedUrl).toBe(embed('album'));
    expect(
      parsed(`<iframe style="border-radius:12px" src="https://open.spotify.com/embed/playlist/${ID}?utm_source=generator" width="100%" height="352"></iframe>`).embedUrl,
    ).toBe(embed('playlist'));
    expect(parsed(`HTTPS://OPEN.SPOTIFY.COM/PLAYLIST/${ID}`).embedUrl).toBe(embed('playlist')); // id case is kept
  });

  it('invalid links get a calm one-line message and are never turned into a URL', () => {
    const bad = (s: unknown, reason: string) => {
      const r = parseSpotifyLink(s);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.reason).toBe(reason);
        if (reason !== 'empty') expect(r.message).toMatch(/^[^\n]{20,120}$/);
      }
    };
    bad('', 'empty');
    bad('   ', 'empty');
    bad(null, 'empty');
    bad(42, 'empty');
    bad('hello world', 'invalid');
    bad('https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'invalid');
    bad(`https://open.spotify.com.evil.example/playlist/${ID}`, 'invalid');
    bad(`https://xopen.spotify.com/playlist/${ID}`, 'invalid');
    bad(`https://open.spotify.com/playlist/${ID}extra`, 'unsupported'); // id too long
    bad('https://open.spotify.com/playlist/short', 'unsupported');
    bad('https://open.spotify.com/user/someone', 'unsupported');
    bad('https://open.spotify.com/genre/0JQ5DAqbMKFQ00XGBls6ym', 'unsupported');
    bad('spotify:collection:tracks', 'unsupported');
    bad('https://spotify.link/AbCdEfGhIjK', 'short-link');
    bad('javascript:alert(1)//open.spotify', 'invalid');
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

describe('Music mode persistence', () => {
  beforeEach(() => {
    g.localStorage = new MemoryStorage();
  });
  afterEach(() => {
    delete g.localStorage;
  });

  it('first run: the normal board, no link (no default link)', () => {
    expect(loadMusicPrefs()).toEqual(DEFAULT_MUSIC);
    expect(DEFAULT_MUSIC).toEqual({ view: 'board', link: null });
  });

  it('this app’s own key, distinct from Zmanim1 (same origin)', () => {
    expect(MUSIC_KEY).toBe('aishkodesh-board:music:v1');
    expect(MUSIC_KEY.startsWith('zmanim-board')).toBe(false);
  });

  it('Music mode + link survive a reload (save → load)', () => {
    const link = parsed(`https://open.spotify.com/intl-he/playlist/${ID}?si=abc`);
    saveMusicPrefs({ view: 'music', link });
    const stored = JSON.parse(localStorage.getItem(MUSIC_KEY)!);
    expect(stored).toEqual({ view: 'music', link: `https://open.spotify.com/playlist/${ID}` });
    const back = loadMusicPrefs();
    expect(back.view).toBe('music');
    expect(back.link?.embedUrl).toBe(embed('playlist'));
    saveMusicPrefs({ view: 'board', link: back.link });
    expect(loadMusicPrefs()).toMatchObject({ view: 'board', link: { type: 'playlist', id: ID } });
  });

  it('corrupt or tampered storage falls back safely', () => {
    localStorage.setItem(MUSIC_KEY, '{not json');
    expect(loadMusicPrefs()).toEqual(DEFAULT_MUSIC);
    expect(parseMusicPrefs({ view: 'party', link: 'https://evil.example/x' })).toEqual(DEFAULT_MUSIC);
    expect(parseMusicPrefs({ view: 'music', link: 42 })).toEqual({ view: 'music', link: null });
    expect(parseMusicPrefs(null)).toEqual(DEFAULT_MUSIC);
  });

  it('no storage at all (private mode): defaults, and saving does not throw', () => {
    delete g.localStorage;
    expect(loadMusicPrefs()).toEqual(DEFAULT_MUSIC);
    expect(() => saveMusicPrefs({ view: 'music', link: null })).not.toThrow();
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
