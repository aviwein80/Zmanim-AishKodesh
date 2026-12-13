// @ts-check
/**
 * Aish Kodesh (Ramat Bet Shemesh) condensed season sheet → shul schedule JSON.
 *
 * Pure: takes the text that `pdftotext -layout condensed.pdf -` prints and returns the
 * schedule plus every problem found. No I/O here (scripts/update-aishkodesh.mjs does that), so
 * the parser is unit-tested against a saved copy of the real sheet (tests/shul-parser.test.ts).
 *
 * The sheet is one RTL table, one row per parsha (Sun–Sat week ending in that Shabbat), plus
 * occasional special rows (e.g. עשרה בטבת). Visual columns, left → right:
 *
 *   Shabbat: Maariv R"T | Maariv | Mincha (Ketana) | Mincha Gedola | Sof Zman K"Sh | Shacharit | Netz minyan
 *   Friday:  Shkiah | Kabbalat Shabbat
 *   Weekday: Maariv 3 | Maariv 2 | Maariv 1 | Mincha (Ketana) | Mincha Gedola | Shacharit ("נץ, 8:15, 7:00\6:50")
 *   Parsha name
 *
 * The shul's weekly page (times.html) explains the sheet's shorthand: "נץ" = the netz minyan,
 * which starts 32 min before sunrise on weekdays and 50 min before on Shabbat (the sheet prints
 * the Shabbat one as a time); "7:00\6:50" = 7:00 daily, 6:50 on Monday and Thursday; "**" marks
 * weeks with Rosh Chodesh / Chanukah, when Shacharit differs on those days.
 */
import { HDate, HebrewCalendar, Locale, Location, Zmanim, flags, gematriyaStrToNum, getSedra, months } from '@hebcal/core';

export const SCHEMA_VERSION = 1;

export const SHUL = Object.freeze({
  id: 'aish-kodesh',
  name: 'Aish Kodesh',
  hebrewName: 'אש קודש',
  city: 'Ramat Bet Shemesh',
  sourceUrl: 'https://www.aishkodesh.org.il/condensed.pdf',
  weeklyUrl: 'https://www.aishkodesh.org.il/times.html',
  // Bet Shemesh reference point (as the board's default location). The sheet's Shabbat netz
  // minyan equals this sea-level sunrise − 50 min to within a minute all season.
  location: Object.freeze({ lat: 31.747, lon: 34.9881, tzid: 'Asia/Jerusalem', il: true }),
});

/** Minutes before sunrise that the netz minyan starts (shul's weekly page; fallback values). */
export const DEFAULT_NETZ_OFFSETS = Object.freeze({ weekday: 32, shabbat: 50 });

const SUN_THU = [0, 1, 2, 3, 4];
const MON_THU = [1, 4];
const OTHER_WEEKDAYS = [0, 2, 3, 5];

/** A value off its column's seasonal trend by more than this is flagged, not shown. */
export const TREND_TOLERANCE_MIN = 20;
/** More flags than this means the layout probably shifted: fail instead of publishing. */
export const MAX_FLAGS = 4;

/**
 * Visual column order (left → right) of the sheet. `ref` lists the reference series a column
 * may track over the season (fixed clock time, sunrise or sunset); the best fit is picked per
 * column from the data itself.
 */
export const COLUMNS = Object.freeze([
  { key: 'shabbat.maarivRT', section: 'shabbat', role: 'maariv', label: 'Maariv R"T', he: 'מעריב ר״ת', day: 6 },
  { key: 'shabbat.maariv', section: 'shabbat', role: 'maariv', label: 'Maariv', he: 'מעריב', day: 6 },
  { key: 'shabbat.mincha', section: 'shabbat', role: 'mincha', label: 'Mincha', he: 'מנחה', day: 6 },
  { key: 'shabbat.minchaGedola', section: 'shabbat', role: 'minchaGedola', label: 'Mincha Gedola', he: 'מנחה גדולה', day: 6 },
  { key: 'shabbat.sofZmanShema', section: 'sheet', label: 'Sof Zman K"Sh', he: 'סוף זמן ק״ש', day: 6 },
  { key: 'shabbat.shacharit', section: 'shabbat', role: 'shacharit', label: 'Shacharit', he: 'שחרית', day: 6 },
  { key: 'shabbat.netz', section: 'shabbat', role: 'shacharit', label: 'Netz', he: 'נץ', day: 6 },
  { key: 'friday.shkiah', section: 'sheet', label: 'Shkiah', he: 'שקיעה', day: 5 },
  { key: 'friday.kabbalatShabbat', section: 'erevShabbat', role: 'kabbalatShabbat', label: 'Kabbalat Shabbat', he: 'קבלת שבת', day: 5 },
  { key: 'weekday.maariv3', section: 'weekday', role: 'maariv', label: 'Maariv', he: 'מעריב', day: 2, days: SUN_THU },
  { key: 'weekday.maariv2', section: 'weekday', role: 'maariv', label: 'Maariv', he: 'מעריב', day: 2, days: SUN_THU },
  { key: 'weekday.maariv1', section: 'weekday', role: 'maariv', label: 'Maariv', he: 'מעריב', day: 2, days: SUN_THU },
  { key: 'weekday.mincha', section: 'weekday', role: 'mincha', label: 'Mincha', he: 'מנחה', day: 2, days: SUN_THU },
  { key: 'weekday.minchaGedola', section: 'weekday', role: 'minchaGedola', label: 'Mincha Gedola', he: 'מנחה גדולה', day: 2 },
  { key: 'weekday.shacharit', section: 'weekday', role: 'shacharit', label: 'Shacharit', he: 'שחרית', day: 2 },
  { key: 'name', section: 'name' },
]);
const COL = Object.fromEntries(COLUMNS.map((c, i) => [c.key, i]));
const TIME_COLUMNS = COLUMNS.map((c, i) => i).filter((i) => COLUMNS[i].key !== 'name' && COLUMNS[i].key !== 'weekday.shacharit');

/** Expected chronological order inside each section (flagged entries are skipped). */
const SEQUENCES = Object.freeze([
  ['weekday.minchaGedola', 'weekday.mincha', 'weekday.maariv1', 'weekday.maariv2', 'weekday.maariv3'],
  ['weekday.minchaGedola', 'friday.kabbalatShabbat', 'friday.shkiah'],
  ['shabbat.netz', 'shabbat.shacharit', 'shabbat.minchaGedola', 'shabbat.mincha', 'shabbat.maariv', 'shabbat.maarivRT'],
]);

/** Special rows the sheet may carry, by their Hebrew name → hebcal holiday + JSON id. */
export const SPECIAL_DAYS = Object.freeze([
  { he: ['עשרה בטבת', 'י בטבת', 'צום עשרה בטבת'], id: 'asara-btevet', desc: "Asara B'Tevet", name: "Asara B'Tevet", kind: 'fast' },
  { he: ['תענית אסתר'], id: 'taanit-esther', desc: "Ta'anit Esther", name: "Ta'anit Esther", kind: 'fast' },
  { he: ['צום גדליה', 'צום גדליהו'], id: 'tzom-gedaliah', desc: 'Tzom Gedaliah', name: 'Tzom Gedaliah', kind: 'fast' },
  { he: ['שבעה עשר בתמוז', 'יז בתמוז', 'צום יז בתמוז'], id: 'tzom-tammuz', desc: 'Tzom Tammuz', name: 'Tzom Tammuz', kind: 'fast' },
  { he: ['תשעה באב', 'ט באב'], id: 'tisha-bav', desc: "Tish'a B'Av", name: "Tish'a B'Av", kind: 'fast' },
  { he: ['פורים'], id: 'purim', desc: 'Purim', name: 'Purim', kind: 'holiday' },
  { he: ['שושן פורים'], id: 'shushan-purim', desc: 'Shushan Purim', name: 'Shushan Purim', kind: 'holiday' },
]);

const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const NIKUD = /[\u0591-\u05c7]/g;
const TIME_RE = /^(\d{1,2}):(\d{2})$/;

/** Remove bidi controls / NBSP so column positions line up with the visual layout. */
export function cleanLine(line) {
  return line.replace(BIDI, '').replace(/\u00a0/g, ' ').replace(/\s+$/, '');
}

/** Hebrew name normaliser for matching ("לך־לך" = "לך לך", nikud and quotes ignored). */
export function normalizeHebrew(s) {
  return s
    .replace(/[\u05be\-–]/g, ' ') // maqaf first: it sits inside the nikud range
    .replace(NIKUD, '')
    .replace(/["'׳״]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "9:37" → "09:37"; null when not a valid 24h clock time. */
export function normalizeTime(raw) {
  const m = TIME_RE.exec(raw.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return `${h < 10 ? '0' : ''}${h}:${m[2]}`;
}

export function toMinutes(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** Split a layout line into cells (runs separated by 2+ spaces) with their character spans. */
function cellsOf(line) {
  const out = [];
  const re = /\S+(?: \S+)*/g;
  let m;
  while ((m = re.exec(line))) out.push({ text: m[0], start: m.index, end: m.index + m[0].length, mid: m.index + m[0].length / 2 });
  return out;
}

const isTimeCell = (t) => /^\d{1,2}:\d{2}$/.test(t);
const hasHebrew = (t) => /[\u05d0-\u05ea]/.test(t);

/**
 * Step 1 — layout → rows. Full rows (16 cells) define the column centres; any shorter row
 * (a special day) is mapped cell by cell to the nearest centre.
 *
 * @param {string} text  pdftotext -layout output
 */
export function parseLayout(text) {
  const errors = [];
  const lines = text.split(/\r?\n/).map(cleanLine).filter((l) => l.trim());
  const headerText = lines.filter((l) => !/\d:\d\d/.test(l)).join(' ');
  for (const word of ['פרשה', 'חול', 'שבת קודש', 'שחרית', 'מנחה', 'מעריב', 'קבלת שבת', 'שקיעה']) {
    if (!headerText.includes(word)) errors.push(`header is missing "${word}" — the sheet layout changed`);
  }
  const dataLines = lines.filter((l) => /\d:\d\d/.test(l));
  const parsed = dataLines.map((l) => cellsOf(l));
  const full = parsed.filter((cells) => cells.length === COLUMNS.length);
  if (full.length === 0) {
    errors.push(`no complete ${COLUMNS.length}-column rows found`);
    return { rows: [], errors };
  }
  const centres = COLUMNS.map((_, i) => full.reduce((s, cells) => s + cells[i].mid, 0) / full.length);
  const rows = [];
  for (let r = 0; r < parsed.length; r++) {
    const cells = parsed[r];
    const byCol = new Array(COLUMNS.length).fill(null);
    let bad = false;
    for (const c of cells) {
      let best = -1;
      let bestD = Infinity;
      centres.forEach((x, i) => {
        const d = Math.abs(x - c.mid);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (bestD > 6 || byCol[best] !== null) {
        errors.push(`row ${r + 1}: cell "${c.text}" does not line up with a column`);
        bad = true;
        continue;
      }
      byCol[best] = c.text;
    }
    if (bad) continue;
    const name = byCol[COL.name];
    if (!name || !hasHebrew(name)) {
      errors.push(`row ${r + 1}: no Hebrew name in the parsha column`);
      continue;
    }
    rows.push({ name: name.trim(), full: cells.length === COLUMNS.length, cells: byCol });
  }
  return { rows, errors };
}

/**
 * Shacharit cell: "נץ 8:15 , 7:00\6:50 ," (order varies; "**" marks a Rosh Chodesh week).
 * "A\B" = the later time daily, the earlier on Monday & Thursday (Torah reading).
 */
export function parseShacharitCell(cell, netzOffset, { split = true } = {}) {
  const errors = [];
  const entries = [];
  let marked = false;
  for (const rawTok of cell.split(/[,\s]+/).filter((t) => t && !/^\*+$/.test(t))) {
    // "**" sits on the time(s) it qualifies ("**7:00\6:50"); a bare "**" token marks the next one.
    const starred = rawTok.startsWith('*') || /\*\*\s*$/.test(cell.slice(0, cell.indexOf(rawTok)));
    const tok = rawTok.replace(/\*+/g, '');
    const before = entries.length;
    if (starred) marked = true;
    const markNew = () => {
      if (starred) for (let k = before; k < entries.length; k++) entries[k].marked = true;
    };
    if (tok === 'נץ' || tok === 'הנץ' || tok === 'ותיקין') {
      entries.push({ role: 'shacharit', label: 'Netz', he: 'נץ', time: 'netz', offsetMin: -netzOffset });
      markNew();
      continue;
    }
    const pair = tok.split(/[\\/]/);
    if (pair.length === 2 && split) {
      const a = normalizeTime(pair[0]);
      const b = normalizeTime(pair[1]);
      if (!a || !b) {
        errors.push(`Shacharit "${tok}" is not two HH:MM times`);
        continue;
      }
      const [early, late] = toMinutes(a) <= toMinutes(b) ? [a, b] : [b, a];
      entries.push({ role: 'shacharit', label: 'Shacharit', he: 'שחרית', time: early, days: MON_THU, note: 'Mon & Thu' });
      entries.push({ role: 'shacharit', label: 'Shacharit', he: 'שחרית', time: late, days: OTHER_WEEKDAYS });
      markNew();
      continue;
    }
    const t = normalizeTime(tok);
    if (!t) {
      errors.push(`Shacharit token "${tok}" not understood`);
      continue;
    }
    entries.push({ role: 'shacharit', label: 'Shacharit', he: 'שחרית', time: t });
    markNew();
  }
  if (!entries.length) errors.push('Shacharit cell is empty');
  entries.sort((x, y) => (x.time === 'netz' ? -1 : y.time === 'netz' ? 1 : toMinutes(x.time) - toMinutes(y.time)));
  return { entries, marked, errors };
}

// ------------------------------------------------------------------ calendar helpers (hebcal)

const pad = (n) => (n < 10 ? `0${n}` : String(n));
/** Local-noon Date for a civil date (hebcal reads the local Y/M/D of a Date). */
const dateOf = (y, m, d) => new Date(y, m - 1, d, 12, 0, 0, 0);
export const isoDate = (dt) => `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
const addDays = (dt, n) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n, 12, 0, 0, 0);

/** hebcal's parsha name(s) for a Shabbat ('' on a holiday Shabbat). */
export function parshaOn(sat, il) {
  const hd = new HDate(sat);
  const s = getSedra(hd.getFullYear(), il).lookup(hd);
  if (s.chag) return { en: '', he: '' };
  return {
    en: s.parsha.join('-'),
    he: s.parsha.map((p) => Locale.gettext(p, 'he-x-NoNikud')).join('-'),
  };
}

/** "זמנים חורף תשפז.xlsx" → { year: 5787, season: 'Winter' } (either may be null). */
export function seasonFromTitle(title) {
  const t = normalizeHebrew(title || '');
  const m = /ת[שת][א-ת]{0,2}/.exec(t.replace(/\s/g, ' '));
  let year = null;
  if (m) {
    const n = gematriyaStrToNum(m[0]);
    if (n >= 700 && n < 1000) year = 5000 + n;
  }
  const season = /חורף/.test(t) ? 'Winter' : /קיץ/.test(t) ? 'Summer' : null;
  return { year, season };
}

/**
 * Find the run of consecutive Shabbatot whose hebcal parshiyot match the sheet's rows.
 * Tries the title's Hebrew year first, then the years around `now`; picks the run nearest now.
 */
export function matchParshiyot(names, { il, titleYear, now }) {
  const wanted = names.map(normalizeHebrew);
  const nowHd = new HDate(now);
  const years = titleYear ? [titleYear] : [nowHd.getFullYear() - 1, nowHd.getFullYear(), nowHd.getFullYear() + 1];
  const runs = [];
  for (const y of years) {
    const first = new HDate(1, months.TISHREI, y).greg();
    let sat = dateOf(first.getFullYear(), first.getMonth() + 1, first.getDate());
    while (sat.getDay() !== 6) sat = addDays(sat, 1);
    for (let w = 0; w < 56; w++, sat = addDays(sat, 7)) {
      if (normalizeHebrew(parshaOn(sat, il).he) !== wanted[0]) continue;
      const shabbatot = [];
      let ok = true;
      for (let i = 0; i < wanted.length; i++) {
        const s = addDays(sat, 7 * i);
        const p = parshaOn(s, il);
        if (normalizeHebrew(p.he) !== wanted[i]) {
          ok = false;
          break;
        }
        shabbatot.push({ date: s, en: p.en, he: p.he });
      }
      if (ok) runs.push(shabbatot);
    }
  }
  if (!runs.length) return null;
  runs.sort((a, b) => Math.abs(a[0].date.getTime() - now.getTime()) - Math.abs(b[0].date.getTime() - now.getTime()));
  return runs[0];
}

/** Rosh Chodesh / Chanukah weekdays of a week (what "**" on the sheet refers to). */
export function specialWeekdays(sunday, il) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const d = addDays(sunday, i);
    const hd = new HDate(d);
    const evs = HebrewCalendar.getHolidaysOnDate(hd, il) || [];
    const rc = evs.some((e) => e.getFlags() & flags.ROSH_CHODESH);
    // Chanukah days 25 Kislev … 2/3 Tevet (Tevet follows Kislev in the same Hebrew year).
    const inSeason = hd.getMonth() === months.KISLEV || hd.getMonth() === months.TEVET;
    const k = inSeason ? hd.abs() - new HDate(25, months.KISLEV, hd.getFullYear()).abs() : -1;
    const chanukah = k >= 0 && k <= 7;
    if (rc || chanukah) out.push(isoDate(d));
  }
  return out;
}

/** Wall-clock minutes (in the shul's timezone) of sunrise / sunset on a civil date. */
function solarMinutes(location, tzid) {
  const loc = new Location(location.lat, location.lon, location.il, tzid, 'shul', location.il ? 'IL' : 'XX', undefined, 0);
  const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: tzid, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
  const mins = (ms) => {
    const [h, m, s] = fmt.format(ms).split(':').map(Number);
    return h * 60 + m + s / 60;
  };
  return (date) => {
    const z = new Zmanim(loc, date, false);
    return { netz: mins(z.sunrise().getTime()), shkiah: mins(z.sunset().getTime()) };
  };
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// ------------------------------------------------------------------ step 2: rows → schedule

/**
 * @param {string} text  pdftotext -layout output of condensed.pdf
 * @param {{ title?: string, sourceModified?: string|null, now?: Date, netzOffsets?: {weekday:number, shabbat:number}, updatedAt?: string }} [opts]
 * @returns {{ schedule: object|null, errors: string[], warnings: string[], flags: {week:string,key:string,value:string,reason:string}[], summary: object }}
 */
export function buildSchedule(text, opts = {}) {
  const now = opts.now || new Date();
  const netzOffsets = opts.netzOffsets || DEFAULT_NETZ_OFFSETS;
  const loc = SHUL.location;
  const errors = [];
  const warnings = [];
  const flagged = [];

  const layout = parseLayout(text);
  errors.push(...layout.errors);
  const weekRows = layout.rows.filter((r) => r.full);
  const specialRows = layout.rows.filter((r) => !r.full);
  if (weekRows.length === 0) errors.push('no parsha rows');
  if (errors.length) return { schedule: null, errors, warnings, flags: flagged, summary: {} };

  // Every cell must be a valid clock time.
  const values = weekRows.map((row, r) => {
    const v = {};
    for (const i of TIME_COLUMNS) {
      const raw = row.cells[i];
      const t = raw === null ? null : normalizeTime(raw);
      if (!t) errors.push(`${row.name}: ${COLUMNS[i].key} "${raw ?? ''}" is not a valid HH:MM time`);
      v[COLUMNS[i].key] = t;
    }
    return v;
  });

  // Parsha names ↔ hebcal, consecutive weeks.
  const { year: titleYear, season } = seasonFromTitle(opts.title || '');
  const run = matchParshiyot(
    weekRows.map((r) => r.name),
    { il: loc.il, titleYear, now },
  );
  if (!run) {
    errors.push(
      `parsha rows (${weekRows.map((r) => r.name).join(', ')}) do not match a run of consecutive Shabbatot in @hebcal/core${titleYear ? ` for ${titleYear}` : ''}`,
    );
  }
  if (errors.length || !run) return { schedule: null, errors, warnings, flags: flagged, summary: {} };

  // Trend check: each column follows a fixed time, sunrise or sunset all season; a value far
  // off the column's own trend is a typo (e.g. Ki Tisa Shabbat Mincha "14:45").
  const solar = solarMinutes(loc, loc.tzid);
  const solarByWeek = run.map((s) => {
    const sat = s.date;
    const tue = addDays(sat, -4);
    const fri = addDays(sat, -1);
    return { 6: solar(sat), 5: solar(fri), 2: solar(tue) };
  });
  const flagSet = new Set();
  const flagIt = (r, key, reason) => {
    const id = `${r}|${key}`;
    if (flagSet.has(id)) return;
    flagSet.add(id);
    flagged.push({ week: run[r].en, key, value: values[r][key], reason });
  };
  for (const i of TIME_COLUMNS) {
    const col = COLUMNS[i];
    const series = values.map((v) => toMinutes(v[col.key]));
    if (series.length < 5) break;
    let best = null;
    for (const ref of ['fixed', 'netz', 'shkiah']) {
      const offsets = series.map((m, r) => m - (ref === 'fixed' ? 0 : solarByWeek[r][col.day][ref]));
      const med = median(offsets);
      const mad = median(offsets.map((o) => Math.abs(o - med)));
      if (!best || mad < best.mad) best = { ref, offsets, med, mad };
    }
    best.offsets.forEach((o, r) => {
      if (Math.abs(o - best.med) > TREND_TOLERANCE_MIN) {
        const refName = best.ref === 'fixed' ? 'its usual time' : best.ref === 'netz' ? 'sunrise' : 'sunset';
        flagIt(r, col.key, `out of sequence: ${Math.round(Math.abs(o - best.med))} min off this column's trend (tracks ${refName})`);
      }
    });
    if (col.key === 'shabbat.netz') {
      const vsNetz = median(series.map((m, r) => m - Math.ceil(solarByWeek[r][6].netz)));
      if (Math.abs(vsNetz + netzOffsets.shabbat) > 2) {
        warnings.push(`Shabbat netz minyan is ${-vsNetz} min before sunrise, not ${netzOffsets.shabbat}`);
      }
    }
  }
  // Chronological order inside each section.
  values.forEach((v, r) => {
    for (const seq of SEQUENCES) {
      let prev = null;
      for (const key of seq) {
        if (flagSet.has(`${r}|${key}`)) continue;
        if (prev && toMinutes(v[key]) <= toMinutes(v[prev])) {
          flagIt(r, key, `out of sequence: ${v[key]} is not after ${COLUMNS[COL[prev]].label} ${v[prev]}`);
          continue;
        }
        prev = key;
      }
    }
  });
  if (flagged.length > MAX_FLAGS) {
    errors.push(`${flagged.length} values flagged (more than ${MAX_FLAGS}) — the columns probably shifted`);
  }

  // Weeks.
  const weeks = {};
  weekRows.forEach((row, r) => {
    const sat = run[r].date;
    const sunday = addDays(sat, -6);
    const v = values[r];
    const shach = parseShacharitCell(row.cells[COL['weekday.shacharit']], netzOffsets.weekday);
    for (const e of shach.errors) errors.push(`${row.name}: ${e}`);
    const entry = (key) => {
      const c = COLUMNS[COL[key]];
      const e = { role: c.role, label: c.label, he: c.he, time: v[key] };
      if (c.days) e.days = c.days;
      if (flagSet.has(`${r}|${key}`)) {
        e.flagged = true;
        e.reason = flagged.find((f) => f.week === run[r].en && f.key === key).reason;
      }
      return e;
    };
    const markedDates = shach.marked ? specialWeekdays(sunday, loc.il) : [];
    if (shach.marked && !markedDates.length) warnings.push(`${run[r].en}: "**" but no Rosh Chodesh / Chanukah weekday`);
    weeks[run[r].en] = {
      he: run[r].he.replace(/-/g, ' '),
      sheetName: row.name,
      start: isoDate(sunday),
      shabbatDate: isoDate(sat),
      marked: shach.marked,
      markedDates,
      weekday: [
        ...shach.entries,
        entry('weekday.minchaGedola'),
        entry('weekday.mincha'),
        entry('weekday.maariv1'),
        entry('weekday.maariv2'),
        entry('weekday.maariv3'),
      ],
      erevShabbat: [entry('friday.kabbalatShabbat')],
      shabbat: [
        entry('shabbat.netz'),
        entry('shabbat.shacharit'),
        entry('shabbat.minchaGedola'),
        entry('shabbat.mincha'),
        entry('shabbat.maariv'),
        entry('shabbat.maarivRT'),
      ],
      sheet: { shkiah: v['friday.shkiah'], sofZmanShema: v['shabbat.sofZmanShema'] },
    };
  });
  const validFrom = isoDate(addDays(run[0].date, -6));
  const validThrough = isoDate(run[run.length - 1].date);

  // Special rows (fast days …): weekday columns only; date from hebcal within the season.
  const specialDays = {};
  for (const row of specialRows) {
    const key = normalizeHebrew(row.name);
    const def = SPECIAL_DAYS.find((d) => d.he.some((h) => normalizeHebrew(h) === key));
    if (!def) {
      errors.push(`special row "${row.name}" is not a known day — extend SPECIAL_DAYS in the parser`);
      continue;
    }
    const evs = HebrewCalendar.calendar({
      start: addDays(run[0].date, -6),
      end: run[run.length - 1].date,
      il: loc.il,
    }).filter((e) => e.getDesc() === def.desc);
    if (evs.length !== 1) {
      errors.push(`special row "${row.name}": ${evs.length} matching ${def.desc} dates inside ${validFrom}…${validThrough}`);
      continue;
    }
    const date = evs[0].getDate().greg();
    const entries = [];
    row.cells.forEach((cell, i) => {
      if (cell === null || i === COL.name) return;
      const c = COLUMNS[i];
      if (c.key === 'weekday.shacharit') {
        const s = parseShacharitCell(cell, netzOffsets.weekday, { split: false });
        for (const e of s.errors) errors.push(`${row.name}: ${e}`);
        entries.push(...s.entries);
        return;
      }
      if (c.section !== 'weekday') {
        errors.push(`${row.name}: a value in the ${c.key} column is not supported for a special day`);
        return;
      }
      const t = normalizeTime(cell);
      if (!t) {
        errors.push(`${row.name}: ${c.key} "${cell}" is not a valid HH:MM time`);
        return;
      }
      entries.push({ role: c.role, label: c.label, he: c.he, time: t });
    });
    entries.sort((x, y) => (x.time === 'netz' ? -1 : y.time === 'netz' ? 1 : toMinutes(x.time) - toMinutes(y.time)));
    // In time order the prayers must also be in order: Shacharit → Mincha Gedola → Mincha → Maariv.
    const rank = { shacharit: 0, minchaGedola: 1, mincha: 2, maariv: 3 };
    const inOrder = entries.every((e, i) => i === 0 || rank[e.role] >= rank[entries[i - 1].role]);
    if (!inOrder || !entries.length) errors.push(`${row.name}: times are not in order`);
    specialDays[def.id] = {
      date: isoDate(dateOf(date.getFullYear(), date.getMonth() + 1, date.getDate())),
      name: def.name,
      he: row.name,
      kind: def.kind,
      entries,
    };
  }
  if (errors.length) return { schedule: null, errors, warnings, flags: flagged, summary: {} };

  const heYear = titleYear ? new HDate(1, months.TISHREI, titleYear).renderGematriya(true).split(' ').pop() : '';
  const seasonHe = season === 'Winter' ? 'חורף' : season === 'Summer' ? 'קיץ' : '';
  const seasonTitle = [season && titleYear ? `${season} ${titleYear}` : '', seasonHe && heYear ? `${seasonHe} ${heYear}` : '']
    .filter(Boolean)
    .join(' · ');

  const schedule = {
    schemaVersion: SCHEMA_VERSION,
    id: SHUL.id,
    name: SHUL.name,
    hebrewName: SHUL.hebrewName,
    city: SHUL.city,
    sourceUrl: SHUL.sourceUrl,
    sourceTitle: (opts.title || '').replace(/\.xlsx?$/i, ''),
    sourceModified: opts.sourceModified || null,
    updatedAt: opts.updatedAt || now.toISOString(),
    seasonTitle: seasonTitle || `${validFrom} – ${validThrough}`,
    validFrom,
    validThrough,
    location: { ...loc },
    netzMinyan: {
      weekdayMinutesBeforeSunrise: netzOffsets.weekday,
      shabbatMinutesBeforeSunrise: netzOffsets.shabbat,
      source: SHUL.weeklyUrl,
    },
    notes: {
      marked: "** Rosh Chodesh / Chanukah: Shacharit may be earlier on those days — check the shul's weekly notice.",
      flagged: 'Looks like a typo on the sheet (out of sequence) — check with the shul.',
    },
    weeks,
    specialDays,
    validation: {
      weeks: weekRows.length,
      specialDays: Object.keys(specialDays).length,
      flagged: flagged.map((f) => `${f.week} ${f.key} ${f.value}: ${f.reason}`),
    },
  };
  return {
    schedule,
    errors,
    warnings,
    flags: flagged,
    summary: { weeks: weekRows.length, specialDays: Object.keys(specialDays), validFrom, validThrough, flagged: flagged.length },
  };
}

/** times.html note "Weekdays: 32 mins. before neitz; Shabbat: 50 mins. before neitz" → offsets. */
export function parseNetzNote(html) {
  const m = /Weekdays:\s*(\d{1,2})\s*mins?\.?\s*before\s*nei?tz[^0-9]{0,40}?Shabbat:\s*(\d{1,2})\s*mins?/i.exec(
    html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '),
  );
  if (!m) return null;
  const weekday = Number(m[1]);
  const shabbat = Number(m[2]);
  if (weekday < 10 || weekday > 90 || shabbat < 10 || shabbat > 90) return null;
  return { weekday, shabbat };
}

/** Same content ignoring the timestamp (so an unchanged sheet never makes a commit). */
export function sameSchedule(a, b) {
  if (!a || !b) return false;
  const strip = (s) => JSON.stringify({ ...s, updatedAt: null });
  return strip(a) === strip(b);
}

/**
 * A new sheet replaces the old one, but weeks of the old sheet that are still current (or
 * upcoming before the new sheet starts) are kept, so posting next season's sheet early never
 * blanks the board for the rest of this season. Returns `next` unchanged when nothing carries.
 *
 * @param {any} prev  schedule currently published (or null)
 * @param {any} next  freshly parsed schedule
 * @param {string} todayIso  YYYY-MM-DD (shul timezone)
 */
export function mergeSchedules(prev, next, todayIso) {
  if (!prev || !prev.weeks || next.validFrom <= todayIso) return next;
  const lastWeekStart = (() => {
    const d = new Date(`${todayIso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - d.getUTCDay()); // this week's Sunday
    return d.toISOString().slice(0, 10);
  })();
  const weeks = {};
  let carried = 0;
  for (const [key, w] of Object.entries(prev.weeks)) {
    if (w.start >= lastWeekStart && w.shabbatDate < next.validFrom && !(key in next.weeks)) {
      weeks[key] = w;
      carried++;
    }
  }
  if (!carried) return next;
  const specialDays = {};
  for (const [key, d] of Object.entries(prev.specialDays || {})) {
    if (d.date >= lastWeekStart && d.date < next.validFrom && !(key in next.specialDays)) specialDays[key] = d;
  }
  const validFrom = Object.values(weeks).reduce((min, w) => (w.start < min ? w.start : min), next.validFrom);
  return {
    ...next,
    validFrom,
    weeks: { ...weeks, ...next.weeks },
    specialDays: { ...specialDays, ...next.specialDays },
    validation: { ...next.validation, carriedOverWeeks: carried, carriedFrom: prev.sourceTitle || prev.seasonTitle || '' },
  };
}

/** Pretty JSON with one minyan entry per line (readable diffs in the weekly commits). */
export function formatSchedule(schedule) {
  const json = JSON.stringify(schedule, null, 2).replace(/\{\n\s+"role"[^{}]*?\n\s+\}/g, (block) =>
    JSON.stringify(JSON.parse(block)).replace(/","/g, '", "').replace(/":/g, '": ').replace(/,(?=["\d])/g, ', '),
  );
  return `${json}\n`;
}
