/**
 * Shul davening times — pure logic (no DOM, no network).
 *
 * A shul is a static JSON file under `public/shuls/` (listed in `shuls/index.json`), made by a
 * parser such as scripts/update-aishkodesh.mjs. Weeks are keyed by the hebcal parsha name and run
 * Sunday → Shabbat; `specialDays` (fast days …) replace the prayers they list on their date and
 * inherit the rest from the week. "netz" entries resolve to that day's sunrise at the shul,
 * computed offline with @hebcal/core (rounded up, as the board's Netz) plus `offsetMin`.
 */
import { HDate, Location, Zmanim, getSedra } from '@hebcal/core';
import {
  addDays,
  civilDate,
  formatCountdownMinutes,
  formatTimeIn,
  weekday,
  ymdKey,
  ymdToHebcalDate,
  zonedInstant,
  type TimeFormat,
  type YMD,
} from './time';

export type ShulRole = 'shacharit' | 'minchaGedola' | 'mincha' | 'maariv' | 'kabbalatShabbat';
const ROLES: readonly ShulRole[] = ['shacharit', 'minchaGedola', 'mincha', 'maariv', 'kabbalatShabbat'];

export interface ShulEntry {
  role: ShulRole;
  label: string;
  he: string;
  /** "HH:MM" (shul-local) or "netz" */
  time: string;
  /** With "netz": minutes relative to sunrise (e.g. -32) */
  offsetMin?: number;
  /** Weekday entries: 0 = Sunday … 5 = Friday (default Sunday–Friday) */
  days?: number[];
  /** Suspect value on the source sheet: never shown as a time, never "next" */
  flagged?: boolean;
  reason?: string;
  /** "**" on the sheet: may differ on Rosh Chodesh / Chanukah days (see week.markedDates) */
  marked?: boolean;
  /** Short qualifier, e.g. "Mon & Thu" */
  note?: string;
}

export interface ShulWeek {
  he: string;
  start: string;
  shabbatDate: string;
  marked: boolean;
  markedDates: string[];
  weekday: ShulEntry[];
  erevShabbat: ShulEntry[];
  shabbat: ShulEntry[];
}

export interface ShulSpecialDay {
  date: string;
  name: string;
  he: string;
  kind: 'fast' | 'holiday';
  entries: ShulEntry[];
}

export interface ShulLocation {
  lat: number;
  lon: number;
  tzid: string;
  il: boolean;
}

export interface ShulSchedule {
  id: string;
  name: string;
  hebrewName: string;
  city: string;
  sourceUrl: string;
  updatedAt: string;
  seasonTitle: string;
  validFrom: string;
  validThrough: string;
  location: ShulLocation;
  notes: { marked: string; flagged: string };
  weeks: Record<string, ShulWeek>;
  specialDays: Record<string, ShulSpecialDay>;
}

export interface ShulIndexEntry {
  id: string;
  name: string;
  hebrewName: string;
  city: string;
  file: string;
}

// ---------------------------------------------------------------------------- validation

const str = (v: unknown, max = 200): string => (typeof v === 'string' ? v.slice(0, max) : '');
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function parseEntry(raw: unknown): ShulEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const role = o.role as ShulRole;
  if (!ROLES.includes(role)) return null;
  const time = str(o.time, 5);
  const offset = Number(o.offsetMin ?? 0);
  if (time === 'netz') {
    if (!Number.isFinite(offset) || Math.abs(offset) > 180) return null;
  } else if (!HHMM.test(time)) {
    return null;
  }
  const e: ShulEntry = { role, label: str(o.label, 40) || role, he: str(o.he, 40), time };
  if (time === 'netz') e.offsetMin = offset;
  if (Array.isArray(o.days)) {
    const days = o.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
    if (days.length) e.days = days;
  }
  if (o.flagged === true) {
    e.flagged = true;
    e.reason = str(o.reason);
  }
  if (o.marked === true) e.marked = true;
  if (o.note) e.note = str(o.note, 24);
  return e;
}

const entries = (v: unknown): ShulEntry[] =>
  Array.isArray(v) ? v.map(parseEntry).filter((e): e is ShulEntry => e !== null) : [];

/** Validate an untrusted shul JSON; null when unusable. */
export function parseShulSchedule(raw: unknown): ShulSchedule | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const loc = (o.location ?? {}) as Record<string, unknown>;
  const lat = Number(loc.lat);
  const lon = Number(loc.lon);
  const tzid = str(loc.tzid, 64);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 66 || Math.abs(lon) > 180 || !tzid) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tzid });
  } catch {
    return null;
  }
  const weeks: Record<string, ShulWeek> = {};
  if (o.weeks && typeof o.weeks === 'object') {
    for (const [key, w] of Object.entries(o.weeks as Record<string, unknown>)) {
      if (!w || typeof w !== 'object') continue;
      const wk = w as Record<string, unknown>;
      const start = str(wk.start, 10);
      const shabbatDate = str(wk.shabbatDate, 10);
      if (!ISO_DATE.test(start) || !ISO_DATE.test(shabbatDate)) continue;
      weeks[key] = {
        he: str(wk.he, 40),
        start,
        shabbatDate,
        marked: wk.marked === true,
        markedDates: Array.isArray(wk.markedDates) ? wk.markedDates.filter((d): d is string => typeof d === 'string' && ISO_DATE.test(d)) : [],
        weekday: entries(wk.weekday),
        erevShabbat: entries(wk.erevShabbat),
        shabbat: entries(wk.shabbat),
      };
    }
  }
  if (!Object.keys(weeks).length) return null;
  const specialDays: Record<string, ShulSpecialDay> = {};
  if (o.specialDays && typeof o.specialDays === 'object') {
    for (const [key, d] of Object.entries(o.specialDays as Record<string, unknown>)) {
      if (!d || typeof d !== 'object') continue;
      const sd = d as Record<string, unknown>;
      const date = str(sd.date, 10);
      if (!ISO_DATE.test(date)) continue;
      specialDays[key] = {
        date,
        name: str(sd.name, 40),
        he: str(sd.he, 40),
        kind: sd.kind === 'holiday' ? 'holiday' : 'fast',
        entries: entries(sd.entries),
      };
    }
  }
  const notes = (o.notes ?? {}) as Record<string, unknown>;
  const dates = Object.values(weeks);
  return {
    id: str(o.id, 40),
    name: str(o.name, 40) || 'Shul',
    hebrewName: str(o.hebrewName, 40),
    city: str(o.city, 60),
    sourceUrl: str(o.sourceUrl, 300),
    updatedAt: str(o.updatedAt, 40),
    seasonTitle: str(o.seasonTitle, 80),
    validFrom: ISO_DATE.test(str(o.validFrom, 10)) ? str(o.validFrom, 10) : dates.reduce((m, w) => (w.start < m ? w.start : m), '9999'),
    validThrough: ISO_DATE.test(str(o.validThrough, 10)) ? str(o.validThrough, 10) : dates.reduce((m, w) => (w.shabbatDate > m ? w.shabbatDate : m), ''),
    location: { lat, lon, tzid, il: loc.il !== false },
    notes: { marked: str(notes.marked, 300), flagged: str(notes.flagged, 300) },
    weeks,
    specialDays,
  };
}

const SHUL_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SHUL_FILE = /^[a-z0-9][a-z0-9-]{0,39}\.json$/;

/** `shuls/index.json` → at most 12 well-formed entries (file names only: no paths). */
export function parseShulIndex(raw: unknown): ShulIndexEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ShulIndexEntry[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const o = e as Record<string, unknown>;
    const id = str(o.id, 40);
    const file = str(o.file, 46);
    if (!SHUL_ID.test(id) || !SHUL_FILE.test(file) || out.some((x) => x.id === id)) continue;
    out.push({ id, name: str(o.name, 40) || id, hebrewName: str(o.hebrewName, 40), city: str(o.city, 60), file });
    if (out.length >= 12) break;
  }
  return out;
}

// ---------------------------------------------------------------------------- days

export type ShulDayKind = 'weekday' | 'friday' | 'shabbat' | 'special';

export interface ShulItem {
  label: string;
  he: string;
  role: ShulRole;
  /** Start instant (ms, whole minute) */
  time: number;
  ymd: YMD;
  flagged: boolean;
  reason: string;
  /** Sheet "**" applies today (Rosh Chodesh / Chanukah) */
  marked: boolean;
  note: string;
  /** Time as printed on the sheet ("HH:MM"), or "" for a resolved netz */
  sheetTime: string;
  /** Resolved from sunrise ("netz" on the sheet) */
  fromNetz: boolean;
  /** Sunrise used for a netz entry (ms), else NaN */
  sunrise: number;
}

export interface ShulDay {
  key: string;
  ymd: YMD;
  kind: ShulDayKind;
  weekKey: string;
  week: ShulWeek;
  special: ShulSpecialDay | null;
  /** All minyanim of the day, chronological */
  items: ShulItem[];
}

const MINUTE = 60_000;
const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5];

/** Sunrise (exact ms) at the shul for a civil date; bounded cache (a few days). */
export class SunriseCache {
  private readonly loc: Location;
  private readonly map = new Map<string, number>();

  constructor(location: ShulLocation) {
    this.loc = new Location(location.lat, location.lon, location.il, location.tzid, 'shul', location.il ? 'IL' : 'XX', undefined, 0);
  }

  get(ymd: YMD): number {
    const key = ymdKey(ymd);
    let t = this.map.get(key);
    if (t === undefined) {
      t = new Zmanim(this.loc, ymdToHebcalDate(ymd), false).sunrise().getTime();
      if (this.map.size >= 8) this.map.delete(this.map.keys().next().value as string);
      this.map.set(key, t);
    }
    return t;
  }
}

/** The week (Sunday → Shabbat) containing `ymd`, matched by hebcal parsha and checked by date. */
export function findWeek(s: ShulSchedule, ymd: YMD): { key: string; week: ShulWeek } | null {
  const shabbat = addDays(ymd, 6 - weekday(ymd));
  const shabbatKey = ymdKey(shabbat);
  const hd = new HDate(ymdToHebcalDate(shabbat));
  const sedra = getSedra(hd.getFullYear(), s.location.il).lookup(hd);
  const name = sedra.chag ? '' : sedra.parsha.join('-');
  const byName = name ? s.weeks[name] : undefined;
  if (byName && byName.shabbatDate === shabbatKey) return { key: name, week: byName };
  // Holiday Shabbat (no parsha) or a key spelt differently: fall back to the date.
  for (const [key, week] of Object.entries(s.weeks)) {
    if (week.shabbatDate === shabbatKey) return { key, week };
  }
  return null;
}

function resolve(e: ShulEntry, ymd: YMD, tz: string, sun: SunriseCache, markedToday: boolean): ShulItem | null {
  let time: number;
  let sunrise = NaN;
  if (e.time === 'netz') {
    sunrise = sun.get(ymd);
    if (!Number.isFinite(sunrise)) return null;
    time = Math.ceil(sunrise / MINUTE) * MINUTE + (e.offsetMin ?? 0) * MINUTE;
  } else {
    time = zonedInstant(ymd, Number(e.time.slice(0, 2)), Number(e.time.slice(3, 5)), tz);
  }
  return {
    label: e.label,
    he: e.he,
    role: e.role,
    time,
    ymd,
    flagged: e.flagged === true,
    reason: e.reason ?? '',
    marked: e.marked === true && markedToday,
    note: e.note ?? '',
    sheetTime: e.time === 'netz' ? '' : e.time,
    fromNetz: e.time === 'netz',
    sunrise,
  };
}

/** Every minyan of one civil day at the shul (null when the schedule has no week for it). */
export function shulDay(s: ShulSchedule, ymd: YMD, sun: SunriseCache): ShulDay | null {
  const found = findWeek(s, ymd);
  if (!found) return null;
  const { key: weekKey, week } = found;
  const key = ymdKey(ymd);
  const wd = weekday(ymd);
  let base: ShulEntry[];
  let kind: ShulDayKind;
  if (wd === 6) {
    base = week.shabbat;
    kind = 'shabbat';
  } else {
    base = week.weekday.filter((e) => (e.days ?? ALL_WEEKDAYS).includes(wd));
    if (wd === 5) base = base.concat(week.erevShabbat);
    kind = wd === 5 ? 'friday' : 'weekday';
  }
  let special: ShulSpecialDay | null = null;
  for (const d of Object.values(s.specialDays)) if (d.date === key) special = d;
  if (special) {
    const replaced = new Set(special.entries.map((e) => e.role));
    base = special.entries.concat(base.filter((e) => !replaced.has(e.role)));
    kind = 'special';
  }
  const markedToday = week.marked && week.markedDates.includes(key);
  const items: ShulItem[] = [];
  for (const e of base) {
    const it = resolve(e, ymd, s.location.tzid, sun, markedToday);
    if (it) items.push(it);
  }
  items.sort((a, b) => a.time - b.time);
  return { key, ymd, kind, weekKey, week, special, items };
}

/** Small bounded per-shul cache so each day is resolved once, not every minute. */
export class ShulDayCache {
  readonly schedule: ShulSchedule;
  private readonly sun: SunriseCache;
  private readonly map = new Map<string, ShulDay | null>();

  constructor(schedule: ShulSchedule) {
    this.schedule = schedule;
    this.sun = new SunriseCache(schedule.location);
  }

  get(ymd: YMD): ShulDay | null {
    const key = ymdKey(ymd);
    if (this.map.has(key)) return this.map.get(key) ?? null;
    const day = shulDay(this.schedule, ymd, this.sun);
    if (this.map.size >= 6) this.map.delete(this.map.keys().next().value as string);
    this.map.set(key, day);
    return day;
  }
}

// ---------------------------------------------------------------------------- views

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Shabbat'];
const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Shabbat'];

export type ShulStatus = 'ok' | 'outdated' | 'notyet';

export interface ShulCardView {
  status: ShulStatus;
  /** 'shabbat': Friday all day and Shabbat until its last minyan (Kabbalat Shabbat + Shabbat) */
  mode: 'list' | 'shabbat';
  /** e.g. "Vayigash week", "Shabbat Vayigash", "Asara B'Tevet · Fast" */
  context: string;
  items: ShulItem[];
  /** Small day tag per item ("" = today), e.g. "Tomorrow", "Fri" */
  tags: string[];
  /** Index of the highlighted next minyan in `items`, -1 when none */
  nextIndex: number;
}

const isUpcoming = (now: number) => (it: ShulItem) => !it.flagged && it.time > now;

/** Kabbalat Shabbat (Friday) + the Shabbat minyanim of the week whose Shabbat is `sat`. */
function shabbatSequence(cache: ShulDayCache, sat: YMD): { items: ShulItem[]; parsha: string } | null {
  const satDay = cache.get(sat);
  if (!satDay) return null;
  const friDay = cache.get(addDays(sat, -1));
  const kab = friDay ? friDay.items.filter((it) => it.role === 'kabbalatShabbat') : [];
  return { items: kab.concat(satDay.items), parsha: satDay.weekKey };
}

function dayTag(today: YMD, ymd: YMD): string {
  const diff = Math.round((Date.UTC(ymd.y, ymd.m - 1, ymd.d) - Date.UTC(today.y, today.m - 1, today.d)) / 86_400_000);
  if (diff === 0) return '';
  if (diff === 1) return 'Tomorrow';
  return WEEKDAY_SHORT[weekday(ymd)];
}

/**
 * What a shul card shows at `now`.
 *  - Friday (all day) and Shabbat until its last minyan: Kabbalat Shabbat + the Shabbat
 *    minyanim — all of them with `wholeShabbat` (past ones dimmed), else the next `maxItems`.
 *  - Otherwise the next `maxItems` upcoming minyanim, rolling into the next days.
 *  - No week in the schedule → 'outdated' (after validThrough) / 'notyet' (before validFrom).
 */
export function getShulCard(cache: ShulDayCache, now: number, maxItems: number, wholeShabbat = false): ShulCardView {
  const s = cache.schedule;
  const today = civilDate(now, s.location.tzid);
  const todayKey = ymdKey(today);
  const wd = weekday(today);
  const empty = (status: ShulStatus): ShulCardView => ({ status, mode: 'list', context: '', items: [], tags: [], nextIndex: -1 });

  if (wd === 5 || wd === 6) {
    const sat = wd === 6 ? today : addDays(today, 1);
    const seq = shabbatSequence(cache, sat);
    if (seq) {
      const upcoming = seq.items.filter(isUpcoming(now));
      if (wd === 5 || upcoming.length) {
        const items = wholeShabbat ? seq.items : upcoming.slice(0, maxItems);
        const next = upcoming[0];
        return {
          status: 'ok',
          mode: 'shabbat',
          context: `Shabbat ${seq.parsha}`,
          items,
          // Friday: Kabbalat Shabbat is today, the rest is tagged "Shabbat"; on Shabbat itself the reverse.
          tags: items.map((it) => ((it.role === 'kabbalatShabbat') === (wd === 5) ? '' : wd === 5 ? 'Shabbat' : 'Fri')),
          nextIndex: next ? items.indexOf(next) : -1,
        };
      }
    }
  }

  const items: ShulItem[] = [];
  const tags: string[] = [];
  let firstDay: ShulDay | null = null;
  for (let d = 0; d < 3 && items.length < maxItems; d++) {
    const ymd = d === 0 ? today : addDays(today, d);
    const day = cache.get(ymd);
    if (!day) continue;
    for (const it of day.items) {
      if (items.length >= maxItems) break;
      if (!isUpcoming(now)(it)) continue;
      if (!firstDay) firstDay = day;
      items.push(it);
      tags.push(dayTag(today, ymd));
    }
  }
  if (!items.length || !firstDay) return empty(todayKey > s.validThrough || todayKey >= s.validFrom ? 'outdated' : 'notyet');
  const context = firstDay.special
    ? `${firstDay.special.name}${firstDay.special.kind === 'fast' ? ' · Fast' : ''}`
    : `${firstDay.weekKey} week`;
  return { status: 'ok', mode: 'list', context, items, tags, nextIndex: 0 };
}

/** Music mode's slim column: the single next minyan at the first shul. */
export interface NextMinyanView {
  status: ShulStatus;
  /** The next upcoming minyan (never a flagged one), or null when none */
  item: ShulItem | null;
  /** '' today, "Tomorrow", "Shabbat" or a short weekday */
  tag: string;
  /** e.g. "Vayigash week", "Erev Shabbat Vayigash", "Shabbat Vayigash", "Asara B'Tevet · Fast" */
  context: string;
  /** A flagged ("check") minyan that falls before `item` and was skipped, or null */
  skipped: ShulItem | null;
}

function minyanContext(day: ShulDay): string {
  if (day.special) return `${day.special.name}${day.special.kind === 'fast' ? ' · Fast' : ''}`;
  if (day.kind === 'shabbat') return `Shabbat ${day.weekKey}`;
  if (day.kind === 'friday') return `Erev Shabbat ${day.weekKey}`;
  return `${day.weekKey} week`;
}

/**
 * The next minyan, chronologically, across today and the next two days — built from the same
 * resolved shul days as the cards (Friday Shacharit / Mincha Gedola / Kabbalat Shabbat, the
 * Shabbat column, special days replacing roles, netz minyanim, "**" days). Flagged values are
 * never "next": they are skipped and reported in `skipped` so the card can say "check".
 * Nothing in the schedule → 'outdated' / 'notyet', exactly like getShulCard().
 */
export function getNextMinyan(cache: ShulDayCache, now: number): NextMinyanView {
  const s = cache.schedule;
  const today = civilDate(now, s.location.tzid);
  const todayKey = ymdKey(today);
  let skipped: ShulItem | null = null;
  for (let d = 0; d < 3; d++) {
    const ymd = d === 0 ? today : addDays(today, d);
    const day = cache.get(ymd);
    if (!day) continue;
    for (const it of day.items) {
      if (it.time <= now) continue;
      if (it.flagged) {
        if (!skipped) skipped = it;
        continue;
      }
      const tag = d === 0 ? '' : weekday(ymd) === 6 ? 'Shabbat' : dayTag(today, ymd);
      return { status: 'ok', item: it, tag, context: minyanContext(day), skipped };
    }
  }
  const status: ShulStatus = todayKey > s.validThrough || todayKey >= s.validFrom ? 'outdated' : 'notyet';
  return { status, item: null, tag: '', context: '', skipped: null };
}

/** Short "**" note for the slim card (the full text is in the expanded shul card). */
export const MARKED_NOTE = '** May differ today — check the shul’s notice';

/** Text of the slim card's small note line (pure, unit-tested). */
export function minyanNote(view: NextMinyanView, otherZone: boolean): string {
  const parts: string[] = [];
  if (view.context) parts.push(otherZone ? `${view.context} · local time` : view.context);
  if (view.item?.marked) parts.push(MARKED_NOTE);
  if (view.skipped) parts.push(`${view.skipped.label}: sheet says ${view.skipped.sheetTime} — check with the shul.`);
  return parts.join(' · ');
}

export interface ShulColumn {
  title: string;
  items: ShulItem[];
}

export interface ShulOverlayView {
  status: ShulStatus;
  left: ShulColumn;
  right: ShulColumn;
  /** The next upcoming minyan across both columns (highlighted), or null */
  next: ShulItem | null;
  notes: string[];
}

function dayTitle(day: ShulDay): string {
  if (day.special) return `${day.special.name}${day.special.kind === 'fast' ? ' · Fast day' : ''}`;
  if (day.kind === 'shabbat') return `Shabbat ${day.weekKey}`;
  return `${WEEKDAY_LONG[weekday(day.ymd)]} · ${day.weekKey}`;
}

/**
 * The expanded card: ALL of today's minyanim + this week's Shabbat (Kabbalat Shabbat and the
 * Shabbat minyanim). On Shabbat itself the second column is tomorrow (Sunday).
 */
export function getShulOverlay(cache: ShulDayCache, now: number): ShulOverlayView {
  const s = cache.schedule;
  const today = civilDate(now, s.location.tzid);
  const todayKey = ymdKey(today);
  const wd = weekday(today);
  const day = cache.get(today);
  const left: ShulColumn = day ? { title: `Today · ${dayTitle(day)}`, items: day.items } : { title: 'Today', items: [] };
  let right: ShulColumn = { title: '', items: [] };
  if (wd === 6) {
    const tomorrow = cache.get(addDays(today, 1));
    if (tomorrow) right = { title: `Tomorrow · ${dayTitle(tomorrow)}`, items: tomorrow.items };
  } else {
    const seq = shabbatSequence(cache, addDays(today, 6 - wd));
    // On Friday, Kabbalat Shabbat is already in today's column.
    if (seq) right = { title: `This Shabbat · ${seq.parsha}`, items: wd === 5 ? seq.items.filter((it) => it.role !== 'kabbalatShabbat') : seq.items };
  }
  const all = left.items.concat(right.items).filter(isUpcoming(now));
  let next: ShulItem | null = null;
  for (const it of all) if (!next || it.time < next.time) next = it;
  const notes: string[] = [];
  const shown = left.items.concat(right.items);
  for (const it of shown) {
    if (it.flagged) notes.push(`${it.label} ${it.sheetTime} (${WEEKDAY_SHORT[weekday(it.ymd)]}): ${s.notes.flagged || 'suspect value on the sheet.'}`);
  }
  if (shown.some((it) => it.marked) && s.notes.marked) notes.push(s.notes.marked);
  const status: ShulStatus = day || right.items.length ? 'ok' : todayKey > s.validThrough || todayKey >= s.validFrom ? 'outdated' : 'notyet';
  return { status, left, right, next, notes };
}

/** "13 Dec 2026" from an ISO timestamp ('' when invalid). */
export function formatUpdated(iso: string, timeZone: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(t);
}

/** One rendered card row: everything the DOM needs, as text (pure, unit-tested). */
export interface ShulRow {
  label: string;
  /** Day tag ("Tomorrow", "Fri"), '' for today */
  tag: string;
  main: string;
  suffix: string;
  /** "in 1h 12m" on the next minyan only */
  cd: string;
  isNext: boolean;
  isPast: boolean;
  flagged: boolean;
}

/** Card rows for a view: same 12h/24h setting as the board, minute countdown on the next one. */
export function shulRows(view: ShulCardView, now: number, fmt: TimeFormat, timeZone: string): ShulRow[] {
  return view.items.map((it, i) => {
    const t = formatTimeIn(it.time, fmt, timeZone);
    const isNext = i === view.nextIndex;
    return {
      label: it.marked ? `${it.label} **` : it.label,
      tag: view.tags[i] ?? '',
      main: it.flagged ? 'check' : t.main,
      suffix: it.flagged ? '' : t.suffix,
      cd: isNext ? `in ${formatCountdownMinutes(it.time - now)}` : '',
      isNext,
      isPast: !it.flagged && it.time <= now,
      flagged: it.flagged,
    };
  });
}
