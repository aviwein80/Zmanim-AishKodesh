import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseSettings } from '../src/settings';
import {
  ShulDayCache,
  SunriseCache,
  findWeek,
  formatUpdated,
  getShulCard,
  getShulOverlay,
  parseShulIndex,
  parseShulSchedule,
  shulDay,
  shulRows,
  type ShulCardView,
  type ShulItem,
  type ShulSchedule,
} from '../src/shul';
import { formatCountdownMinutes, formatTimeIn, type YMD } from '../src/time';
import { buildSchedule } from '../scripts/lib/aishkodesh-parse.mjs';

const TZ = 'Asia/Jerusalem';
const json = (path: string): unknown => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
// Frozen: the winter 5787 sheet as parsed from the fixture, so these date-specific tests keep
// passing after the weekly workflow publishes next season's sheet into public/shuls/.
const SHEET = readFileSync(new URL('./fixtures/aishkodesh-condensed.txt', import.meta.url), 'utf8');
const AISH = parseShulSchedule(
  buildSchedule(SHEET, { title: 'זמנים חורף תשפז.xlsx', now: new Date('2026-12-13T10:00:00Z'), updatedAt: '2026-12-13T16:22:46.165Z' }).schedule,
) as ShulSchedule;
const LIVE = parseShulSchedule(json('../public/shuls/aish-kodesh.json'));
const FIXTURE = parseShulSchedule(json('./fixtures/shuls-two/fixture-shul.json')) as ShulSchedule;

const at = (iso: string): number => Date.parse(iso);
const ymd = (iso: string): YMD => ({ y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), d: Number(iso.slice(8, 10)) });
const hhmm = (t: number): string => formatTimeIn(t, '24h', TZ).main;
const times = (items: ShulItem[]): string[] => items.map((it) => hhmm(it.time));
const labels = (items: ShulItem[]): string[] => items.map((it) => it.label);
const card = (iso: string, max = 4, whole = true, s = AISH): ShulCardView => getShulCard(new ShulDayCache(s), at(iso), max, whole);
const day = (iso: string) => {
  const d = shulDay(AISH, ymd(iso), new SunriseCache(AISH.location));
  if (!d) throw new Error(`no shul day ${iso}`);
  return d;
};

describe('shul JSON validation', () => {
  it('accepts the parsed winter sheet and the fixture shul', () => {
    expect(Object.keys(AISH.weeks)).toHaveLength(19);
    expect(AISH.validThrough).toBe('2027-02-27');
    expect(FIXTURE.name).toBe('Fixture Shul');
  });

  it('the published public/shuls/aish-kodesh.json is valid: Sunday → Shabbat weeks, times in order', () => {
    expect(LIVE).not.toBeNull();
    const s = LIVE as ShulSchedule;
    expect(s.id).toBe('aish-kodesh');
    const weeks = Object.values(s.weeks);
    expect(weeks.length).toBeGreaterThan(0);
    for (const w of weeks) {
      const start = new Date(`${w.start}T12:00:00Z`);
      expect(start.getUTCDay()).toBe(0);
      start.setUTCDate(start.getUTCDate() + 6);
      expect(start.toISOString().slice(0, 10)).toBe(w.shabbatDate);
      expect(w.shabbat.length + w.weekday.length).toBeGreaterThan(0);
      // Every week resolves to a full set of days with no NaN times.
      const cache = new ShulDayCache(s);
      for (let d = 0; d < 7; d++) {
        const date = new Date(`${w.start}T12:00:00Z`);
        date.setUTCDate(date.getUTCDate() + d);
        const sd = cache.get(ymd(date.toISOString().slice(0, 10)));
        expect(sd).not.toBeNull();
        for (const it of sd?.items ?? []) expect(Number.isFinite(it.time)).toBe(true);
      }
    }
  });

  it('rejects unusable files and drops bad entries', () => {
    expect(parseShulSchedule(null)).toBeNull();
    expect(parseShulSchedule({ location: { lat: 31.7, lon: 35, tzid: 'Not/AZone' }, weeks: { X: { start: '2026-12-13', shabbatDate: '2026-12-19' } } })).toBeNull();
    expect(parseShulSchedule({ location: { lat: 31.7, lon: 35, tzid: TZ }, weeks: {} })).toBeNull();
    const s = parseShulSchedule({
      location: { lat: 31.7, lon: 35, tzid: TZ },
      weeks: {
        Vayigash: {
          start: '2026-12-13',
          shabbatDate: '2026-12-19',
          weekday: [
            { role: 'shacharit', time: '07:00' },
            { role: 'shacharit', time: '25:00' },
            { role: 'party', time: '08:00' },
            { role: 'shacharit', time: 'netz', offsetMin: -999 },
          ],
        },
      },
    });
    expect(s?.weeks.Vayigash.weekday.map((e) => e.time)).toEqual(['07:00']);
    expect(s?.validFrom).toBe('2026-12-13');
    expect(s?.validThrough).toBe('2026-12-19');
  });

  it('index: well-formed entries only, file names without paths, no duplicates', () => {
    expect(parseShulIndex(json('../public/shuls/index.json'))).toEqual([
      { id: 'aish-kodesh', name: 'Aish Kodesh', hebrewName: 'אש קודש', city: 'Ramat Bet Shemesh', file: 'aish-kodesh.json' },
    ]);
    expect(parseShulIndex(json('./fixtures/shuls-two/index.json')).map((e) => e.id)).toEqual(['aish-kodesh', 'fixture-shul']);
    expect(
      parseShulIndex([
        { id: 'a', file: '../secret.json' },
        { id: 'b', file: 'https://evil.example/x.json' },
        { id: 'Bad Id', file: 'c.json' },
        { id: 'ok', file: 'ok.json' },
        { id: 'ok', file: 'ok2.json' },
      ]).map((e) => e.id),
    ).toEqual(['ok']);
    expect(parseShulIndex({})).toEqual([]);
    expect(parseShulIndex(Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, file: `s${i}.json` })))).toHaveLength(12);
  });
});

describe('parsha-week matching', () => {
  it('Sunday → Shabbat belongs to that Shabbat’s parsha (hebcal, Israel schedule)', () => {
    expect(findWeek(AISH, ymd('2026-12-13'))?.key).toBe('Vayigash');
    expect(findWeek(AISH, ymd('2026-12-18'))?.key).toBe('Vayigash');
    expect(findWeek(AISH, ymd('2026-12-19'))?.key).toBe('Vayigash');
    expect(findWeek(AISH, ymd('2026-12-20'))?.key).toBe('Vayechi');
    expect(findWeek(AISH, ymd('2026-10-18'))?.key).toBe('Lech-Lecha');
    expect(findWeek(AISH, ymd('2027-02-27'))?.key).toBe('Ki Tisa');
  });

  it('nothing outside the season', () => {
    expect(findWeek(AISH, ymd('2026-10-17'))).toBeNull();
    expect(findWeek(AISH, ymd('2027-02-28'))).toBeNull();
  });
});

describe('a shul day', () => {
  it('resolves the netz minyan from computed sunrise (weekdays: 32 min before, rounded-up sunrise)', () => {
    const sun = day('2026-12-13').items[0];
    expect(sun.fromNetz).toBe(true);
    expect(hhmm(sun.time)).toBe('06:00');
    expect(hhmm(Math.ceil(sun.sunrise / 60_000) * 60_000)).toBe('06:32');
    // Asara B'Tevet: the shul's own weekly page says 6:04.
    expect(hhmm(day('2026-12-20').items[0].time)).toBe('06:04');
  });

  it('Sunday: 7:00; Monday & Thursday: 6:50 (Torah reading)', () => {
    expect(times(day('2026-12-13').items)).toEqual(['06:00', '07:00', '08:15', '13:20', '16:30', '17:10', '19:30', '21:15']);
    expect(times(day('2026-12-14').items).slice(0, 3)).toEqual(['06:00', '06:50', '08:15']);
    expect(times(day('2026-12-17').items).slice(0, 3)).toEqual(['06:02', '06:50', '08:15']);
  });

  it('Friday: Shacharit, Mincha Gedola, Kabbalat Shabbat — no weekday Mincha / Maariv', () => {
    const fri = day('2026-12-18');
    expect(fri.kind).toBe('friday');
    expect(labels(fri.items)).toEqual(['Netz', 'Shacharit', 'Shacharit', 'Mincha Gedola', 'Kabbalat Shabbat']);
    expect(times(fri.items)).toEqual(['06:03', '07:00', '08:15', '13:20', '16:25']);
  });

  it('Shabbat: the Shabbat column as printed', () => {
    const sat = day('2026-12-19');
    expect(sat.kind).toBe('shabbat');
    expect(times(sat.items)).toEqual(['05:45', '08:15', '13:20', '15:50', '17:20', '17:55']);
  });

  it('Asara B’Tevet replaces Shacharit and Mincha and keeps the weekday Maariv', () => {
    const fast = day('2026-12-20');
    expect(fast.kind).toBe('special');
    expect(fast.special?.name).toBe("Asara B'Tevet");
    expect(labels(fast.items)).toEqual(['Netz', 'Shacharit', 'Shacharit', 'Mincha Gedola', 'Mincha', 'Maariv', 'Maariv', 'Maariv']);
    expect(times(fast.items)).toEqual(['06:04', '06:40', '08:15', '13:20', '16:10', '17:10', '19:30', '21:15']);
  });

  it('"**" applies only on the Rosh Chodesh / Chanukah dates of a marked week', () => {
    expect(day('2026-12-07').items.filter((it) => it.marked).map((it) => hhmm(it.time))).toEqual(['06:50']); // Chanukah
    expect(day('2026-11-10').items.some((it) => it.marked)).toBe(true); // Rosh Chodesh Kislev
    expect(day('2026-11-08').items.some((it) => it.marked)).toBe(false); // same week, ordinary day
  });
});

describe('shul card — 1 Shul (next 4)', () => {
  it('weekday morning: the next four, first highlighted with a minute countdown', () => {
    const v = card('2026-12-13T08:00:00+02:00');
    expect(v).toMatchObject({ status: 'ok', mode: 'list', context: 'Vayigash week', nextIndex: 0 });
    expect(times(v.items)).toEqual(['08:15', '13:20', '16:30', '17:10']);
    const rows = shulRows(v, at('2026-12-13T08:00:00+02:00'), '12h', TZ);
    expect(rows[0]).toMatchObject({ label: 'Shacharit', main: '8:15', suffix: 'AM', cd: 'in 15m', isNext: true, isPast: false });
    expect(rows[1]).toMatchObject({ main: '1:20', suffix: 'PM', cd: '' });
    expect(shulRows(v, at('2026-12-13T08:00:00+02:00'), '24h', TZ)[1]).toMatchObject({ main: '13:20', suffix: '' });
  });

  it('evening: rolls into tomorrow with a "Tomorrow" tag', () => {
    const v = card('2026-12-13T21:20:00+02:00');
    expect(times(v.items)).toEqual(['06:00', '06:50', '08:15', '13:20']);
    expect(v.tags).toEqual(['Tomorrow', 'Tomorrow', 'Tomorrow', 'Tomorrow']);
    expect(shulRows(v, at('2026-12-13T21:20:00+02:00'), '24h', TZ)[0].cd).toBe('in 8h 40m');
  });

  it('Friday (all day): Kabbalat Shabbat + every Shabbat minyan', () => {
    const v = card('2026-12-18T07:00:00+02:00');
    expect(v).toMatchObject({ mode: 'shabbat', context: 'Shabbat Vayigash' });
    expect(labels(v.items)).toEqual(['Kabbalat Shabbat', 'Netz', 'Shacharit', 'Mincha Gedola', 'Mincha', 'Maariv', 'Maariv R"T']);
    expect(times(v.items)).toEqual(['16:25', '05:45', '08:15', '13:20', '15:50', '17:20', '17:55']);
    expect(v.nextIndex).toBe(0);
    expect(v.tags).toEqual(['', 'Shabbat', 'Shabbat', 'Shabbat', 'Shabbat', 'Shabbat', 'Shabbat']);
  });

  it('Shabbat: same list, past minyanim dimmed, next highlighted', () => {
    const now = at('2026-12-19T10:00:00+02:00');
    const v = card('2026-12-19T10:00:00+02:00');
    expect(v.mode).toBe('shabbat');
    expect(labels(v.items)[v.nextIndex]).toBe('Mincha Gedola');
    const rows = shulRows(v, now, '24h', TZ);
    expect(rows.map((r) => r.isPast)).toEqual([true, true, true, false, false, false, false]);
    expect(v.tags[0]).toBe('Fri');
  });

  it('Motzei Shabbat: next is the fast day (Asara B’Tevet)', () => {
    const v = card('2026-12-19T18:00:00+02:00');
    expect(v).toMatchObject({ mode: 'list', context: "Asara B'Tevet · Fast" });
    expect(times(v.items)).toEqual(['06:04', '06:40', '08:15', '13:20']);
  });

  it('fast day afternoon', () => {
    expect(times(card('2026-12-20T12:00:00+02:00').items)).toEqual(['13:20', '16:10', '17:10', '19:30']);
  });

  it('Ki Tisa: the flagged 14:45 is shown as "check", never as next', () => {
    const noon = card('2027-02-27T12:00:00+02:00');
    const flagged = noon.items.findIndex((it) => it.flagged);
    expect(hhmm(noon.items[flagged].time)).toBe('14:45');
    expect(labels(noon.items)[noon.nextIndex]).toBe('Mincha Gedola');
    expect(shulRows(noon, at('2027-02-27T12:00:00+02:00'), '24h', TZ)[flagged]).toMatchObject({ main: 'check', isPast: false, flagged: true });
    const later = card('2027-02-27T14:00:00+02:00');
    expect(hhmm(later.items[later.nextIndex].time)).toBe('18:13');
  });

  it('after the sheet ends: out of date; before it starts: not yet', () => {
    expect(card('2027-02-27T19:00:00+02:00').status).toBe('outdated');
    expect(card('2027-03-02T09:00:00+02:00').status).toBe('outdated');
    expect(card('2026-10-01T09:00:00+02:00').status).toBe('notyet');
  });
});

describe('shul card — 2 Shuls (next 2 each)', () => {
  it('weekday: two upcoming minyanim per shul', () => {
    expect(times(card('2026-12-13T08:00:00+02:00', 2, false).items)).toEqual(['08:15', '13:20']);
    expect(times(card('2026-12-13T08:00:00+02:00', 2, false, FIXTURE).items)).toEqual(['16:20', '20:00']);
  });

  it('Friday: only the next two of Kabbalat Shabbat + Shabbat', () => {
    const v = card('2026-12-18T07:00:00+02:00', 2, false);
    expect(v.mode).toBe('shabbat');
    expect(labels(v.items)).toEqual(['Kabbalat Shabbat', 'Netz']);
    expect(v.tags).toEqual(['', 'Shabbat']);
    expect(labels(card('2026-12-18T07:00:00+02:00', 2, false, FIXTURE).items)).toEqual(['Kabbalat Shabbat', 'Shacharit']);
  });

  it('the fixture shul goes out of date on its own schedule', () => {
    expect(card('2026-12-27T09:00:00+02:00', 2, false, FIXTURE).status).toBe('outdated');
    expect(card('2026-12-27T09:00:00+02:00', 2, false).status).toBe('ok');
  });
});

describe('expanded shul card', () => {
  it('weekday: all of today + this Shabbat (with Kabbalat Shabbat)', () => {
    const o = getShulOverlay(new ShulDayCache(AISH), at('2026-12-13T08:00:00+02:00'));
    expect(o.left.title).toBe('Today · Sunday · Vayigash');
    expect(times(o.left.items)).toEqual(['06:00', '07:00', '08:15', '13:20', '16:30', '17:10', '19:30', '21:15']);
    expect(o.right.title).toBe('This Shabbat · Vayigash');
    expect(times(o.right.items)).toEqual(['16:25', '05:45', '08:15', '13:20', '15:50', '17:20', '17:55']);
    expect(o.next && hhmm(o.next.time)).toBe('08:15');
    expect(o.notes).toEqual([]);
  });

  it('Friday: Kabbalat Shabbat once (today), then the Shabbat minyanim', () => {
    const o = getShulOverlay(new ShulDayCache(AISH), at('2026-12-18T15:50:00+02:00'));
    expect(labels(o.left.items).pop()).toBe('Kabbalat Shabbat');
    expect(times(o.right.items)).toEqual(['05:45', '08:15', '13:20', '15:50', '17:20', '17:55']);
    expect(o.next?.role).toBe('kabbalatShabbat');
  });

  it('Shabbat: the second column is tomorrow', () => {
    const o = getShulOverlay(new ShulDayCache(AISH), at('2026-12-19T10:00:00+02:00'));
    expect(o.left.title).toBe('Today · Shabbat Vayigash');
    expect(o.right.title).toBe("Tomorrow · Asara B'Tevet · Fast day");
  });

  it('notes for the flagged value and for "**" days', () => {
    const kiTisa = getShulOverlay(new ShulDayCache(AISH), at('2027-02-22T09:00:00+02:00'));
    expect(kiTisa.notes.join(' ')).toMatch(/Mincha 14:45 \(Shabbat\)/);
    const chanukah = getShulOverlay(new ShulDayCache(AISH), at('2026-12-07T09:00:00+02:00'));
    expect(chanukah.notes.join(' ')).toMatch(/Rosh Chodesh \/ Chanukah/);
  });

  it('out of date after the season', () => {
    expect(getShulOverlay(new ShulDayCache(AISH), at('2027-03-02T09:00:00+02:00')).status).toBe('outdated');
  });
});

describe('formatting & settings', () => {
  it('minute countdowns never show seconds or a colon', () => {
    expect(formatCountdownMinutes(59_000)).toBe('1m');
    expect(formatCountdownMinutes(12 * 60_000)).toBe('12m');
    expect(formatCountdownMinutes(72 * 60_000)).toBe('1h 12m');
    expect(formatCountdownMinutes(-5)).toBe('0m');
  });

  it('"Updated" date', () => {
    expect(formatUpdated('2026-12-13T16:22:46.165Z', TZ)).toBe('13 Dec 2026');
    expect(formatUpdated('nope', TZ)).toBe('');
  });

  it('Shul display mode setting: 1 Shul by default', () => {
    expect(parseSettings({}).shulMode).toBe('1');
    expect(parseSettings({ shulMode: '2' }).shulMode).toBe('2');
    expect(parseSettings({ shulMode: 2 }).shulMode).toBe('2');
    expect(parseSettings({ shulMode: '3' }).shulMode).toBe('1');
  });
});
