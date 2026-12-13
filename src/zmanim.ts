import { CandleLightingEvent, Location, Zmanim, calendar, flags } from '@hebcal/core';
import { IN_ISRAEL, LATITUDE, LOCATION_NAME, LONGITUDE, TZID } from './config';
import { addDays, civilDate, ymdKey, ymdToHebcalDate, type YMD } from './time';

export type ZmanId =
  | 'alot'
  | 'misheyakir'
  | 'netz'
  | 'shmaMGA'
  | 'shmaGRA'
  | 'tfillaMGA'
  | 'tfillaGRA'
  | 'chatzot'
  | 'minchaGedola'
  | 'minchaKetana'
  | 'plag'
  | 'candles'
  | 'shkiah'
  | 'tzeit';

/** "up" = earliest-permitted zman (round seconds up); "down" = deadline (round down). */
export type Rounding = 'up' | 'down';

export interface ZmanDef {
  id: ZmanId;
  /** English name */
  en: string;
  /** Short qualifier shown after the name (MGA / GRA / Sunrise …) */
  q: string;
  /** Hebrew name */
  he: string;
  round: Rounding;
}

/** A second opinion shown alongside the main time (display only; never drives next/past/sort). */
export interface ZmanAlt {
  /** Short label for the list row, e.g. "72 min" */
  q: string;
  /** Full label for the hero / overlay, e.g. "MGA 72 min" */
  label: string;
  exact: number;
  time: number;
}

export interface Zman {
  id: ZmanId;
  en: string;
  q: string;
  he: string;
  /** Exact astronomical instant (ms, whole seconds) */
  exact: number;
  /** Displayed / effective instant: `exact` rounded to the minute per `round` */
  time: number;
  /** Secondary opinion (MGA 72 min on the MGA rows), else null */
  alt: ZmanAlt | null;
}

export interface DaySchedule {
  key: string;
  ymd: YMD;
  /** Chronological, 13 entries (14 on Erev Shabbat / Erev Yom Tov) */
  zmanim: Zman[];
  /** Exact solar anchors used by the arc + auto theme */
  netz: number;
  chatzot: number;
  shkiah: number;
}

/** Display order / definitions. Chronological sort is still applied per day. */
export const ZMAN_DEFS: readonly ZmanDef[] = [
  { id: 'alot', en: 'Alot HaShachar', q: '', he: 'עלות השחר', round: 'down' },
  { id: 'misheyakir', en: 'Misheyakir', q: 'Tallit & Tefillin', he: 'משיכיר', round: 'up' },
  { id: 'netz', en: 'Netz HaChama', q: 'Sunrise', he: 'הנץ החמה', round: 'up' },
  { id: 'shmaMGA', en: 'Sof Zman Kriat Shema', q: 'MGA 16.1°', he: 'סוף זמן ק״ש מג״א', round: 'down' },
  { id: 'shmaGRA', en: 'Sof Zman Kriat Shema', q: 'GRA', he: 'סוף זמן ק״ש גר״א', round: 'down' },
  { id: 'tfillaMGA', en: 'Sof Zman Tefillah', q: 'MGA 16.1°', he: 'סוף זמן תפילה מג״א', round: 'down' },
  { id: 'tfillaGRA', en: 'Sof Zman Tefillah', q: 'GRA', he: 'סוף זמן תפילה גר״א', round: 'down' },
  { id: 'chatzot', en: 'Chatzot', q: 'Midday', he: 'חצות היום', round: 'down' },
  { id: 'minchaGedola', en: 'Mincha Gedola', q: '', he: 'מנחה גדולה', round: 'up' },
  { id: 'minchaKetana', en: 'Mincha Ketana', q: '', he: 'מנחה קטנה', round: 'up' },
  { id: 'plag', en: 'Plag HaMincha', q: '', he: 'פלג המנחה', round: 'up' },
  { id: 'candles', en: 'Candle Lighting', q: '', he: 'הדלקת נרות', round: 'down' },
  { id: 'shkiah', en: 'Shkiah', q: 'Sunset', he: 'שקיעת החמה', round: 'down' },
  { id: 'tzeit', en: 'Tzeit HaKochavim', q: 'Nightfall', he: 'צאת הכוכבים', round: 'up' },
];

const DEF_BY_ID = new Map<ZmanId, ZmanDef>(ZMAN_DEFS.map((d) => [d.id, d]));
const ORDER = new Map<ZmanId, number>(ZMAN_DEFS.map((d, i) => [d.id, i]));

export const CANDLE_OPTIONS = [40, 20] as const;
export type CandleMins = (typeof CANDLE_OPTIONS)[number];

const MINUTE = 60_000;

/** Single shared hebcal Location (sea-level calculations, like most Israeli luachot). */
export const BOARD_LOCATION = new Location(
  LATITUDE,
  LONGITUDE,
  IN_ISRAEL,
  TZID,
  LOCATION_NAME,
  'IL',
  undefined,
  0,
);

export function roundToMinute(ms: number, round: Rounding): number {
  return round === 'up' ? Math.ceil(ms / MINUTE) * MINUTE : Math.floor(ms / MINUTE) * MINUTE;
}

function makeZman(id: ZmanId, exact: number, overrides?: Partial<Pick<Zman, 'q'>> & { round?: Rounding }): Zman {
  const def = DEF_BY_ID.get(id)!;
  const round = overrides?.round ?? def.round;
  return {
    id,
    en: def.en,
    q: overrides?.q ?? def.q,
    he: def.he,
    exact,
    time: roundToMinute(exact, round),
    alt: null,
  };
}

/** MGA row: main = 16.1° (as MyZmanim), secondary = fixed 72 minutes. Both are deadlines (round down). */
function makeMGA(id: 'shmaMGA' | 'tfillaMGA', exact161: number, exact72: number): Zman {
  const zm = makeZman(id, exact161);
  zm.alt = { q: '72 min', label: 'MGA 72 min', exact: exact72, time: roundToMinute(exact72, 'down') };
  return zm;
}

const HALF_HOUR = 30 * MINUTE;

interface CandleInfo {
  exact: number;
  afterTzeit: boolean;
}

/**
 * Candle lighting for this civil day, if any (Erev Shabbat / Erev Yom Tov).
 * hebcal also returns the "from nightfall" cases (Shabbat → Yom Tov, Rosh Hashana night 2).
 */
function findCandleLighting(date: Date, candleMins: number): CandleInfo | null {
  const events = calendar({
    start: date,
    end: date,
    location: BOARD_LOCATION,
    il: IN_ISRAEL,
    candlelighting: true,
    candleLightingMins: candleMins,
  });
  for (const ev of events) {
    if (ev instanceof CandleLightingEvent) {
      return {
        exact: ev.eventTime.getTime(),
        afterTzeit: (ev.getFlags() & flags.LIGHT_CANDLES_TZEIS) !== 0,
      };
    }
  }
  return null;
}

/** Compute the full chronological zmanim list for one civil day in Bet Shemesh. */
export function computeDay(ymd: YMD, candleMins: number): DaySchedule {
  const date = ymdToHebcalDate(ymd);
  const z = new Zmanim(BOARD_LOCATION, date, false);
  const netz = z.sunrise().getTime();
  const shkiah = z.sunset().getTime();
  const chatzot = z.chatzot().getTime();
  const tzeit = z.tzeit().getTime();

  const list: Zman[] = [
    makeZman('alot', z.alotHaShachar().getTime()),
    makeZman('misheyakir', z.misheyakir().getTime()),
    makeZman('netz', netz),
    makeMGA('shmaMGA', z.sofZmanShmaMGA16Point1().getTime(), z.sofZmanShmaMGA().getTime()),
    makeZman('shmaGRA', z.sofZmanShma().getTime()),
    makeMGA('tfillaMGA', z.sofZmanTfillaMGA16Point1().getTime(), z.sofZmanTfillaMGA().getTime()),
    makeZman('tfillaGRA', z.sofZmanTfilla().getTime()),
    makeZman('chatzot', chatzot),
    // MyZmanim "Lechumra": the later of Chatzot + 30 min and half a seasonal hour after Chatzot.
    makeZman('minchaGedola', Math.max(chatzot + HALF_HOUR, z.minchaGedola().getTime())),
    makeZman('minchaKetana', z.minchaKetana().getTime()),
    makeZman('plag', z.plagHaMincha().getTime()),
    makeZman('shkiah', shkiah),
    makeZman('tzeit', tzeit),
  ];

  // Tie-break order for equal minutes; "from Tzeit" candle lighting always sorts after Tzeit.
  const order = (zm: Zman): number => ORDER.get(zm.id)!;
  let candleOrder = ORDER.get('candles')!;
  const candles = findCandleLighting(date, candleMins);
  if (candles) {
    if (candles.afterTzeit) {
      candleOrder = ZMAN_DEFS.length;
      // hebcal rounds this event to the *nearest* minute, which can land up to 30 s before
      // nightfall. It is computed as tzeit(8.5°) — the same Tzeit as ours — so use our exact
      // value and round it up: never earlier than the Tzeit row.
      list.push(makeZman('candles', Math.max(candles.exact, tzeit), { q: 'from Tzeit', round: 'up' }));
    } else {
      list.push(makeZman('candles', candles.exact, { q: `${candleMins} min` }));
    }
  }
  const rank = (zm: Zman): number => (zm.id === 'candles' ? candleOrder : order(zm));
  list.sort((a, b) => a.time - b.time || rank(a) - rank(b));

  return { key: ymdKey(ymd), ymd, zmanim: list, netz, chatzot, shkiah };
}

/** Tiny bounded cache so a day is computed once, not every second. */
export class DayCache {
  private readonly map = new Map<string, DaySchedule>();
  private candleMins: number;
  private readonly max: number;

  constructor(candleMins: number, max = 4) {
    this.candleMins = candleMins;
    this.max = max;
  }

  setCandleMins(mins: number): void {
    if (mins !== this.candleMins) {
      this.candleMins = mins;
      this.map.clear();
    }
  }

  get(ymd: YMD): DaySchedule {
    const key = ymdKey(ymd);
    const hit = this.map.get(key);
    if (hit) return hit;
    const day = computeDay(ymd, this.candleMins);
    if (this.map.size >= this.max) {
      const oldest = this.map.keys().next().value;
      if (oldest !== undefined) this.map.delete(oldest);
    }
    this.map.set(key, day);
    return day;
  }

  get size(): number {
    return this.map.size;
  }
}

export interface BoardState {
  /** The civil day containing `now` */
  today: DaySchedule;
  /** The day whose zmanim the board shows (tomorrow once today's Tzeit has passed) */
  shown: DaySchedule;
  isTomorrow: boolean;
  /** Index into `shown.zmanim` of the next upcoming zman */
  nextIndex: number;
  next: Zman;
}

/**
 * Next upcoming zman. Once the last zman of the civil day (Tzeit) has passed, the board rolls
 * over to tomorrow's list, so the hero becomes tomorrow's Alot HaShachar.
 */
export function getBoardState(now: number, cache: DayCache): BoardState {
  const todayYmd = civilDate(now);
  const today = cache.get(todayYmd);
  const last = today.zmanim[today.zmanim.length - 1];
  const isTomorrow = now >= last.time;
  const shown = isTomorrow ? cache.get(addDays(todayYmd, 1)) : today;
  let nextIndex = shown.zmanim.findIndex((zm) => zm.time > now);
  if (nextIndex < 0) nextIndex = shown.zmanim.length - 1; // unreachable guard
  return { today, shown, isTomorrow, nextIndex, next: shown.zmanim[nextIndex] };
}

export interface SolarWindow {
  mode: 'day' | 'night';
  /** Netz (day) or Shkiah (night) */
  start: number;
  /** Chatzot (day) or Chatzot HaLayla (night) */
  mid: number;
  /** Shkiah (day) or next Netz (night) */
  end: number;
}

/**
 * Day: Netz → Chatzot → Shkiah. Night: Shkiah → Chatzot HaLayla → next Netz, where
 * Chatzot HaLayla is the midpoint of the night (same as hebcal's `chatzotNight()`).
 */
export function getSolarWindow(now: number, cache: DayCache): SolarWindow {
  const todayYmd = civilDate(now);
  const today = cache.get(todayYmd);
  if (now < today.netz) {
    const prev = cache.get(addDays(todayYmd, -1));
    return nightWindow(prev.shkiah, today.netz);
  }
  if (now < today.shkiah) {
    return { mode: 'day', start: today.netz, mid: today.chatzot, end: today.shkiah };
  }
  const next = cache.get(addDays(todayYmd, 1));
  return nightWindow(today.shkiah, next.netz);
}

function nightWindow(shkiah: number, netz: number): SolarWindow {
  return { mode: 'night', start: shkiah, mid: shkiah + Math.round((netz - shkiah) / 2), end: netz };
}
