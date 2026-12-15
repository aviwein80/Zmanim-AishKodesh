/**
 * The Music side of Music mode: the Spotify embed, or a calm empty / offline note.
 *
 * RAM rule: the Spotify <iframe> is the one node that is NOT created at startup. It exists only
 * while Music mode is on, has a link and is online; every other time it is torn down (src cleared,
 * removed from the DOM, reference dropped), so the normal board carries no player and no Spotify
 * page in memory. The notes, button and hint are static nodes in index.html, built once.
 */
import type { SpotifyLink } from './spotify';

/** Permissions the official Spotify embed asks for. */
export const SPOTIFY_ALLOW = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';

export type MusicStage = 'off' | 'empty' | 'offline' | 'player';

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

export class MusicPlayer {
  readonly pane = $('music');
  readonly stage = $('music-stage');
  private iframe: HTMLIFrameElement | null = null;
  private active = false;
  private link: SpotifyLink | null = null;

  /** Attach the network listeners (once, at boot). */
  start(): void {
    window.addEventListener('online', this.sync);
    window.addEventListener('offline', this.sync);
  }

  /** Music mode on/off. Off tears the player down completely. */
  setActive(active: boolean): void {
    this.active = active;
    this.sync();
  }

  /** A new (or cleared) saved link; the player follows at once while Music mode is on. */
  setLink(link: SpotifyLink | null): void {
    this.link = link;
    this.sync();
  }

  get state(): MusicStage {
    return this.pane.dataset.stage as MusicStage;
  }

  private readonly sync = (): void => {
    const stage: MusicStage = !this.active ? 'off' : !this.link ? 'empty' : navigator.onLine ? 'player' : 'offline';
    if (stage === 'player' && this.link) this.show(this.link.embedUrl);
    else this.destroy();
    if (this.pane.dataset.stage !== stage) this.pane.dataset.stage = stage;
  };

  private show(src: string): void {
    if (this.iframe) {
      if (this.iframe.getAttribute('src') !== src) this.iframe.setAttribute('src', src);
      return;
    }
    const f = document.createElement('iframe');
    f.id = 'spotify-player';
    f.className = 'music-frame';
    f.title = 'Spotify player';
    f.setAttribute('allow', SPOTIFY_ALLOW);
    f.setAttribute('loading', 'eager'); // never lazy: it is the whole point of the screen
    f.setAttribute('allowfullscreen', '');
    f.setAttribute('src', src);
    this.stage.appendChild(f);
    this.iframe = f;
  }

  private destroy(): void {
    const f = this.iframe;
    if (!f) return;
    this.iframe = null;
    // Navigate the frame away first so its document (audio, timers, memory) is released at
    // once, then drop the element itself.
    f.setAttribute('src', 'about:blank');
    f.remove();
  }
}
