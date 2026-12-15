/**
 * Music mode preferences: which view the board shows (the normal board or Music mode) and the
 * saved Spotify link. Own localStorage key (Zmanim1 shares this origin), so the mode survives
 * reloads, including the 03:00 memory-hygiene reload. Pure apart from load/save.
 */
import { parseSpotifyLink, type SpotifyLink } from './spotify';

export type BoardView = 'board' | 'music';

export interface MusicPrefs {
  view: BoardView;
  /** The saved link, already validated and normalised; null when none is saved. */
  link: SpotifyLink | null;
}

export const MUSIC_KEY = 'aishkodesh-board:music:v1';

export const DEFAULT_MUSIC: Readonly<MusicPrefs> = { view: 'board', link: null };

/** Validate untrusted stored prefs: unknown view → board, an unrecognised link → none. */
export function parseMusicPrefs(raw: unknown): MusicPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const parsed = parseSpotifyLink(o.link);
  return {
    view: o.view === 'music' ? 'music' : 'board',
    link: parsed.ok ? parsed.link : null,
  };
}

export function loadMusicPrefs(): MusicPrefs {
  try {
    const s = localStorage.getItem(MUSIC_KEY);
    return parseMusicPrefs(s ? JSON.parse(s) : null);
  } catch {
    return { ...DEFAULT_MUSIC };
  }
}

export function saveMusicPrefs(p: MusicPrefs): void {
  try {
    // Only the normalised share link is stored; the embed URL is rebuilt from it on load.
    localStorage.setItem(MUSIC_KEY, JSON.stringify({ view: p.view, link: p.link ? p.link.shareUrl : '' }));
  } catch {
    /* storage full / disabled: the mode stays in memory for this session */
  }
}
