import { LOOKUP_TIMEOUT_MS } from './config';
import {
  MAX_ABS_LATITUDE,
  candleOffsetFor,
  formatCoords,
  isIsraelTz,
  isValidTimeZone,
  nearestPreset,
  parseLocation,
  type BoardLocation,
} from './location';

/**
 * Network-assisted location helpers for Settings: a one-time geolocation fix and a city search.
 * Free, key-less services only; everything degrades to an offline answer or a calm message.
 *   - City search:  Open-Meteo Geocoding API
 *   - Timezone:     Open-Meteo forecast `timezone=auto`
 *   - City name:    BigDataCloud client-side reverse geocoding
 */

export interface SearchResult {
  loc: BoardLocation;
  /** "Lakewood" */
  name: string;
  /** "New Jersey, United States" */
  sub: string;
}

/** A calm, user-facing one-liner. */
export class LookupError extends Error {}

export const SEARCH_LIMIT = 6;

export function searchUrl(query: string): string {
  return (
    'https://geocoding-api.open-meteo.com/v1/search' +
    `?name=${encodeURIComponent(query)}&count=${SEARCH_LIMIT}&language=en&format=json`
  );
}

export function timezoneUrl(lat: number, lon: number): string {
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto&current=is_day`;
}

export function reverseUrl(lat: number, lon: number): string {
  return `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&localityLanguage=en`;
}

/** Open-Meteo Geocoding → up to 6 usable results (bad rows and polar places are skipped). */
export function parseGeocoding(json: unknown): SearchResult[] {
  const rows = (json as { results?: unknown } | null)?.results;
  if (!Array.isArray(rows)) return [];
  const out: SearchResult[] = [];
  for (const r of rows) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim() : '';
    const tz = o.timezone;
    if (!name || !isValidTimeZone(tz)) continue;
    const il = isIsraelTz(tz);
    const loc = parseLocation({
      name,
      lat: o.latitude,
      lon: o.longitude,
      tzid: tz,
      il,
      defaultCandleOffset: candleOffsetFor(name, il),
    });
    if (!loc) continue;
    const parts: string[] = [];
    if (typeof o.admin1 === 'string' && o.admin1 && o.admin1 !== name) parts.push(o.admin1);
    if (typeof o.country === 'string' && o.country) parts.push(o.country);
    out.push({ loc, name, sub: parts.join(', ') });
    if (out.length >= SEARCH_LIMIT) break;
  }
  return out;
}

/** BigDataCloud reverse geocode → a friendly place name, or null. */
export function parseReverseName(json: unknown): string | null {
  if (!json || typeof json !== 'object') return null;
  const o = json as Record<string, unknown>;
  for (const k of ['city', 'locality', 'principalSubdivision']) {
    const v = o[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return null;
}

/** Open-Meteo `timezone=auto` → IANA zone, or null. */
export function parseTimezone(json: unknown): string | null {
  const tz = (json as { timezone?: unknown } | null)?.timezone;
  return isValidTimeZone(tz) && tz !== 'GMT' && tz !== 'UTC' ? tz : null;
}

export function deviceTimeZone(): string | null {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidTimeZone(tz) ? tz : null;
  } catch {
    return null;
  }
}

/**
 * Build the location for a geolocation fix. Online answers win; otherwise the nearest built-in
 * city (within 15 km) names it, else plain coordinates; the timezone falls back to the
 * device's own.
 */
export function locationFromFix(
  lat: number,
  lon: number,
  onlineName: string | null,
  onlineTz: string | null,
  deviceTz: string | null,
): BoardLocation {
  if (Math.abs(lat) > MAX_ABS_LATITUDE) throw new LookupError('Zmanim can’t be calculated this close to the poles.');
  const near = nearestPreset(lat, lon);
  const tzid = onlineTz || (near && near.tzid) || deviceTz || 'UTC';
  const name = onlineName || (near && near.name) || formatCoords(lat, lon);
  const il = isIsraelTz(tzid);
  const loc = parseLocation({ name, lat, lon, tzid, il, defaultCandleOffset: candleOffsetFor(name, il) });
  if (!loc) throw new LookupError('That position couldn’t be used — pick a city instead.');
  return loc;
}

const GEO_MESSAGES: Record<number, string> = {
  1: 'Location permission was declined — pick a city instead.',
  2: 'Your position isn’t available right now — pick a city instead.',
  3: 'Finding your position took too long — try again or pick a city.',
};

/**
 * One request at a time: starting a search or a fix cancels the previous one. Holds a single
 * AbortController and a single timeout handle.
 */
export class LocationLookup {
  private ctrl: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;

  cancel(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.ctrl) {
      const c = this.ctrl;
      this.ctrl = null;
      c.abort();
    }
  }

  private begin(): AbortController {
    this.cancel();
    const ctrl = new AbortController();
    this.ctrl = ctrl;
    this.timer = setTimeout(() => ctrl.abort(), LOOKUP_TIMEOUT_MS);
    return ctrl;
  }

  private end(ctrl: AbortController): boolean {
    const current = this.ctrl === ctrl;
    if (current) {
      clearTimeout(this.timer);
      this.timer = undefined;
      this.ctrl = null;
    }
    return current;
  }

  /** City search. Resolves null when superseded by a newer request. */
  async search(query: string): Promise<SearchResult[] | null> {
    const q = query.trim();
    if (q.length < 2) throw new LookupError('Type at least two letters of a city name.');
    if (!navigator.onLine) throw new LookupError('Search needs internet — pick from the built-in list.');
    const ctrl = this.begin();
    try {
      const res = await fetch(searchUrl(q), { signal: ctrl.signal, cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const results = parseGeocoding(await res.json());
      return this.end(ctrl) ? results : null;
    } catch (err) {
      if (!this.end(ctrl)) return null;
      if (err instanceof LookupError) throw err;
      throw new LookupError('Search didn’t answer — check the connection or pick a built-in city.');
    }
  }

  /** Ask for the position exactly once (never watches), then name it. Null when superseded. */
  async locate(): Promise<BoardLocation | null> {
    const geo = navigator.geolocation;
    if (!geo) throw new LookupError('Location isn’t available on this device — pick a city instead.');
    const ctrl = this.begin();
    let pos: GeolocationPosition;
    try {
      pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        geo.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: false,
          maximumAge: 10 * 60_000,
          timeout: LOOKUP_TIMEOUT_MS - 2_000,
        });
      });
    } catch (err) {
      if (!this.end(ctrl)) return null;
      const code = (err as { code?: number } | null)?.code ?? 2;
      throw new LookupError(GEO_MESSAGES[code] || GEO_MESSAGES[2]);
    }
    if (this.ctrl !== ctrl) return null;
    const { latitude: lat, longitude: lon } = pos.coords;
    let name: string | null = null;
    let tz: string | null = null;
    if (navigator.onLine) {
      const getJson = (url: string): Promise<unknown> =>
        fetch(url, { signal: ctrl.signal, cache: 'no-store' })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
      const [rev, tzJson] = await Promise.all([getJson(reverseUrl(lat, lon)), getJson(timezoneUrl(lat, lon))]);
      name = parseReverseName(rev);
      tz = parseTimezone(tzJson);
    }
    if (!this.end(ctrl)) return null;
    return locationFromFix(lat, lon, name, tz, deviceTimeZone());
  }
}
