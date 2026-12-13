import './style.css';
import { arcProgress } from './arc';
import { getHeaderInfo } from './calendar';
import { DAILY_RELOAD_HOUR, DAILY_RELOAD_MIN_UPTIME_MS, LOCATION_NAME, OVERLAY_MS } from './config';
import { loadSettings, saveSettings, withSetting, type Settings } from './settings';
import { registerServiceWorker } from './sw-register';
import { zonedParts } from './time';
import { BoardUI } from './ui';
import { WakeLockKeeper } from './wakelock';
import { WeatherService } from './weather';
import { DayCache, getBoardState, getSolarWindow, type BoardState } from './zmanim';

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
let headerKey = '';
let tickTimer: ReturnType<typeof setTimeout> | undefined;
let overlayTimer: ReturnType<typeof setTimeout> | undefined;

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
    ui.renderHeader(getHeaderInfo(s.today.ymd, afterShkiah), now);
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

  maybeDailyReload(now);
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
  try {
    const now = clock();
    if (!state || now >= nextRefreshAt) refresh(now);
    ui.renderCountdown(state!, now);
  } catch (err) {
    console.error(err);
    nextRefreshAt = 0; // force a clean full refresh next second
  } finally {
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

function openSettings(): void {
  closeOverlay();
  ui.renderSettings(settings, settingsStatus());
  ui.settingsPanel.hidden = false;
}

function closeSettings(): void {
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
