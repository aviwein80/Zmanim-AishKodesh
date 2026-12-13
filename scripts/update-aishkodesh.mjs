#!/usr/bin/env node
/*
 * Weekly Aish Kodesh schedule update (run by .github/workflows/update-shul-times.yml).
 *
 *   node scripts/update-aishkodesh.mjs            download condensed.pdf, parse, validate, write
 *   node scripts/update-aishkodesh.mjs --check    same, but never write (exit 1 on any error)
 *   node scripts/update-aishkodesh.mjs --pdf file.pdf | --text file.txt   use a local copy
 *
 * Writes public/shuls/aish-kodesh.json (and makes sure public/shuls/index.json lists it) only
 * when every check passed AND the parsed content differs from what is published; otherwise the
 * last good JSON is left untouched. Exit code 1 = validation failed (nothing written).
 * In GitHub Actions it sets the step output `changed=true|false`.
 *
 * Needs `pdftotext` / `pdfinfo` (poppler-utils) unless --text is given.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_NETZ_OFFSETS, SHUL, buildSchedule, formatSchedule, mergeSchedules, parseNetzNote, sameSchedule } from './lib/aishkodesh-parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'public', 'shuls');
const OUT = join(OUT_DIR, `${SHUL.id}.json`);
const INDEX = join(OUT_DIR, 'index.json');
const TIMEOUT_MS = 30_000;

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const checkOnly = args.includes('--check');

function setOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

function fail(lines) {
  console.error('✗ Aish Kodesh schedule NOT updated:');
  for (const l of lines) console.error(`  - ${l}`);
  setOutput('changed', 'false');
  process.exit(1);
}

async function download(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'shul-times-updater' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return Buffer.from(await res.arrayBuffer());
  } finally {
    clearTimeout(timer);
  }
}

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** pdfinfo ModDate (falls back to CreationDate) → ISO, else null. */
function pdfDate(info) {
  const raw = /ModDate:\s*(.+)/.exec(info)?.[1]?.trim() || /CreationDate:\s*(.+)/.exec(info)?.[1]?.trim();
  if (!raw) return null;
  // pdfinfo -isodates prints "2026-10-18T14:40:30+03" (an offset without minutes).
  const t = Date.parse(raw.replace(/([+-]\d\d)$/, '$1:00').replace(/\s+UTC$/, ' GMT'));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

async function main() {
  const now = new Date();
  let text;
  let title = opt('--title') || '';
  let sourceModified = null;
  const tmp = mkdtempSync(join(tmpdir(), 'aishkodesh-'));
  try {
    if (opt('--text')) {
      text = readFileSync(opt('--text'), 'utf8');
    } else {
      const pdfPath = opt('--pdf') || join(tmp, 'condensed.pdf');
      if (!opt('--pdf')) {
        const pdf = await download(SHUL.sourceUrl);
        if (pdf.subarray(0, 5).toString('latin1') !== '%PDF-') fail([`${SHUL.sourceUrl} did not return a PDF`]);
        writeFileSync(pdfPath, pdf);
      }
      text = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' });
      try {
        const info = execFileSync('pdfinfo', ['-isodates', pdfPath], { encoding: 'utf8' });
        title = title || /Title:\s*(.+)/.exec(info)?.[1]?.trim() || '';
        sourceModified = pdfDate(info);
      } catch {
        /* metadata is optional */
      }
    }
  } catch (err) {
    fail([`could not read the sheet: ${err.message}`]);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const prev = readJson(OUT);
  // Netz-minyan offsets: the shul's weekly page states them; fall back to the last known values.
  let netzOffsets = prev?.netzMinyan
    ? { weekday: prev.netzMinyan.weekdayMinutesBeforeSunrise, shabbat: prev.netzMinyan.shabbatMinutesBeforeSunrise }
    : { ...DEFAULT_NETZ_OFFSETS };
  if (!opt('--text') && !opt('--pdf')) {
    try {
      const html = new TextDecoder('windows-1255').decode(await download(SHUL.weeklyUrl));
      const found = parseNetzNote(html);
      if (found) netzOffsets = found;
      else console.warn('! times.html has no netz-minyan note; keeping', netzOffsets);
    } catch (err) {
      console.warn(`! times.html unavailable (${err.message}); keeping`, netzOffsets);
    }
  }

  const result = buildSchedule(text, { title, sourceModified, now, netzOffsets });
  for (const w of result.warnings) console.warn(`! ${w}`);
  for (const f of result.flags) console.warn(`! flagged ${f.week} ${f.key} = ${f.value} (${f.reason}) — kept in JSON as flagged, not shown as a time`);
  if (result.errors.length || !result.schedule) fail(result.errors);

  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: SHUL.location.tzid }).format(now);
  let next = result.schedule;
  if (prev && prev.validFrom && next.validThrough < prev.validFrom) {
    fail([`the downloaded sheet (${next.validFrom}…${next.validThrough}) is older than the published one (${prev.validFrom}…)`]);
  }
  next = mergeSchedules(prev, next, todayIso);
  const s = result.summary;
  console.log(`✓ parsed ${s.weeks} weeks (${s.validFrom} … ${s.validThrough}), special days: ${s.specialDays.join(', ') || 'none'}, flagged: ${s.flagged}`);

  if (sameSchedule(prev, next)) {
    console.log('= no change: public/shuls/aish-kodesh.json is up to date');
    setOutput('changed', 'false');
    return;
  }
  if (checkOnly) {
    console.log('~ --check: content differs from the published JSON (not written)');
    setOutput('changed', 'false');
    return;
  }
  writeFileSync(OUT, formatSchedule(next));
  const index = readJson(INDEX);
  const list = Array.isArray(index) ? index.filter((e) => e && e.id !== SHUL.id) : [];
  list.unshift({ id: SHUL.id, name: SHUL.name, hebrewName: SHUL.hebrewName, city: SHUL.city, file: `${SHUL.id}.json` });
  if (!existsSync(INDEX) || JSON.stringify(index) !== JSON.stringify(list)) writeFileSync(INDEX, `${JSON.stringify(list, null, 2)}\n`);
  console.log(`✓ wrote ${OUT.slice(ROOT.length + 1)}`);
  setOutput('changed', 'true');
}

main().catch((err) => fail([err.stack || String(err)]));
