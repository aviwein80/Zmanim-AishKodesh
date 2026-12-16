#!/usr/bin/env node
/*
 * Headless-browser verification for the Zmanim Board.
 *
 *   npm run build && npm run verify:browser
 *
 * Starts `vite preview` if nothing is listening, then for 800x480, 1024x600 and 1280x800:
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
 *   5. night zmanim: Erev Shabbat with Rabbeinu Tam + Chatzot HaLayla = 16 rows, no overflow;
 *      after Tzeit the hero counts down to Rabbeinu Tam, then Chatzot HaLayla (live, no reload),
 *      then tomorrow's Alot; Chatzot HaLayla after civil midnight in summer
 *   6. the five auto-theme sky phases (dawn / morning / afternoon / golden / night) + manual
 *      Light / Dark overrides; colour weather icon; UP NEXT progress bar; no CSS animations
 *   7. Settings: Location chooser + privacy note + night toggles fit; switching to New York
 *      re-renders in America/New_York with diaspora candle lighting and New York weather, and
 *      survives an offline reload; city search (and its offline note); one-time geolocation
 *      (granted → named city; denied → calm message)
 *   8. Music mode (open.spotify.com answered by a local stub page): slim left column (clock →
 *      UP NEXT → next Aish Kodesh minyan) with zero overflow at several moments in auto-12h /
 *      light-12h / dark-24h; the Spotify iframe exists only in Music mode and is torn down on
 *      leaving; empty state + Settings → Music (straight to the box, calm message for a bad link,
 *      a pasted link is normalised and saved); offline note → player back on `online`; the mode
 *      survives a reload (also offline); both enlarge overlays from the slim column; the service
 *      worker never serves or caches Spotify; zero app console errors and zero CSS animations
 *
 * Weather / geocoding APIs are answered by local mocks (deterministic; Open-Meteo rate-limits
 * shared CI IPs).
 * Requires Playwright (resolved globally or from node_modules). Screenshots → verify-output/.
 */
'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const URL_BASE = process.env.VERIFY_URL || 'http://localhost:4173/Zmanim-AishKodesh/';
const OUT = path.join(ROOT, 'verify-output');
const VIEWPORTS = [
  { width: 800, height: 480 },
  { width: 1024, height: 600 },
  { width: 1280, height: 800 },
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
const SETTINGS_KEY = 'aishkodesh-board:settings:v1';
const LOCATION_KEY = 'aishkodesh-board:location:v1';
const NEW_YORK = { name: 'New York', lat: 40.7128, lon: -74.006, tzid: 'America/New_York', il: false, defaultCandleOffset: 18 };
const PRIVACY_NOTE = 'Checks your location once to set your city, saves it on this device, and never tracks you again.';
const COUNTDOWN_RE = /^(\d+h \d+m|\d+m \d+s|\d+s)$/;
const MUSIC_KEY = 'aishkodesh-board:music:v1';
const SPOTIFY_ID = '37i9dQZF1DXcBWIGoYBM5M';
const SPOTIFY_EMBED = `https://open.spotify.com/embed/playlist/${SPOTIFY_ID}`;
const SPOTIFY_ALLOW = 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture';
const MUSIC_MOMENTS = [
  ['weekday', '2026-12-13T08:00:00+02:00'],
  ['erev-shabbat', '2026-12-18T15:50:00+02:00'],
  ['asara-btevet', '2026-12-20T05:30:00+02:00'],
  ['asara-btevet-afternoon', '2026-12-20T12:00:00+02:00'],
  ['midday-12h-two-digit-hour', '2026-12-13T12:44:00+02:00'],
  ['tomorrow-pill', '2026-12-13T23:40:00+02:00'],
  ['chanukah-marked', '2026-12-07T06:00:00+02:00'],
  ['ki-tisa-flagged', '2027-02-27T14:00:00+02:00'],
  ['erev-pesach-out-of-date', '2027-04-21T10:00:00+03:00'],
];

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
  const music = document.documentElement.dataset.view === 'music';
  const containers = [
    ['.hdr', '.hdr > *'],
    ['.left', '.left > *'],
    ['#shuls', '#shuls > .shul-card'],
    ['#hero', '#hero .hero-eyebrow, #hero .hero-name, #hero .hero-he, #hero .hero-time, #hero .hero-countdown'],
    ['#list', '#list .row'],
    ['#minyan', '#minyan .minyan-eyebrow > *, #minyan .minyan-name > *, #minyan .minyan-time, #minyan .minyan-countdown, #minyan .minyan-note, #minyan .minyan-msg > *'],
    ['#music', '#music .music-stage, #music .music-foot > *, #music .music-note > *'],
  ];
  for (const [outerSel, innerSel] of containers) {
    const outerEl = document.querySelector(outerSel);
    if (!visible(outerEl)) continue; // e.g. the list in Music mode, the music pane on the board
    const outer = outerEl.getBoundingClientRect();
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

  // Left column, top to bottom: live clock, UP NEXT, shul card(s) (Music mode: the next minyan)
  // — stacked, never overlapping.
  const stack = ['#clock', '#hero', music ? '#minyan' : '#shuls'].map((sel) => document.querySelector(sel).getBoundingClientRect());
  if (stack[1].top < stack[0].bottom - 0.75 || stack[2].top < stack[1].bottom - 0.75) problems.push(`left column: clock / UP NEXT / ${music ? 'next minyan' : 'shul card'} overlap or out of order`);
  if (music) {
    // Nothing in the slim column is cut off, and the column really is about a third.
    const left = document.querySelector('.left');
    if (left.scrollHeight > left.clientHeight + 1 || left.scrollWidth > left.clientWidth + 1) problems.push('music: left column overflows');
    for (const sel of ['#hero', '#minyan', '#hero .hero-eyebrow', '#minyan .minyan-eyebrow']) {
      const el = document.querySelector(sel);
      if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) problems.push(`music: ${sel} content cut off`);
    }
    // Every block box stays inside the column. Inline text runs are checked sideways only: with a
    // tight line-height (the clock's 0.98) an inline box includes the font's empty ascender space
    // above the digits, while its block (checked here too) holds the actual glyphs.
    const lr = left.getBoundingClientRect();
    for (const el of document.querySelectorAll('.left *')) {
      if (!visible(el) || el.closest('svg')) continue;
      const r = el.getBoundingClientRect();
      const inline = getComputedStyle(el).display === 'inline';
      const ok = inline ? r.left >= lr.left - 0.75 && r.right <= lr.right + 0.75 : within(r, lr);
      if (!ok) problems.push(`music: ${label(el)} spills out of the left column`);
    }
    const mr = document.querySelector('#minyan').getBoundingClientRect();
    for (const el of document.querySelectorAll('#minyan span, #minyan div')) {
      if (visible(el) && el.getBoundingClientRect().right > mr.right + 0.75) problems.push(`${label(el)} wider than the minyan card`);
    }
    const lw = left.getBoundingClientRect().width;
    const pw = document.querySelector('#music').getBoundingClientRect().width;
    if (Math.abs(pw / lw - 2) > 0.08) problems.push(`music: columns not 1/3 + 2/3 (${lw.toFixed(0)} / ${pw.toFixed(0)})`);
    if (visible(document.querySelector('#list')) || visible(document.querySelector('#shuls')) || visible(document.querySelector('#arc')) || visible(document.querySelector('.hero-bar'))) problems.push('music: list / shul cards / arc / progress bar still shown');
  }
  // Shul cards: nothing spills or is cut off; a minyan's name never collides with its time.
  for (const card of document.querySelectorAll('.shul-card')) {
    if (!visible(card)) continue;
    const cr = card.getBoundingClientRect();
    if (card.scrollHeight > card.clientHeight + 1 || card.scrollWidth > card.clientWidth + 1) problems.push(`#${card.id} content cut off`);
    for (const el of card.querySelectorAll('.shul-head > *, .shul-msg > *, .mi')) {
      if (visible(el) && !within(el.getBoundingClientRect(), cr)) problems.push(`${label(el)} spills out of #${card.id}`);
    }
    for (const mi of card.querySelectorAll('.mi')) {
      if (!visible(mi)) continue;
      const mr = mi.getBoundingClientRect();
      for (const el of mi.querySelectorAll('.mi-label, .mi-tag, .mi-cd, .mi-time')) {
        if (visible(el) && !within(el.getBoundingClientRect(), mr)) problems.push(`#${card.id} "${mi.textContent}": ${el.className} spills out of its row`);
      }
      if (card.dataset.layout !== 'compact') {
        const parts = [...mi.querySelectorAll('.mi-label, .mi-tag')].filter(visible).map((e) => e.getBoundingClientRect().right);
        const cd = mi.querySelector('.mi-cd');
        const right = (visible(cd) ? cd : mi.querySelector('.mi-time')).getBoundingClientRect().left;
        if (Math.max(...parts) > right - 2) problems.push(`#${card.id} "${mi.textContent}": name overlaps time`);
      }
    }
  }
  for (const el of document.querySelectorAll('.shul-card .shul-head > *')) {
    if (visible(el) && el.getBoundingClientRect().right > el.closest('.shul-card').getBoundingClientRect().right - 2) problems.push(`${label(el)} runs past the card edge`);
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

/** Local stand-ins for the free APIs; every request is logged so tests can assert on it. */
async function mockNetwork(ctx, log) {
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  await ctx.route('https://api.open-meteo.com/**', (route) => {
    const u = new URL(route.request().url());
    log.push(u.href);
    if (u.searchParams.get('timezone') === 'auto') return json(route, { timezone: 'America/New_York', current: { is_day: 1 } });
    return json(route, { current: { temperature_2m: 17.6, weather_code: 2, is_day: 1 } });
  });
  await ctx.route('https://geocoding-api.open-meteo.com/**', (route) => {
    log.push(route.request().url());
    json(route, {
      results: [
        { name: 'Lakewood', latitude: 40.0821, longitude: -74.2097, timezone: 'America/New_York', admin1: 'New Jersey', country: 'United States' },
        { name: 'Lakewood', latitude: 39.7047, longitude: -105.0814, timezone: 'America/Denver', admin1: 'Colorado', country: 'United States' },
        { name: 'Lakewood', latitude: 41.4819, longitude: -81.7982, timezone: 'America/New_York', admin1: 'Ohio', country: 'United States' },
      ],
    });
  });
  await ctx.route('https://api.bigdatacloud.net/**', (route) => {
    log.push(route.request().url());
    json(route, { city: 'Monsey', locality: 'Monsey', principalSubdivision: 'New York', countryName: 'United States' });
  });
}

/** Board readout used by several checks. */
function readBoard() {
  const rows = [...document.querySelectorAll('#list .row:not([hidden])')];
  return {
    rows: rows.length,
    ids: rows.map((r) => r.dataset.id),
    hero: document.querySelector('#hero-name').textContent,
    heroTime: document.querySelector('#hero-time .t-main').textContent + document.querySelector('#hero-time .t-suf').textContent,
    tomorrow: !document.querySelector('#hero-tomorrow').hidden,
    clock: document.querySelector('#clock .t-main').textContent + document.querySelector('#clock .t-suf').textContent,
    city: document.querySelector('#city').textContent,
    theme: document.documentElement.dataset.theme,
    sky: document.documentElement.dataset.sky || null,
    wxIcon: document.querySelector('#wx-use').getAttribute('href'),
    wxTemp: document.querySelector('#wx-temp').textContent,
    bar: document.querySelector('#hero-bar').style.transform,
    candles: (document.querySelector('.row[data-id="candles"]:not([hidden]) .row-q') || {}).textContent || '',
  };
}

/** No element may run a CSS animation or transition (24/7 board, 2 GB RAM). */
function animatedElements() {
  const bad = [];
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el);
    const anim = cs.animationName && cs.animationName !== 'none';
    const trans = cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
    if (anim || trans) bad.push(el.id || el.className || el.tagName);
  }
  return bad;
}

/** Shul card readout. */
function readShul(sel) {
  const c = document.querySelector(sel);
  const rows = [...c.querySelectorAll('.mi:not([hidden])')];
  return {
    hidden: c.hidden,
    state: c.dataset.state,
    layout: c.dataset.layout,
    name: c.querySelector('.shul-name').textContent,
    ctx: c.querySelector('.shul-ctx').textContent,
    next: c.querySelector('.shul-next').textContent,
    msg: c.querySelector('.shul-msg-title').textContent,
    rows: rows.map((r) => ({
      label: r.querySelector('.mi-label').textContent,
      tag: r.querySelector('.mi-tag').textContent,
      time: r.querySelector('.t-main').textContent + r.querySelector('.t-suf').textContent,
      cd: r.querySelector('.mi-cd').textContent,
      next: r.classList.contains('is-next'),
    })),
  };
}

/** The shul card has left its "Loading…" state. */
const shulSettled = () => {
  const c = document.querySelector('#shul-0');
  return c.dataset.state !== 'msg' || !/Loading/.test(c.querySelector('.shul-msg-title').textContent);
};

/** Expanded shul card readout. */
function readShulOverlay() {
  const col = (id) => [...document.querySelectorAll(`#${id} li:not([hidden])`)].map((li) => `${li.querySelector('.sov-label').textContent} ${li.querySelector('.sov-time').textContent}`.trim());
  const card = document.querySelector('.sov-card');
  const r = card.getBoundingClientRect();
  return {
    open: !document.querySelector('#shul-overlay').hidden,
    name: document.querySelector('#sov-name').textContent,
    lt: document.querySelector('#sov-lt').textContent,
    rt: document.querySelector('#sov-rt').textContent,
    left: col('sov-left'),
    right: col('sov-right'),
    next: (document.querySelector('.sov-list li.is-next .sov-cd') || {}).textContent || '',
    foot: document.querySelector('#sov-foot').textContent,
    fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && card.scrollHeight <= card.clientHeight + 1 && card.scrollWidth <= card.clientWidth + 1,
  };
}

/** Music mode readout. */
function readMusic() {
  const frames = [...document.querySelectorAll('iframe')];
  const f = document.querySelector('#spotify-player');
  const btn = document.querySelector('#music-btn').getBoundingClientRect();
  const hdr = document.querySelector('.hdr').getBoundingClientRect();
  const shown = (sel) => {
    const el = document.querySelector(sel);
    const r = el.getBoundingClientRect();
    return getComputedStyle(el).display !== 'none' && r.width > 0 && r.height > 0;
  };
  const t = (sel) => (document.querySelector(sel) || {}).textContent || '';
  return {
    view: document.documentElement.dataset.view,
    stage: document.querySelector('#music').dataset.stage,
    pane: shown('#music'),
    list: shown('#list'),
    frames: frames.length,
    src: f ? f.getAttribute('src') : null,
    allow: f ? f.getAttribute('allow') : null,
    loading: f ? f.getAttribute('loading') : null,
    empty: shown('.music-empty'),
    offline: shown('.music-offline'),
    hint: shown('.music-hint') ? t('.music-hint') : '',
    back: shown('#music-back'),
    pressed: document.querySelector('#music-btn').getAttribute('aria-pressed'),
    btn: { w: btn.width, h: btn.height, inHeader: btn.top >= hdr.top - 0.5 && btn.bottom <= hdr.bottom + 0.5 && btn.right <= innerWidth },
    stored: JSON.parse(localStorage.getItem('aishkodesh-board:music:v1') || 'null'),
    minyan: {
      state: document.querySelector('#minyan').dataset.state,
      shul: t('#minyan-shul'),
      label: t('#minyan-label'),
      tag: t('#minyan-tag'),
      time: t('#minyan .minyan-time .t-main') + t('#minyan .minyan-time .t-suf'),
      cd: t('#minyan-cd'),
      note: t('#minyan-note'),
      msg: t('#minyan-msg-title'),
    },
    heroCd: t('#hero-cd'),
    heroHe: document.querySelector('#hero-he').hidden ? '' : t('#hero-he'),
  };
}

/** A stand-in for Spotify's embed page (the real one may be unreachable from CI). */
function spotifyStub(url) {
  const safe = url.replace(/[<>&"]/g, '');
  const rows = [1, 2, 3, 4, 5, 6].map((i) => `<div style="padding:7px 0;border-top:1px solid #2a2a2a">Track ${i}<span style="float:right;opacity:.6">3:0${i}</span></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Stub player</title></head>` +
    `<body style="margin:0;height:100vh;box-sizing:border-box;padding:16px;background:linear-gradient(#4b3a63,#121212 55%);color:#fff;font:14px system-ui,sans-serif;display:flex;flex-direction:column;justify-content:space-between">` +
    `<div><div style="font-size:12px;opacity:.7;letter-spacing:.08em">TEST STUB — NOT SPOTIFY</div><div style="font-size:22px;font-weight:700;margin-top:4px">Stub playlist</div><div style="opacity:.6;font-size:11px;word-break:break-all">${safe}</div></div>` +
    `<div>${rows}</div></body></html>`;
}

async function stubSpotify(ctx, log) {
  await ctx.route(/^https:\/\/([a-z0-9-]+\.)*(spotify\.com|spotifycdn\.com|scdn\.co)\//, (route) => {
    const u = route.request().url();
    log.push(u);
    if (new URL(u).hostname === 'open.spotify.com') return route.fulfill({ status: 200, contentType: 'text/html', body: spotifyStub(u) });
    return route.fulfill({ status: 204, body: '' });
  });
}

/** Errors that belong to the app (Spotify's own frame / network and the mocked weather excluded). */
const appErrors = (errs) => errs.filter((e) => !/spotify|scdn\.co|open-meteo/i.test(e));

async function verifyViewport(viewport) {
  const tag = `${viewport.width}x${viewport.height}`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `zmanim-${tag}-`));
  const onlineErrors = [];

  // ---------------------------------------------------------------- online session
  let ctx = await launch(userDataDir, viewport);
  const netLog = [];
  await mockNetwork(ctx, netLog);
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
      await page.waitForFunction(shulSettled);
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

  const goAt = async (at) => {
    await page.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
    await page.waitForFunction(() => document.querySelector('#hero-time .t-main').textContent.length > 0);
    await page.waitForFunction(shulSettled);
    return page.evaluate(readBoard);
  };

  // ---------------------------------------------------------------- shul davening times (Aish Kodesh)
  let problems;
  let b = await goAt('2026-12-13T08:00:00+02:00');
  let sh = await page.evaluate(readShul, '#shul-0');
  check(
    `${tag} shul card under UP NEXT: Aish Kodesh, next 4 minyanim, next highlighted with "in 15m"`,
    sh.state === 'ok' && sh.layout === 'list' && sh.name === 'Aish Kodesh' && sh.ctx === 'Vayigash week' &&
      sh.rows.map((r) => r.time).join() === '8:15AM,1:20PM,4:30PM,5:10PM' && sh.rows[0].next && sh.rows[0].cd === 'in 15m' && sh.rows[0].label === 'Shacharit',
    JSON.stringify(sh.rows),
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-weekday.png`) });
  b = await goAt('2026-12-13T21:20:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  check(`${tag} shul card after the last Maariv rolls to tomorrow (Netz minyan 6:00, Mon 6:50)`, sh.rows.map((r) => r.time).join() === '6:00AM,6:50AM,8:15AM,1:20PM' && sh.rows.every((r) => r.tag === 'Tomorrow') && sh.rows[0].cd === 'in 8h 40m', JSON.stringify(sh.rows));

  b = await goAt('2026-12-18T15:50:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  problems = await page.evaluate(auditLayout);
  check(
    `${tag} Erev Shabbat: 16 zmanim + shul card with Kabbalat Shabbat and every Shabbat minyan, no overflow`,
    b.rows === 16 && sh.layout === 'grid' && sh.ctx === 'Shabbat Vayigash' && sh.next === 'in 35m' &&
      sh.rows.map((r) => `${r.label} ${r.time}`).join() === 'Kabbalat Shabbat 4:25PM,Netz 5:45AM,Shacharit 8:15AM,Mincha Gedola 1:20PM,Mincha 3:50PM,Maariv 5:20PM,Maariv R"T 5:55PM' &&
      sh.rows[0].next && problems.length === 0,
    `${b.rows} rows; ${JSON.stringify(sh.rows.map((r) => r.label + ' ' + r.time))}; ${problems.slice(0, 3).join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-erev-shabbat.png`) });
  b = await goAt('2026-12-19T10:00:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  check(`${tag} Shabbat morning: same Shabbat card, Mincha Gedola next`, sh.layout === 'grid' && sh.rows.find((r) => r.next)?.label === 'Mincha Gedola', JSON.stringify(sh.rows));
  b = await goAt('2026-12-20T05:30:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  check(`${tag} Asara B'Tevet morning: fast-day minyanim (Netz 6:04, 6:40, 8:15, Mincha Gedola 1:20)`, sh.ctx === "Asara B'Tevet · Fast" && sh.rows.map((r) => r.time).join() === '6:04AM,6:40AM,8:15AM,1:20PM', `${sh.ctx} ${JSON.stringify(sh.rows)}`);
  b = await goAt('2026-12-20T12:00:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  check(`${tag} Asara B'Tevet afternoon: Mincha Gedola 1:20, Mincha 4:10, then Maariv`, sh.rows.map((r) => `${r.label} ${r.time}`).join() === 'Mincha Gedola 1:20PM,Mincha 4:10PM,Maariv 5:10PM,Maariv 7:30PM', JSON.stringify(sh.rows));
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-asara-btevet.png`) });
  b = await goAt('2027-02-27T12:00:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  check(`${tag} Ki Tisa: the suspect 14:45 shows "check", never as next`, sh.rows.some((r) => r.label === 'Mincha' && r.time === 'check') && sh.rows.find((r) => r.next)?.label === 'Mincha Gedola', JSON.stringify(sh.rows));
  b = await goAt('2027-03-01T09:00:00+02:00');
  sh = await page.evaluate(readShul, '#shul-0');
  problems = await page.evaluate(auditLayout);
  check(`${tag} after Feb 27, 2027: calm "Schedule out of date"`, sh.state === 'msg' && sh.msg === 'Schedule out of date' && problems.length === 0, `${sh.msg} ${problems.join('; ')}`);

  // Tap → expanded card: all of today + this Shabbat, footer "Updated …", ~18 s auto-dismiss.
  b = await goAt('2026-12-13T08:00:00+02:00');
  const ts0 = Date.now();
  await page.click('#shul-0');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  let so = await page.evaluate(readShulOverlay);
  check(
    `${tag} shul tap opens every minyan today + this Shabbat, fits on screen`,
    so.name === 'Aish Kodesh' && so.lt === 'Today · Sunday · Vayigash' && so.left.length === 8 && so.rt === 'This Shabbat · Vayigash' && so.right.length === 7 && so.next === 'in 15m' && so.fits,
    JSON.stringify(so),
  );
  check(`${tag} expanded shul card shows a subtle "Updated <date>" footer`, /^Updated \d{1,2} [A-Z][a-z]{2} \d{4} · /.test(so.foot), so.foot);
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay.png`) });
  await page.waitForTimeout(Math.max(0, 16500 - (Date.now() - ts0)));
  check(`${tag} expanded shul card still open at 16.5 s`, await page.isVisible('#shul-overlay'));
  await page.waitForSelector('#shul-overlay', { state: 'hidden', timeout: 3500 });
  const sElapsed = (Date.now() - ts0) / 1000;
  check(`${tag} expanded shul card auto-dismisses after ~18 s`, sElapsed >= 17.9 && sElapsed <= 19.5, `${sElapsed.toFixed(2)} s`);
  await page.click('#shul-0');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  await page.click('.sov-card');
  const stillOpen = await page.isVisible('#shul-overlay');
  await page.click('#sov-close');
  await page.waitForSelector('#shul-overlay', { state: 'hidden', timeout: 1000 });
  await page.click('#shul-0');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  await page.mouse.click(5, 5);
  await page.waitForSelector('#shul-overlay', { state: 'hidden', timeout: 1000 });
  check(`${tag} expanded shul card: tap inside keeps it, close button and tap outside dismiss`, stillOpen);
  b = await goAt('2026-12-18T15:50:00+02:00');
  await page.click('#shul-0');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  so = await page.evaluate(readShulOverlay);
  check(`${tag} expanded shul card on Friday fits, Kabbalat Shabbat listed once`, so.fits && so.left.length === 5 && so.right.length === 6 && !so.right.some((r) => r.startsWith('Kabbalat')), JSON.stringify(so));
  await page.screenshot({ path: path.join(OUT, `${tag}-shul-overlay-friday.png`) });
  await page.click('#sov-close');

  // ---------------------------------------------------------------- night zmanim (defaults ON)
  b = await goAt('2026-12-18T15:50:00+02:00');
  problems = await page.evaluate(auditLayout);
  check(
    `${tag} Erev Shabbat with Rabbeinu Tam + Chatzot HaLayla: 16 rows, zero overflow/clipping`,
    b.rows === 16 && b.ids.slice(-2).join() === 'tzeitRT,chatzotLayla' && problems.length === 0,
    `${b.rows} rows; ${problems.slice(0, 3).join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-erev-shabbat-16-rows.png`) });

  b = await goAt('2026-12-13T17:30:00+02:00');
  check(`${tag} after Tzeit the hero counts down to Rabbeinu Tam`, b.hero === 'Rabbeinu Tam' && !b.tomorrow, `${b.hero} ${b.heroTime}`);
  b = await goAt('2026-12-13T18:00:00+02:00');
  check(`${tag} after Rabbeinu Tam the hero counts down to Chatzot HaLayla`, b.hero === 'Chatzot HaLayla' && !b.tomorrow, `${b.hero} ${b.heroTime}`);
  await page.screenshot({ path: path.join(OUT, `${tag}-night-chatzot-halayla.png`) });
  b = await goAt('2026-12-13T23:40:00+02:00');
  check(`${tag} after Chatzot HaLayla the board rolls to tomorrow's Alot`, b.hero === 'Alot HaShachar' && b.tomorrow, `${b.hero} ${b.heroTime} tomorrow=${b.tomorrow}`);
  b = await goAt('2027-06-22T00:20:00+03:00');
  check(`${tag} summer: still counting down to Chatzot HaLayla after civil midnight`, b.hero === 'Chatzot HaLayla' && /^12:4\d/.test(b.heroTime), `${b.hero} ${b.heroTime}`);
  // Live, without a reload: Rabbeinu Tam passes (17:50) and the hero moves on by itself.
  b = await goAt('2026-12-13T17:49:55+02:00');
  const liveBefore = b.hero;
  await page.waitForFunction(() => document.querySelector('#hero-name').textContent === 'Chatzot HaLayla', null, { timeout: 9000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} live tick: Rabbeinu Tam → Chatzot HaLayla with no reload`, liveBefore === 'Rabbeinu Tam' && b.hero === 'Chatzot HaLayla', `${liveBefore} → ${b.hero}`);

  // UP NEXT progress bar: transform-only, between 0 and 1, and it moves.
  b = await goAt('2026-12-13T10:00:00+02:00');
  const scale = (t) => Number((t.match(/scaleX\(([\d.]+)\)/) || [])[1]);
  const s0 = scale(b.bar);
  check(`${tag} UP NEXT progress bar shows prev → next zman progress`, s0 > 0.05 && s0 < 0.95, `${b.bar} (${b.hero})`);

  // ---------------------------------------------------------------- sky phases + weather icon
  const phases = [
    ['dawn', '2026-12-13T05:40:00+02:00', 'light'],
    ['morning', '2026-12-13T08:00:00+02:00', 'light'],
    ['afternoon', '2026-12-13T13:00:00+02:00', 'light'],
    ['golden', '2026-12-13T16:00:00+02:00', 'light'],
    ['night', '2026-12-13T20:00:00+02:00', 'dark'],
  ];
  for (const [phase, at, theme] of phases) {
    b = await goAt(at);
    problems = await page.evaluate(auditLayout);
    check(`${tag} sky phase ${phase} at ${at.slice(11, 16)}`, b.sky === phase && b.theme === theme && problems.length === 0, `sky=${b.sky} theme=${b.theme} ${problems.slice(0, 2).join('; ')}`);
    await page.screenshot({ path: path.join(OUT, `${tag}-sky-${phase}.png`) });
  }
  for (const theme of ['light', 'dark']) {
    await page.evaluate(([k, t]) => localStorage.setItem(k, JSON.stringify({ theme: t })), [SETTINGS_KEY, theme]);
    b = await goAt('2026-12-13T16:00:00+02:00');
    check(`${tag} manual ${theme} theme overrides the sky tint`, b.theme === theme && b.sky === null, `theme=${b.theme} sky=${b.sky}`);
  }
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);
  b = await goAt('2026-12-13T13:00:00+02:00');
  await page.waitForFunction(() => document.querySelector('#wx-temp').textContent !== '—', null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} colour weather icon from the WMO code`, b.wxIcon === '#wx-partly' && b.wxTemp === '18°', `${b.wxIcon} ${b.wxTemp}`);
  const animated = await page.evaluate(animatedElements);
  check(`${tag} zero CSS animations / transitions`, animated.length === 0, animated.slice(0, 5).join(', '));
  await page.screenshot({ path: path.join(OUT, `${tag}-daytime.png`) });

  // Settings sheet fits; 24h toggle updates times.
  await page.goto(`${URL_BASE}?at=${encodeURIComponent('2026-12-13T13:00:00+02:00')}`, { waitUntil: 'load' });
  await page.click('#settings-btn');
  const sheet = await page.evaluate(() => {
    const el = document.querySelector('.sheet');
    const r = el.getBoundingClientRect();
    return { fits: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth, scrolls: el.scrollHeight > el.clientHeight + 1 };
  });
  check(`${tag} settings sheet fits on screen without scrolling`, sheet.fits && !sheet.scrolls, JSON.stringify(sheet));
  const sheetParts = await page.evaluate((note) => {
    const vis = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.bottom <= innerHeight;
    };
    const geo = document.querySelector('#loc-geo').getBoundingClientRect();
    const priv = document.querySelector('#loc-privacy');
    const pr = priv.getBoundingClientRect();
    return {
      location: vis('#loc-preset') && vis('#loc-geo') && vis('#loc-q') && document.querySelector('#loc-name').textContent === 'Bet Shemesh',
      privacy: priv.textContent === note && pr.top >= geo.bottom - 1 && pr.top - geo.bottom < 20,
      toggles: vis('[data-setting="rabbeinuTam"] [data-value="on"][aria-pressed="true"]') && vis('[data-setting="chatzotLayla"] [data-value="on"][aria-pressed="true"]'),
      presets: document.querySelectorAll('#loc-preset option[value]:not([value=""])').length,
    };
  }, PRIVACY_NOTE);
  check(`${tag} settings: location chooser with ${sheetParts.presets} built-in cities`, sheetParts.location && sheetParts.presets === 26);
  check(`${tag} settings: privacy note right below "Use my current location"`, sheetParts.privacy);
  check(`${tag} settings: Rabbeinu Tam + Chatzot HaLayla toggles (ON by default)`, sheetParts.toggles);
  await page.screenshot({ path: path.join(OUT, `${tag}-settings.png`) });
  await page.click('[data-setting="rabbeinuTam"] [data-value="off"]');
  let rowsNow = await page.evaluate(() => [...document.querySelectorAll('#list .row:not([hidden])')].map((r) => r.dataset.id));
  const rtOff = !rowsNow.includes('tzeitRT') && rowsNow.includes('chatzotLayla');
  await page.click('[data-setting="chatzotLayla"] [data-value="off"]');
  rowsNow = await page.evaluate(() => [...document.querySelectorAll('#list .row:not([hidden])')].map((r) => r.dataset.id));
  const bothOff = !rowsNow.includes('tzeitRT') && !rowsNow.includes('chatzotLayla');
  await page.click('[data-setting="rabbeinuTam"] [data-value="on"]');
  await page.click('[data-setting="chatzotLayla"] [data-value="on"]');
  check(`${tag} night zmanim toggle independently`, rtOff && bothOff);
  await page.click('[data-setting="timeFormat"] [data-value="24h"]');
  const t24 = await page.textContent('.row[data-id="tzeit"] .t-main');
  await page.click('[data-setting="timeFormat"] [data-value="12h"]');
  const t12 = await page.textContent('.row[data-id="tzeit"] .t-main');
  check(`${tag} 12h/24h setting re-renders times`, /^1\d:\d\d$/.test(t24) && /^\d:\d\d$/.test(t12), `${t24} / ${t12}`);
  // Shul display: 2 Shuls → two compact cards; with one shul in the index the second is a placeholder.
  check(`${tag} settings: "Shul display" 1 Shul by default`, await page.isVisible('[data-setting="shulMode"] [data-value="1"][aria-pressed="true"]'));
  await page.click('[data-setting="shulMode"] [data-value="2"]');
  await page.click('#settings-done');
  {
    const two = await page.evaluate(() => ({ mode: document.querySelector('#shuls').dataset.mode, a: document.querySelector('#shul-0').dataset.layout }));
    const s0 = await page.evaluate(readShul, '#shul-0');
    const s1 = await page.evaluate(readShul, '#shul-1');
    const twoProblems = await page.evaluate(auditLayout);
    check(
      `${tag} 2 Shuls: compact card (next 2) + "Second shul slot ready", no overflow`,
      two.mode === '2' && s0.layout === 'compact' && s0.rows.length === 2 && !s1.hidden && s1.state === 'placeholder' && s1.msg === 'Second shul slot ready' && twoProblems.length === 0,
      `${JSON.stringify(two)} ${s0.rows.length} rows, slot 2 "${s1.msg}"; ${twoProblems.slice(0, 3).join('; ')}`,
    );
    await page.screenshot({ path: path.join(OUT, `${tag}-shul-2-mode-placeholder.png`) });
    await page.click('#shul-1');
    check(`${tag} 2 Shuls: the empty slot is not tappable`, !(await page.isVisible('#shul-overlay')));
  }
  await page.click('#settings-btn');
  await page.click('[data-setting="shulMode"] [data-value="1"]');
  await page.click('#settings-done');
  check(`${tag} back to 1 Shul: second card hidden`, await page.evaluate(() => document.querySelector('#shul-1').hidden && document.querySelector('#shuls').dataset.mode === '1'));

  // ---------------------------------------------------------------- location: New York
  await page.click('#settings-btn');
  const nyIndex = await page.evaluate(() => [...document.querySelectorAll('#loc-preset option')].find((o) => o.textContent.startsWith('New York')).value);
  netLog.length = 0;
  await page.selectOption('#loc-preset', nyIndex);
  await page.click('#settings-done');
  await page.waitForFunction(() => document.querySelector('#city').textContent === 'New York');
  await page.waitForFunction(() => document.querySelector('#wx-temp').textContent !== '—', null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  const stored = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), LOCATION_KEY);
  // The simulated clock is 13:0x Jerusalem → 06:0x New York (same instant).
  const nyClock = await page.textContent('#clock .t-main');
  check(`${tag} New York: clock in America/New_York (06:0x AM for 13:0x Jerusalem)`, /^6:0\d$/.test(nyClock) && b.clock.endsWith('AM'), b.clock);
  check(`${tag} New York: diaspora candle offset (18 min) + saved location`, stored && stored.name === 'New York' && stored.tzid === 'America/New_York' && stored.il === false && stored.defaultCandleOffset === 18 && (await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).candleMins, SETTINGS_KEY)) === 18, JSON.stringify(stored));
  check(`${tag} New York: weather fetched for New York, not Bet Shemesh`, netLog.some((u) => u.includes('latitude=40.7128')) && !netLog.some((u) => u.includes('latitude=31.7470')), netLog.join(' | '));
  b = await goAt('2026-12-18T15:00:00-05:00');
  check(`${tag} New York Erev Shabbat: 16 rows, candles 18 min`, b.rows === 16 && b.candles === '18 min', `${b.rows} rows, candles "${b.candles}"`);
  problems = await page.evaluate(auditLayout);
  check(`${tag} New York layout: no overflow/clipping`, problems.length === 0, problems.slice(0, 3).join('; '));
  await page.screenshot({ path: path.join(OUT, `${tag}-new-york.png`) });
  // Offline reload keeps New York (location + zmanim fully offline).
  await ctx.setOffline(true);
  const nyOfflineErrors = [];
  trackConsole(page, nyOfflineErrors);
  await page.reload({ waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelectorAll('#list .row:not([hidden]) .t-main').length >= 13, null, { timeout: 5000 }).catch(() => {});
  b = await page.evaluate(readBoard);
  check(`${tag} New York survives an offline reload`, b.city === 'New York' && b.rows === 16 && b.candles === '18 min' && nyOfflineErrors.length === 0, `${b.city} ${b.rows} rows ${nyOfflineErrors.join(' | ')}`);
  // Offline search → calm note, no request.
  await page.click('#settings-btn');
  await page.fill('#loc-q', 'Lakewood');
  await page.press('#loc-q', 'Enter');
  const offMsg = await page.textContent('#loc-msg');
  check(`${tag} offline search shows the calm note`, offMsg === 'Search needs internet — pick from the built-in list.', offMsg);
  await ctx.setOffline(false);
  // Online search → results → tap saves the city.
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.press('#loc-q', 'Enter');
  await page.waitForSelector('.loc-result:not([hidden])', { timeout: 3000 }).catch(() => {});
  const results = await page.evaluate(() => [...document.querySelectorAll('.loc-result:not([hidden])')].map((r) => r.textContent));
  await page.screenshot({ path: path.join(OUT, `${tag}-settings-search.png`) });
  const sheetAfter = await page.evaluate(() => {
    const el = document.querySelector('.sheet');
    const r = el.getBoundingClientRect();
    return r.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1;
  });
  check(`${tag} city search lists results (City, Region/Country) and still fits`, results.length === 3 && results[0].includes('New Jersey, United States') && sheetAfter, results.join(' / '));
  if (results.length) await page.click('.loc-result[data-i="0"]');
  b = await page.evaluate(readBoard);
  const storedLw = await page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), LOCATION_KEY);
  check(`${tag} tapping a result saves it for offline use`, b.city === 'Lakewood' && storedLw && storedLw.name === 'Lakewood' && storedLw.il === false, JSON.stringify(storedLw));
  await page.click('#settings-done');
  // One-time geolocation: granted → named via reverse lookup.
  await ctx.grantPermissions(['geolocation'], { origin: new URL(URL_BASE).origin });
  await ctx.setGeolocation({ latitude: 41.1112, longitude: -74.0685 });
  await page.evaluate(() => {
    window.__geoCalls = { get: 0, watch: 0 };
    const g = navigator.geolocation;
    const get = g.getCurrentPosition.bind(g);
    const watch = g.watchPosition.bind(g);
    g.getCurrentPosition = (...a) => { window.__geoCalls.get++; return get(...a); };
    g.watchPosition = (...a) => { window.__geoCalls.watch++; return watch(...a); };
  });
  await page.click('#settings-btn');
  await page.click('#loc-geo');
  await page.waitForFunction(() => document.querySelector('#loc-name').textContent === 'Monsey', null, { timeout: 8000 }).catch(() => {});
  const geo = await page.evaluate((k) => ({ calls: window.__geoCalls, loc: JSON.parse(localStorage.getItem(k) || 'null'), msg: document.querySelector('#loc-msg').textContent }), LOCATION_KEY);
  check(`${tag} "Use my current location": one getCurrentPosition, no watch, named city saved`, geo.calls.get === 1 && geo.calls.watch === 0 && geo.loc && geo.loc.name === 'Monsey' && geo.loc.tzid === 'America/New_York', JSON.stringify(geo));
  await ctx.clearPermissions();
  await page.click('#settings-done');
  // Back to the default for the rest of the run.
  await page.evaluate((k) => localStorage.removeItem(k), LOCATION_KEY);
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);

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

  // Geolocation denied → calm one-line message (separate context, permission not granted).
  {
    const denyCtx = await chromium.launch().then((br) => br.newContext({ viewport, permissions: [] }).then((c) => ({ br, c })));
    await mockNetwork(denyCtx.c, []);
    const dp = await denyCtx.c.newPage();
    await dp.addInitScript(() => {
      navigator.geolocation.getCurrentPosition = (ok, fail) => setTimeout(() => fail({ code: 1, message: 'denied' }), 50);
    });
    await dp.goto(URL_BASE, { waitUntil: 'load' });
    await dp.click('#settings-btn');
    await dp.click('#loc-geo');
    await dp.waitForFunction(() => document.querySelector('#loc-msg').textContent.length > 0, null, { timeout: 4000 }).catch(() => {});
    const denied = await dp.evaluate(() => ({ msg: document.querySelector('#loc-msg').textContent, city: document.querySelector('#loc-name').textContent, btn: document.querySelector('#loc-geo').disabled }));
    check(`${tag} geolocation denied → calm one-line message, location unchanged`, denied.msg === 'Location permission was declined — pick a city instead.' && denied.city === 'Bet Shemesh' && !denied.btn, JSON.stringify(denied));
    await denyCtx.br.close();
  }

  // Two shuls (test fixture: a fictional second shul) side by side, each tappable on its own.
  {
    const fx = path.join(ROOT, 'tests', 'fixtures', 'shuls-two');
    const br = await chromium.launch();
    const c = await br.newContext({ viewport, deviceScaleFactor: 1, serviceWorkers: 'block' });
    await mockNetwork(c, []);
    await c.route('**/shuls/index.json', (r) => r.fulfill({ contentType: 'application/json', body: fs.readFileSync(path.join(fx, 'index.json'), 'utf8') }));
    await c.route('**/shuls/fixture-shul.json', (r) => r.fulfill({ contentType: 'application/json', body: fs.readFileSync(path.join(fx, 'fixture-shul.json'), 'utf8') }));
    const tp = await c.newPage();
    const fxErrors = [];
    trackConsole(tp, fxErrors);
    await tp.addInitScript((k) => localStorage.setItem(k, JSON.stringify({ shulMode: '2' })), SETTINGS_KEY);
    for (const [name, at] of [['weekday', '2026-12-13T08:00:00+02:00'], ['erev-shabbat', '2026-12-18T15:50:00+02:00']]) {
      await tp.goto(`${URL_BASE}?at=${encodeURIComponent(at)}`, { waitUntil: 'load' });
      await tp.waitForFunction(() => document.querySelector('#shul-1').dataset.state === 'ok');
      const a = await tp.evaluate(readShul, '#shul-0');
      const f = await tp.evaluate(readShul, '#shul-1');
      const fxProblems = await tp.evaluate(auditLayout);
      check(
        `${tag} 2 Shuls fixture (${name}): Aish Kodesh + Fixture Shul side by side, next 1–2 each, no overflow`,
        a.name === 'Aish Kodesh' && f.name === 'Fixture Shul' && a.layout === 'compact' && f.layout === 'compact' && a.rows.length === 2 && f.rows.length === 2 && a.rows[0].next && f.rows[0].next && fxProblems.length === 0,
        `${JSON.stringify(a.rows)} | ${JSON.stringify(f.rows)}; ${fxProblems.slice(0, 3).join('; ')}`,
      );
      await tp.screenshot({ path: path.join(OUT, `${tag}-shul-2-mode-${name}.png`) });
    }
    await tp.click('#shul-1');
    await tp.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
    const fo = await tp.evaluate(readShulOverlay);
    await tp.click('#sov-close');
    await tp.click('#shul-0');
    await tp.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
    const ao = await tp.evaluate(readShulOverlay);
    check(`${tag} 2 Shuls fixture: each card opens its own shul`, fo.name === 'Fixture Shul' && fo.fits && ao.name === 'Aish Kodesh' && ao.fits, `${fo.name} / ${ao.name}`);
    check(`${tag} 2 Shuls fixture: zero console errors`, fxErrors.filter((e) => !/open-meteo/i.test(e)).length === 0, fxErrors.join(' | '));
    await br.close();
  }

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

  // Shul times come from the SW cache too (cold offline reload at a known moment).
  await page.goto(`${URL_BASE}?at=${encodeURIComponent('2026-12-13T08:00:00+02:00')}`, { waitUntil: 'load' });
  await waitRows();
  await page.waitForFunction(shulSettled);
  const offShul = await page.evaluate(readShul, '#shul-0');
  check(
    `${tag} offline reload: shul card renders from the cached JSON`,
    offShul.state === 'ok' && offShul.name === 'Aish Kodesh' && offShul.rows.length === 4 && offShul.rows[0].time === '8:15AM' && leaked.length === 0 && offlineErrors.length === 0,
    `${offShul.state} ${offShul.msg} ${JSON.stringify(offShul.rows)} ${[...offlineErrors, ...leaked].join(' | ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag}-offline-shul.png`) });
  await ctx.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

/**
 * Music mode: slim zmanim column + Spotify player (stubbed). Own profile so the service worker,
 * localStorage and offline behaviour are exercised exactly as on the tablet.
 */
async function verifyMusic(viewport) {
  const tag = `${viewport.width}x${viewport.height} music`;
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `zmanim-music-${viewport.width}-`));
  const errors = [];
  const spotifyLog = [];
  const ctx = await launch(userDataDir, viewport);
  await mockNetwork(ctx, []);
  await stubSpotify(ctx, spotifyLog);
  const page = ctx.pages()[0] || (await ctx.newPage());
  trackConsole(page, errors);
  const spotifyResponses = [];
  page.on('response', (r) => {
    if (/spotify/i.test(new URL(r.url()).hostname)) spotifyResponses.push(r);
  });
  const settled = async () => {
    await page.waitForFunction(() => document.querySelector('#hero-time .t-main').textContent.length > 0);
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('#minyan-msg-title').textContent) || document.querySelector('#minyan').dataset.state === 'ok' || document.documentElement.dataset.view !== 'music');
  };
  const goAt = async (at) => {
    await page.goto(at ? `${URL_BASE}?at=${encodeURIComponent(at)}` : URL_BASE, { waitUntil: 'load' });
    await settled();
    return page.evaluate(readMusic);
  };
  /** The stub player page has loaded inside the iframe. */
  const frameLoaded = async () => {
    const handle = await page.waitForSelector('#spotify-player', { timeout: 5000 });
    const frame = await handle.contentFrame();
    await frame.waitForSelector('body', { timeout: 5000 });
    await frame.waitForLoadState('load');
  };

  await page.goto(URL_BASE, { waitUntil: 'load' });
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.ready.then(() => true));
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) await page.reload({ waitUntil: 'load' });

  // ---- the normal board: no player, no Spotify traffic, a 44 px+ music button in the header
  let m = await goAt('2027-04-21T10:00:00+03:00'); // Erev Pesach: the busiest header
  let problems = await page.evaluate(auditLayout);
  check(
    `${tag}: the normal board has no Spotify iframe and loads nothing from Spotify`,
    m.view === 'board' && m.frames === 0 && !m.pane && m.list && spotifyLog.length === 0,
    JSON.stringify({ view: m.view, frames: m.frames, pane: m.pane, spotify: spotifyLog.length }),
  );
  check(
    `${tag}: header music button ≥ 44 px, fits on a 2-holiday header (Erev Pesach) without clipping`,
    m.btn.w >= 44 && m.btn.h >= 44 && m.btn.inHeader && m.pressed === 'false' && problems.length === 0,
    `${m.btn.w.toFixed(1)}×${m.btn.h.toFixed(1)} ${problems.slice(0, 3).join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-board-header.png`) });

  // ---- empty state (no link saved), entered with the header button
  m = await goAt('2026-12-13T08:00:00+02:00');
  await page.click('#music-btn');
  m = await page.evaluate(readMusic);
  problems = await page.evaluate(auditLayout);
  check(
    `${tag}: header button enters Music mode; no link → friendly empty state, no iframe`,
    m.view === 'music' && m.stage === 'empty' && m.empty && m.frames === 0 && m.pressed === 'true' && m.back && spotifyLog.length === 0 && problems.length === 0,
    `${JSON.stringify({ view: m.view, stage: m.stage, frames: m.frames })} ${problems.slice(0, 3).join('; ')}`,
  );
  check(`${tag}: quiet sign-in hint under the player`, m.hint === 'Songs stopping after 30 seconds? Sign in again at spotify.com in this browser.', m.hint);
  check(`${tag}: mode saved under this app's own key`, m.stored && m.stored.view === 'music', JSON.stringify(m.stored));
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-empty.png`) });

  // ---- empty-state button → Settings, straight to the Music box
  await page.click('#music-setup');
  const st = await page.evaluate(() => {
    const el = document.querySelector('.sheet');
    const r = el.getBoundingClientRect();
    const box = document.querySelector('#music-link');
    const br = box.getBoundingClientRect();
    return {
      open: !document.querySelector('#settings').hidden,
      focused: document.activeElement === box,
      target: document.querySelector('#music-settings').classList.contains('is-target'),
      boxVisible: br.top >= r.top && br.bottom <= r.bottom && br.bottom <= innerHeight,
      placeholder: box.getAttribute('placeholder'),
      fits: r.top >= 0 && r.bottom <= innerHeight && el.scrollHeight <= el.clientHeight + 1,
    };
  });
  check(
    `${tag}: "Add a Spotify link" opens Settings straight to the Music box (focused, visible)`,
    st.open && st.focused && st.target && st.boxVisible && st.placeholder === 'Paste a Spotify link (Share → Copy link)',
    JSON.stringify(st),
  );
  check(`${tag}: settings sheet with the Music section fits without scrolling`, st.fits, JSON.stringify(st));
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-settings-section.png`) });
  // Not a Spotify link → calm one-line message, nothing saved.
  await page.fill('#music-link', 'https://www.youtube.com/watch?v=abc');
  await page.press('#music-link', 'Enter');
  const bad = await page.evaluate((k) => {
    const msg = document.querySelector('#music-msg');
    const lh = parseFloat(getComputedStyle(msg).lineHeight) || parseFloat(getComputedStyle(msg).fontSize) * 1.2;
    return { text: msg.textContent, err: msg.classList.contains('is-error'), oneLine: msg.getBoundingClientRect().height <= lh * 1.5, stored: JSON.parse(localStorage.getItem(k) || 'null') };
  }, MUSIC_KEY);
  check(`${tag}: unrecognised link → calm one-line message, nothing saved`, bad.err && bad.oneLine && /Spotify/.test(bad.text) && (!bad.stored || !bad.stored.link), JSON.stringify(bad));
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-settings-invalid.png`) });
  // Paste a real-world share link (intl-he + ?si=): recognised on paste, normalised, saved.
  await page.fill('#music-link', `https://open.spotify.com/intl-he/playlist/${SPOTIFY_ID}?si=0123456789abcdef`);
  await frameLoaded();
  const good = await page.evaluate((k) => ({ value: document.querySelector('#music-link').value, msg: document.querySelector('#music-msg').textContent, stored: JSON.parse(localStorage.getItem(k) || 'null') }), MUSIC_KEY);
  check(
    `${tag}: pasted link (intl-he, ?si=) normalised and saved on paste`,
    good.value === `https://open.spotify.com/playlist/${SPOTIFY_ID}` && good.stored && good.stored.link === good.value && /^Saved/.test(good.msg),
    JSON.stringify(good),
  );
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-settings-saved.png`) });
  await page.click('#settings-done');
  m = await page.evaluate(readMusic);
  check(
    `${tag}: player = one iframe with the official embed URL, required allow list, not lazy`,
    m.stage === 'player' && m.frames === 1 && m.src === SPOTIFY_EMBED && m.allow === SPOTIFY_ALLOW && m.loading !== 'lazy',
    JSON.stringify({ stage: m.stage, frames: m.frames, src: m.src, allow: m.allow, loading: m.loading }),
  );

  // ---- layout at several moments, in each theme/time variant
  for (const [variant, stored] of VARIANTS) {
    await page.evaluate(([k, v]) => (v ? localStorage.setItem(k, v) : localStorage.removeItem(k)), [SETTINGS_KEY, stored && JSON.stringify(stored)]);
    for (const [name, at] of MUSIC_MOMENTS) {
      m = await goAt(at);
      problems = await page.evaluate(auditLayout);
      check(`${tag} ${variant} ${name}: slim column, zero overflow/clipping`, m.view === 'music' && problems.length === 0, problems.slice(0, 4).join('; '));
      const ranking = await page.evaluate(() => {
        const size = (sel) => parseFloat(getComputedStyle(document.querySelector(sel)).fontSize);
        const out = [];
        for (const el of document.querySelectorAll('#app *')) {
          if (el.closest('svg')) continue;
          if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const r = el.getBoundingClientRect();
          if (!r.width || getComputedStyle(el).display === 'none') continue;
          out.push({ id: el.id || el.closest('[id]').id, size: parseFloat(getComputedStyle(el).fontSize) });
        }
        out.sort((a, b) => b.size - a.size);
        return { top: out[0], clock: size('#clock'), hero: size('#hero-time'), minyan: size('#minyan .minyan-time') };
      });
      const minyanShown = m.minyan.state === 'ok';
      check(
        `${tag} ${variant} ${name}: live clock is the biggest time (≥ 1.4× UP NEXT and the minyan)`,
        ranking.top.id === 'clock' && ranking.clock >= 1.4 * ranking.hero && ranking.clock >= 1.4 * ranking.minyan,
        `clock ${ranking.clock.toFixed(0)}px, UP NEXT ${ranking.hero.toFixed(0)}px, minyan ${ranking.minyan.toFixed(0)}px, top=${ranking.top.id}`,
      );
      check(
        `${tag} ${variant} ${name}: countdowns "IN 1h 22m / 22m 59s / 45s"`,
        COUNTDOWN_RE.test(m.heroCd) && (!minyanShown || COUNTDOWN_RE.test(m.minyan.cd)),
        `UP NEXT "${m.heroCd}", minyan "${m.minyan.cd}"`,
      );
      if (variant !== 'auto-12h' || ['weekday', 'midday-12h-two-digit-hour', 'erev-shabbat', 'tomorrow-pill'].includes(name)) {
        await frameLoaded().catch(() => {});
        await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-${variant}-${name}.png`) });
      }
      if (variant !== 'auto-12h') continue;
      // Content of the next-minyan card (12h): same shul logic as the main card.
      const mn = m.minyan;
      const expect = {
        weekday: mn.label === 'Shacharit' && mn.time === '8:15AM' && mn.tag === '' && mn.note === 'Vayigash week',
        'erev-shabbat': mn.label === 'Kabbalat Shabbat' && mn.time === '4:25PM' && mn.note === 'Erev Shabbat Vayigash',
        'asara-btevet': mn.label === 'Netz' && mn.time === '6:04AM' && mn.note === "Asara B'Tevet · Fast",
        'asara-btevet-afternoon': mn.label === 'Mincha Gedola' && mn.time === '1:20PM' && mn.note === "Asara B'Tevet · Fast",
        'midday-12h-two-digit-hour': mn.label === 'Mincha Gedola' && mn.time === '1:20PM',
        'tomorrow-pill': mn.label === 'Netz' && mn.tag === 'Tomorrow' && mn.time === '6:00AM',
        'chanukah-marked': mn.label === 'Shacharit **' && mn.time === '6:50AM' && /\*\* May differ today/.test(mn.note),
        'ki-tisa-flagged': mn.time === '6:13PM' && mn.time !== 'check' && /Mincha: sheet says 14:45 — check/.test(mn.note),
        'erev-pesach-out-of-date': mn.state === 'msg' && mn.msg === 'Schedule out of date',
      }[name];
      check(`${tag} ${name}: next minyan card`, expect, JSON.stringify(mn));
    }
  }
  await page.evaluate((k) => localStorage.removeItem(k), SETTINGS_KEY);

  // ---- the countdowns tick every second (the existing 1 s loop)
  m = await goAt('2026-12-13T08:00:00+02:00');
  const cd1 = await page.evaluate(() => [document.querySelector('#hero-cd').textContent, document.querySelector('#minyan-cd').textContent]);
  await page.waitForTimeout(2100);
  const cd2 = await page.evaluate(() => [document.querySelector('#hero-cd').textContent, document.querySelector('#minyan-cd').textContent]);
  check(`${tag}: UP NEXT and minyan countdowns update on the 1-second tick`, cd1[0] !== cd2[0] && cd1[1] !== cd2[1], `${cd1.join(' / ')} → ${cd2.join(' / ')}`);

  // ---- both enlarge overlays still work from the slim column
  await page.click('#hero');
  await page.waitForSelector('#overlay:not([hidden])', { timeout: 1000 });
  const heroOk = (await page.textContent('#ov-name')) === (await page.textContent('#hero-name'));
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-overlay.png`) });
  await page.mouse.click(10, 10);
  await page.waitForSelector('#overlay', { state: 'hidden', timeout: 1000 });
  check(`${tag}: tapping UP NEXT opens the enlarged card`, heroOk);
  await page.click('#minyan');
  await page.waitForSelector('#shul-overlay:not([hidden])', { timeout: 1000 });
  const so = await page.evaluate(readShulOverlay);
  await page.click('#sov-close');
  check(`${tag}: tapping the next minyan opens the expanded shul card`, so.name === 'Aish Kodesh' && so.fits, `${so.name} fits=${so.fits}`);

  // ---- leaving removes the iframe completely; re-entering builds a fresh one
  await page.evaluate(() => (window.__oldFrame = document.querySelector('#spotify-player')));
  await page.click('#music-back');
  m = await page.evaluate(readMusic);
  const gone = await page.evaluate(() => ({ connected: window.__oldFrame.isConnected, src: window.__oldFrame.getAttribute('src') }));
  problems = await page.evaluate(auditLayout);
  check(
    `${tag}: "Back to board" removes the iframe (out of the DOM, src cleared) and restores the board`,
    m.view === 'board' && m.frames === 0 && !gone.connected && gone.src === 'about:blank' && m.list && !m.pane && m.stored.view === 'board' && problems.length === 0,
    `${JSON.stringify({ view: m.view, frames: m.frames, ...gone })} ${problems.slice(0, 3).join('; ')}`,
  );
  await page.evaluate(() => delete window.__oldFrame);
  await page.click('#music-btn');
  await frameLoaded();
  m = await page.evaluate(readMusic);
  const inFrames = m.frames;
  await page.click('#music-btn');
  m = await page.evaluate(readMusic);
  check(`${tag}: header button toggles both ways (iframe only while in Music mode)`, inFrames === 1 && m.view === 'board' && m.frames === 0, `in=${inFrames} out=${m.frames}`);

  // ---- the mode survives a reload (and the 03:00 auto-reload, which is the same reload)
  await page.click('#music-btn');
  await page.reload({ waitUntil: 'load' });
  await settled();
  await frameLoaded();
  m = await page.evaluate(readMusic);
  check(`${tag}: Music mode + link survive a reload`, m.view === 'music' && m.stage === 'player' && m.frames === 1 && m.src === SPOTIFY_EMBED, JSON.stringify({ view: m.view, stage: m.stage, frames: m.frames }));
  const animated = await page.evaluate(animatedElements);
  check(`${tag}: zero CSS animations / transitions`, animated.length === 0, animated.slice(0, 5).join(', '));

  // ---- offline: calm note instead of the iframe; the player comes back on `online`
  await ctx.setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  m = await page.evaluate(readMusic);
  check(`${tag}: offline → "Music needs internet", iframe removed`, m.stage === 'offline' && m.offline && m.frames === 0, JSON.stringify({ stage: m.stage, frames: m.frames }));
  // Offline reload (served by the SW): still Music mode, zmanim + next minyan render.
  await page.goto(`${URL_BASE}?at=${encodeURIComponent('2026-12-13T08:00:00+02:00')}`, { waitUntil: 'load' });
  await settled();
  m = await page.evaluate(readMusic);
  problems = await page.evaluate(auditLayout);
  check(
    `${tag}: offline reload keeps Music mode; zmanim + next minyan work, note shown, no iframe`,
    m.view === 'music' && m.stage === 'offline' && m.frames === 0 && m.minyan.label === 'Shacharit' && m.minyan.time === '8:15AM' && COUNTDOWN_RE.test(m.heroCd) && problems.length === 0,
    `${JSON.stringify({ stage: m.stage, frames: m.frames, minyan: m.minyan.label })} ${problems.slice(0, 3).join('; ')}`,
  );
  await page.screenshot({ path: path.join(OUT, `${tag.replace(' ', '-')}-offline.png`) });
  await ctx.setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await frameLoaded();
  m = await page.evaluate(readMusic);
  check(`${tag}: back online → the player loads by itself`, m.stage === 'player' && m.frames === 1 && m.src === SPOTIFY_EMBED, JSON.stringify({ stage: m.stage, frames: m.frames }));

  // ---- the service worker never serves or caches Spotify
  const cached = await page.evaluate(async () => {
    const out = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/spotify|scdn/i.test(r.url)) out.push(r.url);
    return out;
  });
  check(
    `${tag}: Spotify never served by or cached in the service worker`,
    spotifyResponses.length > 0 && spotifyResponses.every((r) => !r.fromServiceWorker()) && cached.length === 0,
    `${spotifyResponses.length} responses; cached: ${cached.join(', ')}`,
  );
  check(`${tag}: zero console errors from the app`, appErrors(errors).length === 0, appErrors(errors).join(' | '));
  await ctx.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await ensureServer();
  try {
    const only = process.env.VERIFY_ONLY || '';
    for (const vp of VIEWPORTS) {
      if (only !== 'music') await verifyViewport(vp);
      await verifyMusic(vp);
    }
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
