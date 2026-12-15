/**
 * Spotify link → official embed URL. Pure (no DOM, no network), unit-tested.
 *
 * Accepts what people actually paste: share links (`?si=…`), localised paths
 * (`open.spotify.com/intl-he/playlist/…`), links without a scheme, embed links, a whole
 * `<iframe …>` embed snippet, and `spotify:<type>:<id>` URIs. Everything is rebuilt from the
 * validated type + 22-character base-62 id, so nothing else from the input reaches the page.
 */

export const SPOTIFY_TYPES = ['playlist', 'album', 'track', 'artist', 'show', 'episode'] as const;
export type SpotifyType = (typeof SPOTIFY_TYPES)[number];

export interface SpotifyLink {
  type: SpotifyType;
  id: string;
  /** https://open.spotify.com/embed/<type>/<id> — the iframe src */
  embedUrl: string;
  /** https://open.spotify.com/<type>/<id> — shown back in Settings */
  shareUrl: string;
  /** "Playlist", "Song", "Podcast" … */
  label: string;
}

export type SpotifyParse =
  | { ok: true; link: SpotifyLink }
  | { ok: false; reason: 'empty' | 'short-link' | 'unsupported' | 'invalid'; message: string };

const LABELS: Record<SpotifyType, string> = {
  playlist: 'Playlist',
  album: 'Album',
  track: 'Song',
  artist: 'Artist',
  show: 'Podcast',
  episode: 'Podcast episode',
};

const TYPE_ALT = SPOTIFY_TYPES.join('|');
/** Spotify ids are 22 characters of base 62. */
const ID = '[A-Za-z0-9]{22}';
/**
 * open.spotify.com (or play.spotify.com) + optional intl-xx/ + optional embed/ (or the old
 * embed-podcast/) + optional legacy user/<name>/ + <type>/<id>, ending at a non-id character.
 * The host must be a whole label: "xopen.spotify.com" or "open.spotify.com.evil.com" never match.
 */
const WEB_RE = new RegExp(
  `(?:^|[^A-Za-z0-9.-])(?:https?://)?(?:open|play)\\.spotify\\.com/` +
    `(?:intl-[A-Za-z]{2}(?:-[A-Za-z]{2,4})?/)?(?:embed(?:-podcast)?/)?(?:user/[^/?#\\s]+/)?` +
    `(${TYPE_ALT})/(${ID})(?![A-Za-z0-9])`,
  'i',
);
/** spotify:playlist:<id> (and the legacy spotify:user:<name>:playlist:<id>) */
const URI_RE = new RegExp(`(?:^|[^A-Za-z0-9])spotify:(?:user:[^:\\s]+:)?(${TYPE_ALT}):(${ID})(?![A-Za-z0-9])`, 'i');
/** A Spotify link of a kind the embed player cannot show (user profile, genre, Liked Songs …). */
const OTHER_SPOTIFY_RE = /(?:^|[^A-Za-z0-9.-])(?:https?:\/\/)?(?:open|play)\.spotify\.com\/|(?:^|[^A-Za-z0-9])spotify:/i;
const SHORT_RE = /(?:^|[^A-Za-z0-9.-])(?:https?:\/\/)?spotify\.link\//i;

export function spotifyLink(type: SpotifyType, id: string): SpotifyLink {
  return {
    type,
    id,
    embedUrl: `https://open.spotify.com/embed/${type}/${id}`,
    shareUrl: `https://open.spotify.com/${type}/${id}`,
    label: LABELS[type],
  };
}

export function parseSpotifyLink(input: unknown): SpotifyParse {
  const text = typeof input === 'string' ? input.trim().slice(0, 2000) : '';
  if (!text) return { ok: false, reason: 'empty', message: '' };
  const m = WEB_RE.exec(text) ?? URI_RE.exec(text);
  if (m) return { ok: true, link: spotifyLink(m[1].toLowerCase() as SpotifyType, m[2]) };
  if (SHORT_RE.test(text)) {
    return {
      ok: false,
      reason: 'short-link',
      message: 'Short spotify.link links can’t be read here — open it once, then copy the open.spotify.com link.',
    };
  }
  if (OTHER_SPOTIFY_RE.test(text)) {
    return {
      ok: false,
      reason: 'unsupported',
      message: 'That Spotify page can’t be played here — use a playlist, album, song, artist or podcast link.',
    };
  }
  return {
    ok: false,
    reason: 'invalid',
    message: 'That doesn’t look like a Spotify link — in Spotify tap Share → Copy link, then paste it here.',
  };
}
