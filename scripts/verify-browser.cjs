#!/usr/bin/env node
/*
 * Headless-browser verification for the Zmanim Board.
 *
 *   npm run build && npm run verify:browser
 *
 * Starts `vite preview` if nothing is listening, then for 800x480 and 1024x600:
 *   1. layout: zero horizontal/vertical overflow, nothing clipped or overlapping, at several
 *      simulated moments (day, night/rollover, Erev Shabbat, Rosh Hashana, Chanukah) and in
 *      every arc placement
 *   2. the live clock is the largest element, clearly bigger than the UP NEXT time; the
 *      countdown uses the human format ("1h 22m" / "22m 59s" / "45s", never "22:59")
 *   Layout is audited in auto-12h, light-12h and dark-24h.
 *   3. tapping a zman opens the enlarged card, which auto-dismisses after ~7 s; tap dismisses early
 *   4. offline restart: browser closed, relaunched with the network disabled (including the
 *      service worker's own fetches) → zmanim, dates and the sun/moon arc all render from the
 *      SW cache with zero console errors; then an in-place reload while offline (the 03:00 path)
 *
 * Requires Playwright (resolved globally or from node_modules). Screenshots → verify-output/.
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const URL_BASE = process.env.VERIFY_URL || 'http://localhost:4173/Zmanim1/';
const OUT = path.join(ROOT, 'verify-output');
const VIEWPORTS = [
  { width: 800, height: 480 },
  { width: 1024, height: 600 },
];
const MOMENTS = [
  ['weekday-morning', '2026-12-13T08:00:00+02:00'],
  ['night-rollover', '2026-12-13T21:10:00+02:00'],
  ['after-midnight', '2026-12-14T02:10:00+02:00'],
  ['erev-shabbat', '2026-12-18T15:50:00+02:00'],
  ['rosh-hashana-from-tzeit', '2026-09-12T19:10:00+03:00'],
  ['chanukah-rosh-chodesh', '2026-12-10T10:00:00+02:00'],
  ['summer-dst', '2027-06-21T05:00:00+03:00'],
  ['rh-5788-from-tzeit-edge', '2027-10-02T18:59:30+03:00'],
  ['erev-pesach-two-holidays', '2027-04-21T10:00:00+03:00'],
  ['under-a-minute', '2026-12-13T08:22:30+02:00'],
  ['midday-12h-two-digit-hour', '2026-12-13T12:44:00+02:00'],
];
// Settings variants audited at every moment (theme does not move layout, but cheap to cover).
const VARIANTS = [
  ['auto-12h', null],
  ['light-12h', { theme: 'light', timeFormat: '12h', candleMins: 40, arc: 'corner' }],
  ['dark-24h', { theme: 'dark', timeFormat: '24h', candleMins: 40, arc: 'corner' }],
];
const SETTINGS_KEY = 'zmanim-board:settings:v1';
const COUNTDOWN_RE = /^(\d+h \d+m|\d+m \d+s|\d+s)$/;

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}

async function isUp(url) {
  try {
    const res = await fetch(url);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer() {
  if (await isUp(URL_BASE)) return null;
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('dist/ missing — run `npm run build` first');
  }
  const child = spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', '4173', '--strictPort'], {
    cwd: ROOT,
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    if (await isUp(URL_BASE)) return child;
    await new Promise((r) => setTimeout(r, 250));
  }
  child.kill();
  throw new Error(`preview server did not start at ${URL_BASE}`);
}

function trackConsole(page, sink) {
  page.on('console', (m) => {
    // Append the source URL: "Failed to load resource" texts do not name it, and the online
    // check below ignores only weather-API network failures (Open-Meteo rate-limits shared IPs).
    if (m.type() === 'error') sink.push(`${m.text()}${m.location().url ? ` [${m.location().url}]` : ''}`);
  });
  page.on('pageerror', (e) => sink.push(`pageerror: ${e.message}`));
}

/** In-page layout audit. Returns a list of human-readable problems (empty = OK). */
function auditLayout() {
  const problems = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const de = document.documentElement;
  if (de.scrollWidth > vw) problems.push(`horizontal overflow ${de.scrollWidth} > ${vw}`);
  if (de.scrollHeight > vh) problems.push(`vertical overflow ${de.scrollHeight} > ${vh}`);

  const visible = (el) => {
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const label = (el) => `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ').join('.') : ''}`;
  const within = (inner, outer, tol = 0.75) =>
    inner.left >= outer.left - tol && inner.right <= outer.right + tol && inner.top >= outer.top - tol && inner.bottom <= outer.bottom + tol;
  const viewport = { left: 0, top: 0, right: vw, bottom: vh };

  // Every visible element of the board stays inside the viewport.
  for (const el of document.querySelectorAll('#app *')) {
    if (!visible(el) || el.closest('svg.sprite')) continue;
    if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
    if (!within(el.getBoundingClientRect(), viewport)) problems.push(`${label(el)} outside viewport`);
  }

  // No truncated text (ellipsis / hidden overflow) anywhere.
  for (const el of document.querySelectorAll('#app *')) {
    if (!visible(el) || el.closest('svg')) continue;
    const cs = getComputedStyle(el);
    if ((cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1) {
      problems.push(`${label(el)} text clipped (${el.scrollWidth} > ${el.clientWidth}): "${el.textContent.trim()}"`);
    }
  }

  // Text blocks stay inside their containers.
  const containers = [
    ['.hdr', '.hdr > *'],
    ['.left', '.left > *'],
    ['#hero', '#hero .hero-eyebrow, #hero .hero-name, #hero .hero-he, #hero .hero-time, #hero .hero-countdown'],
    ['#list', '#list .row'],
  ];
  for (const [outerSel, innerSel] of containers) {
    const outer = document.querySelector(outerSel).getBoundingClientRect();
    for (const el of document.querySelectorAll(innerSel)) {
      if (visible(el) && !within(el.getBoundingClientRect(), outer)) problems.push(`${label(el)} spills out of ${outerSel}`);
    }
  }
  // Inline text runs inside the hero must not overflow the hero horizontally.
  const hero = document.querySelector('#hero').getBoundingClientRect();
  for (const el of document.querySelectorAll('#hero span')) {
    if (visible(el) && el.getBoundingClientRect().right > hero.right + 0.75) problems.push(`${label(el)} wider than hero`);
  }

  // Rows: inside the list, not overlapping, name never collides with time.
  const rows = [...document.querySelectorAll('#list .row')].filter(visible).map((r) => ({ el: r, rect: r.getBoundingClientRect() }));
  rows.sort((a, b) => a.rect.top - b.rect.top);
  for (let i = 1; i < rows.length; i++) {
    if (rows[i].rect.top < rows[i - 1].rect.bottom - 0.75) problems.push(`rows overlap: ${rows[i - 1].el.dataset.id} / ${rows[i].el.dataset.id}`);
  }
  for (const { el, rect } of rows) {
    const name = el.querySelector('.row-name').getBoundingClientRect();
    const time = el.querySelector('.row-time').getBoundingClientRect();
    if (name.right > time.left - 2) problems.push(`row ${el.dataset.id}: name overlaps time`);
    for (const part of el.querySelectorAll('.row-en, .row-q, .row-time')) {
      const pr = part.getBoundingClientRect();
      if (pr.height > rect.height + 0.75) problems.push(`row ${el.dataset.id}: ${part.className} taller than row`);
    }
  }

  // Corner arc must not cover the countdown.
  const arc = document.querySelector('#arc');
  if (document.documentElement.dataset.arc === 'corner' && visible(arc)) {
    const a = arc.getBoundingClientRect();
    const c = document.querySelector('.hero-countdown').getBoundingClientRect();
    if (a.left < c.right && a.right > c.left && a.top < c.bottom && a.bottom > c.top) problems.push('corner arc overlaps countdown');
  }
  return problems;
}

/** Largest computed font size among visible text, and which element has it. */
function fontRanking() {
  const out = [];
  for (const el of document.querySelectorAll('#app *')) {
    if (el.closest('svg')) continue;
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none') continue;
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    out.push({ id: el.id || el.closest('[id]')?.id || el.className, cls: el.className, size: parseFloat(cs.fontSize), h: r.height });
  }
  out.sort((a, b) => b.size - a.size);
  return out.slice(0, 4);
}

async function launch(userDataDir, viewport, extra = {}) {
  return chromium.launchPersistentContext(userDataDir, {
    viewport,
    deviceScaleFactor: 1,
    serviceWorkers: 'allow',
    ...extra,
  });
}

async function verifyViewport(viewport) {
  const tag = `${viewport.width}x${viewport.height}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `zmanim-${tag}-`));
  const onlineErrors = [];

  // ---------------------------------------------------------------- online session
  let ctx = await launch(userDataDir, viewport);
  let page = ctx.pages()[0] || (await ctx.newPage());
  trackConsole(page, onlineErrors);
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13);
  // Make sure the precache has finished and the page is controlled before going offline later.
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload({ waitUntil: 'load' });
  }
  check(`${tag} service worker controls the page`, await page.evaluate(() => Boolean(navigator.serviceWorker.controller)));
  await page.screenshot({ path: path.join(OUT, `${tag}-live.png`) });

  // Layout at simulated moments, in each settings variant and arc placement.
  for (const [variant, stored] of VARIANTS) {
    await page.evaluate(([k, v]) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)), [SETTINGS_KEY, stored && JSON.stringify(stored)]);
    for (const [name, at] of MOMENTS) {
      await page.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#hero-time .t-main').textContent.length > 0);
      const placements = variant === 'auto-12h' ? ['corner', 'background', 'off'] : ['corner'];
      for (const placement of placements) {
        await page.evaluate((p) => (document.documentElement.dataset.arc = p), placement);
        const problems = await page.evaluate(auditLayout);
        check(`${tag} ${variant} ${name} [arc=${placement}] no overflow/clipping`, problems.length === 0, problems.slice(0, 4).join('; '));
      }
      await page.evaluate(() => (document.documentElement.dataset.arc = 'corner'));
      await page.screenshot({ path: path.join(OUT, `${tag}-${variant}-${name}.png`) });

      const ranking = await page.evaluate(fontRanking);
      const [top, second] = ranking;
      check(
        `${tag} ${variant} ${name} live clock is the largest element, UP NEXT time next`,
        top && top.id === 'clock' && second && second.id === 'hero-time' && top.size >= 1.4 * second.size,
        ranking.map((r) => `${r.id}:${r.size.toFixed(0)}px`).join(', '),
      );
      const cd = await page.textContent('#hero-cd');
      check(`${tag} ${variant} ${name} countdown is human-readable`, COUNTDOWN_RE.test(cd), `"IN ${cd}"`);
    }
  }
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);

  // Settings sheet fits; 24h toggle updates times.
  await page.goto(`${URL_BASE}?at=${encodeURIComponent('2026-12-13T13:00:00+02:00')}`, { waitUntil: 'load' });
  await page.click('#settings-btn');
  const sheet = await page.evaluate(() => {
    const r = document.querySelector('.sheet').getBoundingClientRect();
    return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
  });
  check(`${tag} settings sheet fits on screen`, sheet);
  await page.screenshot({ path: path.join(OUT, `${tag}-settings.png`) });
  await page.click('[data-setting="timeFormat"] [data-value="24h"]');
  const t24 = await page.textContent('.row[data-id="tzeit"] .t-main');
  await page.click('[data-setting="timeFormat"] [data-value="12h"]');
  const t12 = await page.textContent('.row[data-id="tzeit"] .t-main');
  check(`${tag} 12h/24h setting re-renders times`, /^1\d:\d\d$/.test(t24) && /^\d:\d\d$/.test(t12), `${t24} / ${t12}`);
  await page.click('#settings-done');

  // ---------------------------------------------------------------- tap-to-enlarge overlay
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13);
  const target = '.row[data-id="shmaGRA"]';
  const rowName = (await page.textContent(`${target} .row-en`)).trim();
  const rowTime = (await page.textContent(`${target} .t-main`)).trim();
  const t0 = Date.now();
  await page.click(target);
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 1000 });
  const ov = await page.evaluate(() => ({
    name: document.querySelector('#ov-name').textContent,
    time: document.querySelector('#ov-time .t-main').textContent,
    rel: document.querySelector('#ov-rel').textContent,
    card: document.querySelector('.card').getBoundingClientRect().toJSON(),
    timeSize: parseFloat(getComputedStyle(document.querySelector('#ov-time')).fontSize),
    vw: innerWidth,
    vh: innerHeight,
  }));
  check(`${tag} tapping a zman opens the enlarged card`, ov.name === rowName && ov.time === rowTime && ov.rel.length > 0, `${ov.name} ${ov.time} (${ov.rel})`);
  check(`${tag} enlarged card countdown is human-readable`, COUNTDOWN_RE.test(ov.rel.replace(/ ago$/, '')), ov.rel);
  check(
    `${tag} enlarged card fits on screen`,
    ov.card.left >= 0 && ov.card.top >= 0 && ov.card.right <= ov.vw && ov.card.bottom <= ov.vh,
    JSON.stringify(ov.card),
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-overlay.png`) });
  await page.waitForTimeout(Math.max(0, 6000 - (Date.now() - t0)));
  check(`${tag} card still open at 6 s`, await page.isVisible('#overlay'));
  await page.waitForSelector('#overlay', { state: 'hidden', timeout: 2500 });
  const elapsed = (Date.now() - t0) / 1000;
  check(`${tag} card auto-dismisses after ~7 s`, elapsed >= 6.9 && elapsed <= 8.5, `${elapsed.toFixed(2)} s`);

  await page.click('#hero');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 1000 });
  const heroOk = (await page.textContent('#ov-name')) === (await page.textContent('#hero-name'));
  await page.mouse.click(10, 10);
  await page.waitForSelector('#overlay', { state: 'hidden', timeout: 1000 });
  check(`${tag} hero tap opens the next zman; tapping anywhere dismisses early`, heroOk);

  check(
    `${tag} online session console clean`,
    onlineErrors.filter((e) => !/open-meteo/i.test(e)).length === 0,
    onlineErrors.join(' | '),
  );

  // Network drops while the board is running, then it reloads in place (the 03:00 safety net).
  // This path — not a cold restart — is where a cache miss (e.g. `Vary: Origin`) blanks the page.
  const dropErrors = [];
  trackConsole(page, dropErrors);
  await ctx.setOffline(true);
  await page.evaluate(() => location.reload());
  let dropOk = true;
  try {
    await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 });
  } catch {
    dropOk = false;
  }
  const drop = await page.evaluate(() => ({
    rows: document.querySelectorAll('#list .row:not([hidden])').length,
    clock: document.querySelector('#clock .t-main')?.textContent || '',
  }));
  check(
    `${tag} network drop + in-place reload keeps the board`,
    dropOk && drop.rows >= 13 && drop.clock && dropErrors.length === 0,
    `${drop.rows} rows, clock "${drop.clock}"${dropErrors.length ? ' | ' + dropErrors.join(' | ') : ''}`,
  );
  await ctx.setOffline(false);
  await ctx.close();

  // ---------------------------------------------------------------- offline restart
  const offlineErrors = [];
  ctx = await launch(userDataDir, viewport, { offline: true });
  // Launch-time `offline` does not cover fetches made *by the service worker*; this does, so a
  // cache miss can no longer be silently served from the live server.
  await ctx.setOffline(true);
  page = ctx.pages()[0] || (await ctx.newPage());
  trackConsole(page, offlineErrors);
  const leaked = [];
  page.on('response', (r) => {
    if (r.url().startsWith(URL_BASE) && !r.fromServiceWorker()) leaked.push(r.url().slice(URL_BASE.length) || '/');
  });
  const readOffline = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('#list .row:not([hidden])')];
    const arc = document.querySelector('#arc');
    const body = document.querySelector('#arc-body').getAttribute('transform') || '';
    const m = body.match(/translate\(([-\d.]+) ([-\d.]+)\)/);
    const progress = Number(arc.dataset.progress);
    const night = arc.classList.contains('is-night');
    const shown = getComputedStyle(document.querySelector(night ? '.moon-g' : '.sun-g')).display !== 'none';
    return {
      online: navigator.onLine,
      rows: rows.length,
      filled: rows.filter((r) => /\d:\d\d/.test(r.querySelector('.t-main').textContent)).length,
      heb: document.querySelector('#heb-he').textContent,
      hebEn: document.querySelector('#heb-en').textContent,
      greg: document.querySelector('#greg-date').textContent,
      parsha: document.querySelector('#parsha-en').textContent,
      hero: document.querySelector('#hero-time .t-main').textContent,
      arcOk: Boolean(m) && progress >= 0 && progress <= 1 && shown,
      arc: `${body} p=${progress} ${night ? 'moon' : 'sun'}`,
    };
  });
  const waitRows = () =>
    page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 });
  await page.goto(URL_BASE, { waitUntil: 'load' });
  await waitRows();
  await page.waitForTimeout(1500); // let timers / weather / wake-lock code run while offline
  const off = await readOffline();
  check(`${tag} offline restart: network really disabled`, off.online === false);
  check(`${tag} offline restart: every app file served by the SW cache`, leaked.length === 0, leaked.join(', '));
  check(`${tag} offline restart: all zmanim render`, off.rows >= 13 && off.filled === off.rows, `${off.filled}/${off.rows}`);
  check(`${tag} offline restart: dates + parsha render`, off.heb && off.hebEn && off.greg && off.parsha && off.hero, `${off.heb} | ${off.hebEn} | ${off.greg} | ${off.parsha}`);
  check(`${tag} offline restart: sun/moon arc renders`, off.arcOk, off.arc);
  const offProblems = await page.evaluate(auditLayout);
  check(`${tag} offline restart: no overflow/clipping`, offProblems.length === 0, offProblems.join('; '));
  await page.screenshot({ path: path.join(OUT, `${tag}-offline.png`) });
  check(`${tag} offline restart: zero console errors`, offlineErrors.length === 0, offlineErrors.join(' | '));

  // In-place reload while still offline — what the 03:00 memory-hygiene reload does.
  await page.reload({ waitUntil: 'load' });
  let reloadOk = true;
  try {
    await waitRows();
  } catch {
    reloadOk = false;
  }
  const off2 = await readOffline();
  check(
    `${tag} offline in-place reload renders the full board`,
    reloadOk && off2.filled === off2.rows && off2.rows >= 13 && off2.heb && off2.greg && off2.arcOk,
    `${off2.filled}/${off2.rows} | ${off2.heb} | ${off2.greg}`,
  );
  check(`${tag} offline reload: still zero console errors, nothing from the network`, offlineErrors.length === 0 && leaked.length === 0, [...offlineErrors, ...leaked].join(' | '));
  await ctx.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await ensureServer();
  try {
    for (const vp of VIEWPORTS) await verifyViewport(vp);
  } finally {
    if (server) server.kill();
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${path.relative(ROOT, OUT)}/`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
