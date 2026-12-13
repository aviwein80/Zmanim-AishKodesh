import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// The parser is plain ESM JavaScript shared with the weekly update script (Node, no build step).
import {
  buildSchedule,
  cleanLine,
  formatSchedule,
  mergeSchedules,
  normalizeHebrew,
  normalizeTime,
  parseNetzNote,
  parseShacharitCell,
  sameSchedule,
  seasonFromTitle,
} from '../scripts/lib/aishkodesh-parse.mjs';

const RAW = readFileSync(new URL('./fixtures/aishkodesh-condensed.txt', import.meta.url), 'utf8');
const LINES = RAW.split('\n').map(cleanLine);
const TEXT = LINES.join('\n');
const OPTS = { title: 'זמנים חורף תשפז.xlsx', now: new Date('2026-12-13T10:00:00Z'), updatedAt: '2026-12-13T10:00:00.000Z' };
const COMMITTED = JSON.parse(readFileSync(new URL('../public/shuls/aish-kodesh.json', import.meta.url), 'utf8'));

const PARSHIYOT = [
  ['Lech-Lecha', '2026-10-24'],
  ['Vayera', '2026-10-31'],
  ['Chayei Sara', '2026-11-07'],
  ['Toldot', '2026-11-14'],
  ['Vayetzei', '2026-11-21'],
  ['Vayishlach', '2026-11-28'],
  ['Vayeshev', '2026-12-05'],
  ['Miketz', '2026-12-12'],
  ['Vayigash', '2026-12-19'],
  ['Vayechi', '2026-12-26'],
  ['Shemot', '2027-01-02'],
  ['Vaera', '2027-01-09'],
  ['Bo', '2027-01-16'],
  ['Beshalach', '2027-01-23'],
  ['Yitro', '2027-01-30'],
  ['Mishpatim', '2027-02-06'],
  ['Terumah', '2027-02-13'],
  ['Tetzaveh', '2027-02-20'],
  ['Ki Tisa', '2027-02-27'],
];

/** The fixture line for a parsha (Hebrew name at the end of the row). */
const lineOf = (he: string): number => LINES.findIndex((l) => /\d:\d\d/.test(l) && l.trimEnd().endsWith(he));
const withLine = (he: string, edit: (l: string) => string): string => {
  const i = lineOf(he);
  if (i < 0) throw new Error(`no row for ${he}`);
  return LINES.map((l, k) => (k === i ? edit(l) : l)).join('\n');
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const entries = (list: any[], role: string) => list.filter((e) => e.role === role).map((e) => e.time);

describe('Aish Kodesh sheet parser — the live winter 5787 sheet', () => {
  const result = buildSchedule(TEXT, OPTS);
  const s = result.schedule;

  it('parses with no errors', () => {
    expect(result.errors).toEqual([]);
    expect(s).not.toBeNull();
  });

  it('finds all 19 parshiyot, Lech Lecha → Ki Tisa, matched to hebcal with their Shabbat dates', () => {
    expect(Object.keys(s.weeks)).toEqual(PARSHIYOT.map(([k]) => k));
    for (const [key, shabbat] of PARSHIYOT) {
      expect(s.weeks[key].shabbatDate, key).toBe(shabbat);
      const start = new Date(`${shabbat}T12:00:00Z`);
      start.setUTCDate(start.getUTCDate() - 6);
      expect(s.weeks[key].start, key).toBe(start.toISOString().slice(0, 10));
    }
    expect(s.validFrom).toBe('2026-10-18');
    expect(s.validThrough).toBe('2027-02-27');
    expect(s.seasonTitle).toBe('Winter 5787 · חורף תשפ״ז');
  });

  it('reads the Asara B’Tevet row (Sunday 20 Dec 2026)', () => {
    const fast = s.specialDays['asara-btevet'];
    expect(fast.date).toBe('2026-12-20');
    expect(fast.kind).toBe('fast');
    expect(entries(fast.entries, 'shacharit')).toEqual(['netz', '06:40', '08:15']);
    expect(fast.entries[0].offsetMin).toBe(-32);
    expect(entries(fast.entries, 'minchaGedola')).toEqual(['13:20']);
    expect(entries(fast.entries, 'mincha')).toEqual(['16:10']);
  });

  it('splits Shacharit "נץ, 8:15, 7:00\\6:50": netz minyan, 6:50 Mon & Thu, 7:00 other days, 8:15', () => {
    const w = s.weeks.Vayigash;
    const sh = w.weekday.filter((e: { role: string }) => e.role === 'shacharit');
    expect(sh.map((e: { time: string }) => e.time)).toEqual(['netz', '06:50', '07:00', '08:15']);
    expect(sh[0].offsetMin).toBe(-32);
    expect(sh[1].days).toEqual([1, 4]);
    expect(sh[2].days).toEqual([0, 2, 3, 5]);
    expect(sh[3].days).toBeUndefined();
  });

  it('reads every weekday, Friday and Shabbat column (Vayigash = the shul’s own weekly page)', () => {
    const w = s.weeks.Vayigash;
    expect(entries(w.weekday, 'minchaGedola')).toEqual(['13:20']);
    expect(entries(w.weekday, 'mincha')).toEqual(['16:30']);
    expect(entries(w.weekday, 'maariv')).toEqual(['17:10', '19:30', '21:15']);
    expect(entries(w.erevShabbat, 'kabbalatShabbat')).toEqual(['16:25']);
    expect(w.shabbat.map((e: { time: string }) => e.time)).toEqual(['05:45', '08:15', '13:20', '15:50', '17:20', '17:55']);
    expect(w.shabbat.map((e: { label: string }) => e.label)).toEqual(['Netz', 'Shacharit', 'Mincha Gedola', 'Mincha', 'Maariv', 'Maariv R"T']);
    expect(w.sheet).toEqual({ shkiah: '16:42', sofZmanShema: '09:05' });
  });

  it('every time is HH:MM (or a netz reference) and each day runs in order', () => {
    const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (const [key, w] of Object.entries<Record<string, Array<{ time: string; flagged?: boolean }>>>(s.weeks)) {
      for (const list of [w.weekday, w.erevShabbat, w.shabbat]) {
        for (const e of list) expect(e.time === 'netz' || hhmm.test(e.time), `${key} ${e.time}`).toBe(true);
      }
      const shabbat = w.shabbat.filter((e) => !e.flagged).map((e) => e.time);
      expect([...shabbat].sort(), key).toEqual(shabbat);
    }
  });

  it('marks only the "**" weeks (Rosh Chodesh / Chanukah) and only their Shacharit 7:00\\6:50', () => {
    const marked = Object.keys(s.weeks).filter((k) => s.weeks[k].marked);
    expect(marked).toEqual(['Toldot', 'Miketz', 'Terumah']);
    expect(s.weeks.Toldot.markedDates).toEqual(['2026-11-10', '2026-11-11']); // Rosh Chodesh Kislev
    expect(s.weeks.Miketz.markedDates).toEqual(['2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']); // Chanukah
    expect(s.weeks.Terumah.markedDates).toEqual(['2027-02-07', '2027-02-08']); // Rosh Chodesh Adar I
    const sh = s.weeks.Miketz.weekday.filter((e: { role: string }) => e.role === 'shacharit');
    expect(sh.map((e: { marked?: boolean }) => e.marked === true)).toEqual([false, true, true, false]);
  });

  it('flags exactly one value — Ki Tisa Shabbat Mincha 14:45 — without failing the sheet', () => {
    expect(result.flags).toHaveLength(1);
    expect(result.flags[0]).toMatchObject({ week: 'Ki Tisa', key: 'shabbat.mincha', value: '14:45' });
    const mincha = s.weeks['Ki Tisa'].shabbat.find((e: { role: string }) => e.role === 'mincha');
    expect(mincha).toMatchObject({ time: '14:45', flagged: true });
    expect(mincha.reason).toMatch(/out of sequence/);
    expect(s.validation.flagged).toHaveLength(1);
  });

  // Only while the published file is this sheet (the weekly workflow replaces it with newer ones).
  it.runIf(COMMITTED.sourceModified === '2026-10-18T11:40:30.000Z')('matches the committed public/shuls/aish-kodesh.json exactly (bar the timestamps)', () => {
    const fresh = buildSchedule(RAW, { ...OPTS, sourceModified: COMMITTED.sourceModified }).schedule;
    expect(sameSchedule(fresh, COMMITTED)).toBe(true);
  });

  it('formatSchedule round-trips and is stable', () => {
    const text = formatSchedule(s);
    expect(JSON.parse(text)).toEqual(s);
    expect(formatSchedule(JSON.parse(text))).toBe(text);
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('Aish Kodesh sheet parser — refuses a broken sheet', () => {
  const fails = (text: string, pattern: RegExp) => {
    const r = buildSchedule(text, OPTS);
    expect(r.schedule).toBeNull();
    expect(r.errors.join('\n')).toMatch(pattern);
  };

  it('a time that is not HH:MM', () => {
    fails(withLine('וירא', (l) => l.replace('16:00', '16:0O')), /"16:0O" is not a valid HH:MM/);
    fails(withLine('וירא', (l) => l.replace('21:15', '25:15')), /"25:15" is not a valid HH:MM/);
  });

  it('parsha rows out of order / not the parsha hebcal reads that week', () => {
    const a = lineOf('וירא');
    const b = lineOf('חיי שרה');
    const swapped = LINES.map((l, k) => (k === a ? LINES[b] : k === b ? LINES[a] : l)).join('\n');
    fails(swapped, /parsha rows/);
  });

  it('an unknown special row', () => {
    fails(TEXT.replace('עשרה בטבת', 'יום עיון'), /"יום עיון" is not a known day/);
  });

  it('a column missing from the layout', () => {
    fails(LINES.map((l) => l.replace(/^(\S+ +)/, '')).join('\n'), /no complete 16-column rows/);
  });

  it('the header no longer names the columns', () => {
    fails(TEXT.replace(/קבלת שבת/g, 'X'), /header is missing "קבלת שבת"/);
  });

  it('more than a handful of suspect values', () => {
    let text = TEXT;
    for (const he of ['וירא', 'ויצא', 'וישלח', 'וישב', 'שמות']) {
      const lines = text.split('\n');
      const i = lines.findIndex((l) => /\d:\d\d/.test(l) && l.trimEnd().endsWith(he));
      // Shabbat Mincha (third column) → two hours early.
      lines[i] = lines[i].replace(/^(\S+\s+\S+\s+)(\d{2}):(\d{2})/, (_m, pre, h, mm) => `${pre}${String(Number(h) - 2).padStart(2, '0')}:${mm}`);
      text = lines.join('\n');
    }
    fails(text, /6 values flagged \(more than 4\)/);
  });

  it('an empty or unrelated document', () => {
    fails('', /header is missing/);
    fails('Hello world 12:00', /header is missing/);
  });
});

describe('Aish Kodesh parser helpers', () => {
  it('normalizeTime', () => {
    expect(normalizeTime('9:37')).toBe('09:37');
    expect(normalizeTime('21:15')).toBe('21:15');
    expect(normalizeTime('24:00')).toBeNull();
    expect(normalizeTime('7:60')).toBeNull();
    expect(normalizeTime('abc')).toBeNull();
  });

  it('normalizeHebrew ignores maqaf, nikud and quotes', () => {
    expect(normalizeHebrew('לֶךְ־לְךָ')).toBe('לך לך');
    expect(normalizeHebrew('כי-תשא')).toBe('כי תשא');
    expect(normalizeHebrew('ר"ת')).toBe('רת');
  });

  it('parseShacharitCell', () => {
    const a = parseShacharitCell('נץ 8:15 , 7:00\\6:50 ,', 32);
    expect(a.errors).toEqual([]);
    expect(a.marked).toBe(false);
    expect(a.entries.map((e: { time: string }) => e.time)).toEqual(['netz', '06:50', '07:00', '08:15']);
    const b = parseShacharitCell('נץ 8:15 , **7:00\\6:50 ,', 32);
    expect(b.marked).toBe(true);
    expect(b.entries.filter((e: { marked?: boolean }) => e.marked).map((e: { time: string }) => e.time)).toEqual(['06:50', '07:00']);
    const fast = parseShacharitCell('נץ 8:15, 6:40 ,', 32, { split: false });
    expect(fast.entries.map((e: { time: string }) => e.time)).toEqual(['netz', '06:40', '08:15']);
    expect(parseShacharitCell('נץ 8:15 , 7:0x', 32).errors.length).toBeGreaterThan(0);
    expect(parseShacharitCell('', 32).errors).toContain('Shacharit cell is empty');
  });

  it('seasonFromTitle', () => {
    expect(seasonFromTitle('זמנים חורף תשפז.xlsx')).toMatchObject({ year: 5787, season: 'Winter' });
    expect(seasonFromTitle('something else')).toEqual({ year: null, season: null });
  });

  it('parseNetzNote reads the netz-minyan offsets from the weekly page', () => {
    const html = '<td>Netz Minyan:</td><td><b>Weekdays:</b> 32 mins. before neitz;&nbsp; <b>Shabbat:</b> 50 mins. before neitz</td>';
    expect(parseNetzNote(html)).toEqual({ weekday: 32, shabbat: 50 });
    expect(parseNetzNote('<p>no note</p>')).toBeNull();
    expect(parseNetzNote('Weekdays: 3 mins. before neitz; Shabbat: 50 mins.')).toBeNull();
  });

  it('sameSchedule ignores only updatedAt', () => {
    const s = buildSchedule(TEXT, OPTS).schedule;
    expect(sameSchedule(s, { ...s, updatedAt: 'later' })).toBe(true);
    expect(sameSchedule(s, { ...s, validThrough: '2027-03-06' })).toBe(false);
    expect(sameSchedule(s, null)).toBe(false);
  });

  it('mergeSchedules keeps this season’s current weeks when next season’s sheet is posted early', () => {
    const prev = buildSchedule(TEXT, OPTS).schedule;
    const next = {
      ...prev,
      validFrom: '2027-03-07',
      validThrough: '2027-07-31',
      weeks: { Vayakhel: { ...prev.weeks['Ki Tisa'], start: '2027-03-07', shabbatDate: '2027-03-13' } },
      specialDays: {},
    };
    // Mid-February: Ki Tisa week and Tetzaveh are still to come → carried over.
    const merged = mergeSchedules(prev, next, '2027-02-16');
    expect(Object.keys(merged.weeks)).toEqual(['Tetzaveh', 'Ki Tisa', 'Vayakhel']);
    expect(merged.validFrom).toBe('2027-02-14');
    expect(merged.validation.carriedOverWeeks).toBe(2);
    // Once the new sheet has started, it simply replaces the old one.
    expect(mergeSchedules(prev, next, '2027-03-08')).toBe(next);
    expect(mergeSchedules(null, next, '2027-02-16')).toBe(next);
  });
});
