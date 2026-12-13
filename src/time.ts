import { TZID } from './config';

/** A civil calendar date (month is 1–12). */
export interface YMD {
  y: number;
  m: number;
  d: number;
}

export interface ZonedParts extends YMD {
  hour: number;
  minute: number;
}

export type TimeFormat = '12h' | '24h';

export interface FormattedTime {
  main: string;
  suffix: string;
}

// Intl formatters are created once and reused for the lifetime of the page.
const partsFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZID,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});
const fmt24 = new Intl.DateTimeFormat('en-GB', {
  timeZone: TZID,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const fmt12 = new Intl.DateTimeFormat('en-US', {
  timeZone: TZID,
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});
const gregWeekdayFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZID, weekday: 'long' });
const gregDateFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZID,
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

/** Wall-clock parts of an instant in the board's timezone (independent of the device timezone). */
export function zonedParts(instant: number): ZonedParts {
  const out: ZonedParts = { y: 0, m: 0, d: 0, hour: 0, minute: 0 };
  for (const p of partsFmt.formatToParts(instant)) {
    switch (p.type) {
      case 'year':
        out.y = Number(p.value);
        break;
      case 'month':
        out.m = Number(p.value);
        break;
      case 'day':
        out.d = Number(p.value);
        break;
      case 'hour':
        out.hour = Number(p.value) % 24;
        break;
      case 'minute':
        out.minute = Number(p.value);
        break;
    }
  }
  return out;
}

/** The civil date (in the board's timezone) that contains `instant`. */
export function civilDate(instant: number): YMD {
  const p = zonedParts(instant);
  return { y: p.y, m: p.m, d: p.d };
}

export function addDays(ymd: YMD, days: number): YMD {
  const t = new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d + days));
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() };
}

export function ymdKey(ymd: YMD): string {
  return `${ymd.y}-${pad2(ymd.m)}-${pad2(ymd.d)}`;
}

/** 0 = Sunday … 6 = Saturday. */
export function weekday(ymd: YMD): number {
  return new Date(Date.UTC(ymd.y, ymd.m - 1, ymd.d)).getUTCDay();
}

/**
 * hebcal reads the *device-local* Y/M/D of a JS Date, so build a local-noon Date whose
 * local calendar date equals the board's civil date (noon avoids any DST edge).
 */
export function ymdToHebcalDate(ymd: YMD): Date {
  return new Date(ymd.y, ymd.m - 1, ymd.d, 12, 0, 0, 0);
}

export function formatTime(instant: number, format: TimeFormat): FormattedTime {
  if (format === '24h') return { main: fmt24.format(instant), suffix: '' };
  let hour = '';
  let minute = '';
  let period = '';
  for (const p of fmt12.formatToParts(instant)) {
    if (p.type === 'hour') hour = p.value;
    else if (p.type === 'minute') minute = p.value;
    else if (p.type === 'dayPeriod') period = p.value.toUpperCase();
  }
  return { main: `${hour}:${minute}`, suffix: period };
}

export function formatTimeString(instant: number, format: TimeFormat): string {
  const t = formatTime(instant, format);
  return t.suffix ? `${t.main} ${t.suffix}` : t.main;
}

export function formatGregorian(instant: number): { weekday: string; date: string } {
  return { weekday: gregWeekdayFmt.format(instant), date: gregDateFmt.format(instant) };
}

/**
 * Human-readable countdown / elapsed text (never colon "22:59" form):
 *   >= 1 h  → "1h 22m"   (no seconds)
 *   >= 1 m  → "22m 59s"
 *   <  1 m  → "45s"
 * Future spans (ms >= 0) round seconds *up* so a countdown reaches "0s" exactly at the zman;
 * elapsed spans (ms < 0) round down. The caller adds the "in" / "ago" wording.
 */
export function formatCountdown(ms: number): string {
  const total = ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}
