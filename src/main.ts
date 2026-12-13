import './polyfills'; // must stay first: patches built-ins before @hebcal/core runs
import './style.css';
import { arcProgress } from './arc';
import { EMPTY_HEADER, getHeaderInfo, type HeaderInfo } from './calendar';
import { DAILY_RELOAD_HOUR, DAILY_RELOAD_MIN_UPTIME_MS, LOCATION_NAME, OVERLAY_MS, SETTINGS_IDLE_MS } from './config';
import { loadSettings, saveSettings, withSetting, type Settings } from './settings';
import { registerServiceWorker } from './sw-register';
import { zonedParts } from './time';
import { BoardUI } from './ui';
import { WakeLockKeeper } from './wakelock';
import { WeatherService } from './weather';
import { DayCache, getBoardState, getSolarWindow, type BoardState } from './zmanim';

// Tells the inline "browser too old" watchdog in index.html that the module ran.
(window as { __zbBoot?: boolean }).__zbBoot = true;
document.querySelector('.too-old')?.remove(); // in case the watchdog fired on a very slow start

// ---------------------------------------------------------------------------
// Clock. `?at=<ISO date>` simulates another moment (testing only); time keeps running from it.
// ---------------------------------------------------------------------------
const atParam = new URLSearchParams(location.search).get('at');
const parsedAt = atParam ? Date.parse(atParam) : NaN;
const clockOffset = Number.isFinite(parsedAt) ? parsedAt - Date.now() : 0;
const clock = (): number => Date.now() + clockOffset;
const startedAt = Date.now();

// ---------------------------------------------------------------------------
// State (all singletons; nothing here grows over time)
// ---------------------------------------------------------------------------
let settings: Settings = loadSettings();
const cache = new DayCache(settings.candleMins);
const ui = new BoardUI();
const wakeLock = new WakeLockKeeper();
// Weather age is measured in real time (not the simulated `?at=` clock).
const weather = new WeatherService((w) => ui.renderWeather(w, Date.now()));

let state: BoardState | null = null;
let nextRefreshAt = 0;
let lastTickAt = 0;
let headerKey = '';
let tickTimer: ReturnType<typeof setTimeout> | undefined;
let overlayTimer: ReturnType<typeof setTimeout> | undefined;
let settingsTimer: ReturnType<typeof setTimeout> | undefined;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Full refresh: runs at minute boundaries, when a zman passes, and on setting changes. */
function refresh(now: number): void {
  const fmt = settings.timeFormat;
  const s = getBoardState(now, cache);
  state = s;

  const win = getSolarWindow(now, cache);
  const isDay = win.mode === 'day';

  // Header (recomputed only when the civil day or the Shkiah side changes)
  const afterShkiah = now >= s.today.shkiah;
  const key = `${s.today.key}|${afterShkiah}`;
  if (key !== headerKey) {
    headerKey = key;
    // Fail soft: a hebcal render error must not blank the clock, list and hero below.
    let info: HeaderInfo;
    try {
      info = getHeaderInfo(s.today.ymd, afterShkiah);
    } catch (err) {
      console.error(err);
      info = EMPTY_HEADER;
    }
    ui.renderHeader(info, now);
  }
  ui.renderClock(now, fmt);
  ui.renderList(s, now, fmt);
  ui.renderHero(s, fmt);
  ui.renderArc(win, arcProgress(now, win.start, win.mid, win.end), fmt);
  ui.applyTheme(settings.theme === 'auto' ? (isDay ? 'light' : 'dark') : settings.theme);
  ui.renderWeather(weather.current, Date.now());
  wakeLock.ensure();

  // Next full refresh: the next minute boundary, the next zman, or the next Netz/Shkiah —
  // whichever comes first.
  const nextMinute = now - (now % 60_000) + 60_000;
  nextRefreshAt = Math.min(nextMinute, s.next.time, win.end);
}

/**
 * Memory-hygiene safety net for 24/7 uptime: reload once a day in the small hours, but only
 * when a service worker controls the page (so the reload is served from cache, even offline).
 */
function maybeDailyReload(now: number): void {
  if (clockOffset !== 0 || ui.overlayZman) return;
  if (Date.now() - startedAt < DAILY_RELOAD_MIN_UPTIME_MS) return;
  if (zonedParts(now).hour !== DAILY_RELOAD_HOUR) return;
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  location.reload();
}

/** One self-aligning timer: wakes just after each wall-clock second. */

function tick(): void {
  tickTimer = undefined;
  const now = clock();
  try {
    // `now < lastTickAt`: the device clock was set back (NTP/NITZ correction). nextRefreshAt
    // was computed from the old clock, so refresh now instead of freezing until it is reached.
    if (!state || now >= nextRefreshAt || now < lastTickAt) refresh(now);
    if (state) ui.renderCountdown(state, now);
  } catch (err) {
    console.error(err);
    nextRefreshAt = 0; // force a clean full refresh next second
  } finally {
    lastTickAt = now;
    // Outside refresh() so that a render error repeating every second cannot block the
    // daily reload that would pick up a fixed deploy.
    try {
      maybeDailyReload(now);
    } catch {
      /* ignore */
    }
    scheduleTick();
  }
}

function scheduleTick(): void {
  clearTimeout(tickTimer);
  const now = clock();
  tickTimer = setTimeout(tick, 1000 - (now % 1000) + 20);
}

function forceRefresh(): void {
  nextRefreshAt = 0;
  clearTimeout(tickTimer);
  tick();
}

// ---------------------------------------------------------------------------
// Overlay (tap-to-enlarge)
// ---------------------------------------------------------------------------
function openOverlayFor(id: string | null): void {
  if (!state || !id) return;
  const z = state.shown.zmanim.find((zm) => zm.id === id);
  if (!z) return;
  ui.openOverlay(z, state.isTomorrow, clock(), settings.timeFormat);
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(closeOverlay, OVERLAY_MS);
}

function closeOverlay(): void {
  clearTimeout(overlayTimer);
  overlayTimer = undefined;
  ui.closeOverlay();
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function settingsStatus(): string {
  const parts = [LOCATION_NAME];
  parts.push(
    wakeLock.supported
      ? wakeLock.active
        ? 'Screen kept awake'
        : 'Wake lock pending'
      : 'Wake lock unsupported — set display sleep to “Never”',
  );
  parts.push(
    'serviceWorker' in navigator && navigator.serviceWorker.controller ? 'Offline ready' : 'Offline cache not active yet',
  );
  return parts.join(' · ');
}

function applySettings(next: Settings): void {
  settings = next;
  saveSettings(next);
  cache.setCandleMins(next.candleMins);
  ui.setArcPlacement(next.arc);
  ui.renderSettings(next, settingsStatus());
  forceRefresh();
}

/** The sheet covers the hero, so on an unattended board it closes itself when left idle. */
function armSettingsTimer(): void {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(closeSettings, SETTINGS_IDLE_MS);
}

function openSettings(): void {
  closeOverlay();
  ui.renderSettings(settings, settingsStatus());
  ui.settingsPanel.hidden = false;
  armSettingsTimer();
}

function closeSettings(): void {
  clearTimeout(settingsTimer);
  settingsTimer = undefined;
  ui.settingsPanel.hidden = true;
}

// ---------------------------------------------------------------------------
// Wiring — every listener is attached exactly once, here.
// ---------------------------------------------------------------------------
ui.list.addEventListener('click', (e) => openOverlayFor(ui.rowIdFromEvent(e.target)));
ui.hero.addEventListener('click', () => openOverlayFor(state?.next.id ?? null));
ui.overlay.addEventListener('click', closeOverlay);
ui.settingsBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openSettings();
});
ui.settingsPanel.addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target === ui.settingsPanel || target.closest('#settings-done')) {
    closeSettings();
    return;
  }
  armSettingsTimer();
  const btn = target.closest<HTMLButtonElement>('.seg button');
  const seg = btn?.closest<HTMLElement>('.seg');
  if (!btn || !seg?.dataset.setting || !btn.dataset.value) return;
  const next = withSetting(settings, seg.dataset.setting, btn.dataset.value);
  if (next) applySettings(next);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeOverlay();
    closeSettings();
  } else if (e.key === 'Enter' || e.key === ' ') {
    const el = document.activeElement;
    if (el === ui.hero) openOverlayFor(state?.next.id ?? null);
    else if (el instanceof HTMLElement && el.classList.contains('row')) openOverlayFor(el.dataset.id ?? null);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') forceRefresh();
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
ui.setArcPlacement(settings.arc);
forceRefresh();
weather.start();
wakeLock.start();
registerServiceWorker();
