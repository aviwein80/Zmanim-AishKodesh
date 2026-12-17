/**
 * Spotify side-window mode: replaces the old Spotify embed with full Spotify in a named popup
 * window positioned over the right two-thirds of the screen, beside the board's slim left column.
 *
 * Pure apart from `clearLegacyMusicStorage()`, which cleans up the retired embed-mode key on boot.
 */

export type BoardView = 'board' | 'music';

export const SPOTIFY_URL = 'https://open.spotify.com';
/** Fixed target name so a reloaded board reuses an already-open Spotify window instead of duplicating it. */
export const SPOTIFY_WINDOW_NAME = 'aishkodesh-spotify';
/** Retired storage key from the old embed-based Music mode — deleted on boot, never written again. */
export const LEGACY_MUSIC_KEY = 'aishkodesh-board:music:v1';

export interface ScreenMetrics {
  availLeft?: number;
  availTop?: number;
  availWidth?: number;
  availHeight?: number;
  width?: number;
  height?: number;
}

export interface PopupRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Compute popup bounds covering the right two-thirds of the available screen area, matching the
 * CSS 1fr / 2fr split of `<html data-view="music">`.
 *
 * Uses `screen.availLeft/availTop/availWidth/availHeight` (falling back to 0 when `availLeft` or
 * `availTop` is missing, and to `width`/`height` if `availWidth`/`availHeight` are unavailable).
 * Coordinates stay in CSS/DIP screen pixels: Chromium and Edge on Windows already account for
 * Windows display scaling in both `screen.avail*` and `window.open` feature coordinates.
 */
export function spotifyPopupRect(s: ScreenMetrics): PopupRect {
  const availLeft = typeof s.availLeft === 'number' && Number.isFinite(s.availLeft) ? s.availLeft : 0;
  const availTop = typeof s.availTop === 'number' && Number.isFinite(s.availTop) ? s.availTop : 0;
  const availW =
    typeof s.availWidth === 'number' && Number.isFinite(s.availWidth) && s.availWidth > 0
      ? s.availWidth
      : typeof s.width === 'number' && Number.isFinite(s.width) && s.width > 0
        ? s.width
        : 1024;
  const availH =
    typeof s.availHeight === 'number' && Number.isFinite(s.availHeight) && s.availHeight > 0
      ? s.availHeight
      : typeof s.height === 'number' && Number.isFinite(s.height) && s.height > 0
        ? s.height
        : 600;
  const leftCol = Math.round(availW / 3);
  const left = Math.round(availLeft + leftCol);
  const top = Math.round(availTop);
  const width = Math.max(200, Math.round(availW - leftCol));
  const height = Math.max(200, Math.round(availH));
  return { left, top, width, height };
}

/**
 * Build the `window.open` features string.
 * Never includes `noopener` or `noreferrer`: either one drops the window reference, which would
 * prevent the board from closing or focusing the Spotify window.
 */
export function spotifyPopupFeatures(s: ScreenMetrics): string {
  const r = spotifyPopupRect(s);
  return `popup=yes,left=${r.left},top=${r.top},width=${r.width},height=${r.height}`;
}

/** Clean migration: delete the retired embed-mode storage key if present and ignore its value. */
export function clearLegacyMusicStorage(): void {
  try {
    localStorage.removeItem(LEGACY_MUSIC_KEY);
  } catch {
    /* storage disabled / private mode */
  }
}
