import './polyfills'; // must stay first: patches built-ins before @hebcal/core runs
import './style.css';
import { arcProgress } from './arc';
import { EMPTY_HEADER, getHeaderInfo, type HeaderInfo } from './calendar';
import { DAILY_RELOAD_HOUR, DAILY_RELOAD_MIN_UPTIME_MS, OVERLAY_MS, SETTINGS_IDLE_MS, SHUL_OVERLAY_MS, SPOTIFY_NOTE_MS, SPOTIFY_POLL_MS } from './config';
import { PRESETS, loadLocation, saveLocation, toLocation, type BoardLocation } from './location';
import { LocationLookup, LookupError, type SearchResult } from './lookup';
import { SPOTIFY_URL, SPOTIFY_WINDOW_NAME, clearLegacyMusicStorage, spotifyPopupFeatures, type BoardView, type ScreenMetrics } from './music';
import { loadSettings, parseSettings, saveSettings, withSetting, type Settings } from './settings';
import { phaseTheme, skyPhase } from './sky';
import { registerServiceWorker } from './sw-register';
import { getNextMinyan, getShulCard, getShulOverlay } from './shul';
import { ShulService } from './shul-service';
import { ShulUI, type MinyanCardState, type ShulCardState } from './shul-ui';
import { nextTickDelay, setBoardTimeZone, zonedParts } from './time';
import { BAR_STEPS, BoardUI } from './ui';
import { WakeLockKeeper } from './wakelock';
import { WeatherService } from './weather';
import { DayCache, getBoardState, getSolarWindow, makePlace, zmanProgress, type BoardState } from './zmanim';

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
let place: BoardLocation = loadLocation();
let settings: Settings = loadSettings(place.defaultCandleOffset);
setBoardTimeZone(place.tzid); // every displayed time follows the chosen city, not the device
const nightOpts = (s: Settings) => ({ rabbeinuTam: s.rabbeinuTam, chatzotLayla: s.chatzotLayla });
const cache = new DayCache(settings.candleMins, makePlace(place), nightOpts(settings));
const ui = new BoardUI();
const shulUi = new ShulUI();
// Shul schedules (public/shuls/*.json, precached by the SW): re-render once they arrive.
const shuls = new ShulService(import.meta.env.BASE_URL, () => forceRefresh());
const wakeLock = new WakeLockKeeper();
// Weather age is measured in real time (not the simulated `?at=` clock).
const weather = new WeatherService(place, (w) => ui.renderWeather(w, Date.now()));
const lookup = new LocationLookup();
/** Always boots on the full board; switches to 'music' only while the Spotify side window is open. */
let view: BoardView = 'board';
let spotifyWin: Window | null = null;
/** Music mode: start of the next minyan shown in the slim card (NaN when none). */
let minyanNext = NaN;
/** Latest search results (at most 6), replaced on each search. */
let searchResults: SearchResult[] = [];

let state: BoardState | null = null;
let nextRefreshAt = 0;
let lastTickAt = 0;
let lastReloadCheckMin = -1;
let headerKey = '';
let tickTimer: ReturnType<typeof setTimeout> | undefined;
let overlayTimer: ReturnType<typeof setTimeout> | undefined;
let settingsTimer: ReturnType<typeof setTimeout> | undefined;
let shulOverlayTimer: ReturnType<typeof setTimeout> | undefined;
let spotifyPollTimer: ReturnType<typeof setInterval> | undefined;
let spotifyNoteTimer: ReturnType<typeof setTimeout> | undefined;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/** Full refresh: runs at minute boundaries, when a zman passes, and on setting changes. */
function refresh(now: number): void {
  const fmt = settings.timeFormat;
  const inMusic = view === 'music';
  const s = getBoardState(now, cache);
  state = s;

  const showArc = !inMusic && settings.arc !== 'off';
  const win = showArc ? getSolarWindow(now, cache) : null;

  // Header (recomputed only when the civil day or the Shkiah side changes)
  const afterShkiah = now >= s.today.shkiah;
  const key = `${s.today.key}|${afterShkiah}`;
  if (key !== headerKey) {
    headerKey = key;
    // Fail soft: a hebcal render error must not blank the clock, list and hero below.
    let info: HeaderInfo;
    try {
      info = getHeaderInfo(s.today.ymd, afterShkiah, cache.place.il);
    } catch (err) {
      console.error(err);
      info = EMPTY_HEADER;
    }
    ui.renderHeader(info, now);
  }
  ui.renderClock(now, fmt);
  if (!inMusic) ui.renderList(s, now, fmt);
  ui.renderHero(s, fmt);
  ui.fitHeroHebrew(inMusic);
  if (win) ui.renderArc(win, arcProgress(now, win.start, win.mid, win.end), fmt);
  if (settings.theme === 'auto') {
    // Five-phase sky tint from today's own zmanim; changes only at those zmanim.
    const phase = skyPhase(now, s.today.sky);
    ui.applyTheme(phaseTheme(phase), phase);
  } else {
    ui.applyTheme(settings.theme, null);
  }
  ui.renderWeather(weather.current, Date.now());
  wakeLock.ensure();

  // Next full refresh: the next minute boundary, the next zman, or the next Netz/Shkiah —
  // whichever comes first. (Minyan times are whole minutes, so minute boundaries cover them.)
  const nextMinute = now - (now % 60_000) + 60_000;
  nextRefreshAt = win ? Math.min(nextMinute, s.next.time, win.end) : Math.min(nextMinute, s.next.time);

  // Last, and fail-soft: a shul-schedule problem must never stop the zmanim above.
  try {
    renderShuls(now, inMusic);
  } catch (err) {
    console.error(err);
  }
  try {
    renderMinyan(now);
  } catch (err) {
    console.error(err);
    minyanNext = NaN;
  }
}

/** Music mode's slim column: the next minyan at the first shul (same shul module as the cards). */
function renderMinyan(now: number): void {
  if (view !== 'music') {
    minyanNext = NaN;
    return;
  }
  const slot = shuls.slot(0);
  let st: MinyanCardState;
  if (slot.status === 'ready') {
    st = { kind: 'view', schedule: slot.cache.schedule, view: getNextMinyan(slot.cache, now) };
  } else if (slot.status === 'loading') {
    st = { kind: 'msg', title: 'Loading shul times…', sub: '' };
  } else if (slot.status === 'empty') {
    st = { kind: 'msg', title: 'No shul schedule', sub: 'shuls/index.json lists no shuls.' };
  } else {
    st = {
      kind: 'msg',
      title: 'Shul times unavailable',
      sub: navigator.onLine ? 'Trying again shortly.' : 'Offline — they load when the connection is back.',
    };
  }
  minyanNext = shulUi.renderMinyan(st, now, settings.timeFormat);
}

/** Shul card(s): 1 Shul = next 4 minyanim / the whole Shabbat; 2 Shuls = next 2 each. */
function renderShuls(now: number, inMusic: boolean): void {
  const fmt = settings.timeFormat;
  if (!inMusic) {
    const two = settings.shulMode === '2';
    shulUi.setMode(settings.shulMode);
    for (let i = 0; i < (two ? 2 : 1); i++) {
      const slot = shuls.slot(i);
      let state: ShulCardState;
      if (slot.status === 'ready') {
        state = { kind: 'view', schedule: slot.cache.schedule, view: getShulCard(slot.cache, now, two ? 2 : 4, !two) };
      } else if (slot.status === 'empty') {
        state = i === 0 ? { kind: 'msg', name: '', title: 'No shul schedule', sub: 'shuls/index.json lists no shuls.' } : { kind: 'placeholder' };
      } else if (slot.status === 'loading') {
        state = { kind: 'msg', name: '', title: 'Loading shul times…', sub: '' };
      } else {
        state = {
          kind: 'msg',
          name: '',
          title: 'Shul times unavailable',
          sub: navigator.onLine ? 'Trying again shortly.' : 'Offline — they load when the connection is back.',
        };
      }
      shulUi.renderCard(i, state, now, fmt, two);
    }
  }
  if (shulUi.overlaySlot >= 0) {
    const slot = shuls.slot(shulUi.overlaySlot);
    if (slot.status === 'ready') shulUi.renderOverlay(slot.cache.schedule, getShulOverlay(slot.cache, now), now, fmt);
  }
}

/**
 * Memory-hygiene safety net for 24/7 uptime: reload once a day in the small hours, but only
 * when a service worker controls the page (so the reload is served from cache, even offline).
 * Skipped while an overlay or the Spotify side-window view is showing.
 */
function maybeDailyReload(now: number): void {
  if (clockOffset !== 0 || ui.overlayZman || shulUi.overlaySlot >= 0 || view === 'music') return;
  if (Date.now() - startedAt < DAILY_RELOAD_MIN_UPTIME_MS) return;
  const min = Math.floor(now / 60_000);
  if (min === lastReloadCheckMin) return;
  lastReloadCheckMin = min;
  if (zonedParts(now).hour !== DAILY_RELOAD_HOUR) return;
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  location.reload();
}

/** Single self-aligning timer: wakes only when a visible countdown, progress-bar step, or minute/zman boundary changes. */
function tick(): void {
  tickTimer = undefined;
  if (document.hidden) return;
  const now = clock();
  try {
    // `now < lastTickAt`: the device clock was set back (NTP/NITZ correction). nextRefreshAt
    // was computed from the old clock, so refresh now instead of freezing until it is reached.
    if (!state || now >= nextRefreshAt || now < lastTickAt) refresh(now);
    const inMusic = view === 'music';
    if (state) ui.renderCountdown(state, now, inMusic ? null : zmanProgress(state, now));
    if (Number.isFinite(minyanNext)) shulUi.renderMinyanCountdown(minyanNext - now);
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
  if (document.hidden) {
    tickTimer = undefined;
    return;
  }
  const now = clock();
  const inMusic = view === 'music';
  const delay = state
    ? nextTickDelay({
        now,
        nextRefreshAt,
        countdownTargets: [state.next.time, minyanNext, ui.overlayZman ? ui.overlayZman.time : NaN],
        bar: inMusic ? undefined : { prevTime: state.prevTime, nextTime: state.next.time, steps: BAR_STEPS },
      })
    : 1000 - (now % 1000) + 20;
  tickTimer = setTimeout(tick, delay);
}

function forceRefresh(): void {
  nextRefreshAt = 0;
  clearTimeout(tickTimer);
  tickTimer = undefined;
  if (document.hidden) return;
  tick();
}

// ---------------------------------------------------------------------------
// Overlay (tap-to-enlarge)
// ---------------------------------------------------------------------------
function openOverlayFor(id: string | null): void {
  if (!state || !id) return;
  const z = state.shown.zmanim.find((zm) => zm.id === id);
  if (!z) return;
  closeShulOverlay();
  ui.openOverlay(z, state.isTomorrow, clock(), settings.timeFormat);
  scheduleTick(); // switch to 1 s ticks immediately if the tapped zman is < 1 h away
  clearTimeout(overlayTimer);
  overlayTimer = setTimeout(closeOverlay, OVERLAY_MS);
}

function closeOverlay(): void {
  clearTimeout(overlayTimer);
  overlayTimer = undefined;
  ui.closeOverlay();
}

/** Tap a shul card: today's minyanim + this Shabbat's, enlarged; closes itself after ~18 s. */
function openShulOverlay(slotIndex: number | null): void {
  if (slotIndex === null) return;
  const slot = shuls.slot(slotIndex);
  if (slot.status !== 'ready') return;
  closeOverlay();
  const now = clock();
  shulUi.openOverlay(slotIndex, slot.cache.schedule, getShulOverlay(slot.cache, now), now, settings.timeFormat);
  clearTimeout(shulOverlayTimer);
  shulOverlayTimer = setTimeout(closeShulOverlay, SHUL_OVERLAY_MS);
}

function closeShulOverlay(): void {
  clearTimeout(shulOverlayTimer);
  shulOverlayTimer = undefined;
  shulUi.closeOverlay();
}

// ---------------------------------------------------------------------------
// Spotify side window
// ---------------------------------------------------------------------------
function showSpotifyNote(message: string): void {
  clearTimeout(spotifyNoteTimer);
  ui.showSpotifyNote(message);
  spotifyNoteTimer = setTimeout(() => {
    spotifyNoteTimer = undefined;
    ui.hideSpotifyNote();
  }, SPOTIFY_NOTE_MS);
}

function clearSpotifyNote(): void {
  clearTimeout(spotifyNoteTimer);
  spotifyNoteTimer = undefined;
  ui.hideSpotifyNote();
}

function stopSpotifyPoll(): void {
  if (spotifyPollTimer !== undefined) {
    clearInterval(spotifyPollTimer);
    spotifyPollTimer = undefined;
  }
}

function enterBoardView(): void {
  stopSpotifyPoll();
  spotifyWin = null;
  if (view !== 'board') {
    view = 'board';
    ui.setView('board');
    forceRefresh();
  }
}

function startSpotifyPoll(): void {
  stopSpotifyPoll();
  spotifyPollTimer = setInterval(() => {
    if (!spotifyWin || spotifyWin.closed) enterBoardView();
  }, SPOTIFY_POLL_MS);
}

/**
 * Open full Spotify in a side popup window covering the right two-thirds of the screen,
 * or bring the existing Spotify window forward if it is already open. Must be called directly
 * inside a user tap handler so the popup blocker allows `window.open`.
 */
function openSpotify(): void {
  if (spotifyWin && !spotifyWin.closed) {
    try {
      spotifyWin.focus();
    } catch {
      /* ignore */
    }
    if (view !== 'music') {
      view = 'music';
      ui.setView('music');
      startSpotifyPoll();
      forceRefresh();
    }
    return;
  }
  spotifyWin = null;
  if (!navigator.onLine) {
    enterBoardView();
    showSpotifyNote('Spotify needs internet');
    return;
  }
  // Never pass noopener/noreferrer: either one loses the window reference so we could not close it.
  const features = spotifyPopupFeatures(window.screen as unknown as ScreenMetrics);
  let win: Window | null = null;
  try {
    win = window.open(SPOTIFY_URL, SPOTIFY_WINDOW_NAME, features);
  } catch {
    win = null;
  }
  if (!win || win.closed) {
    enterBoardView();
    showSpotifyNote('Spotify window was blocked — allow pop-ups for this board');
    return;
  }
  clearSpotifyNote();
  closeOverlay();
  closeShulOverlay();
  spotifyWin = win;
  try {
    win.focus();
  } catch {
    /* ignore */
  }
  view = 'music';
  ui.setView('music');
  startSpotifyPoll();
  forceRefresh();
}

function closeSpotify(): void {
  const win = spotifyWin;
  spotifyWin = null;
  stopSpotifyPoll();
  if (win) {
    try {
      win.close();
    } catch {
      /* ignore */
    }
  }
  if (view !== 'board') {
    view = 'board';
    ui.setView('board');
    forceRefresh();
  }
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
function settingsStatus(): string {
  const parts: string[] = [];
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
  cache.setNight(nightOpts(next));
  ui.setArcPlacement(next.arc);
  ui.renderSettings(next, settingsStatus());
  forceRefresh();
}

/**
 * Switch the whole board to another city: zmanim, Hebrew date, parsha and Yom Tov (Israel or
 * diaspora), the clock's timezone, candle-lighting default and the location-scoped weather.
 */
function applyLocation(next: BoardLocation): void {
  place = toLocation(next);
  saveLocation(place);
  setBoardTimeZone(place.tzid);
  cache.setPlace(makePlace(place));
  headerKey = ''; // force the header (dates, parsha, holiday) to recompute
  weather.setLocation(place);
  ui.renderLocation(place);
  // The city's own candle-lighting custom becomes the setting; the user can still override it.
  applySettings(parseSettings({ ...settings, candleMins: place.defaultCandleOffset }));
}

function showLookupError(err: unknown): void {
  ui.setLocationMessage(err instanceof LookupError ? err.message : 'Something went wrong — pick a built-in city.', true);
}

async function useMyLocation(): Promise<void> {
  ui.setGeoBusy(true);
  ui.setLocationMessage('');
  try {
    const loc = await lookup.locate();
    if (!loc) return; // superseded by another request
    applyLocation(loc);
    ui.setLocationMessage(`Location set to ${loc.name}.`);
  } catch (err) {
    showLookupError(err);
  } finally {
    ui.setGeoBusy(false);
  }
}

async function searchCities(query: string): Promise<void> {
  searchResults = [];
  ui.renderSearchResults(searchResults);
  if (!navigator.onLine) {
    ui.setLocationMessage('Search needs internet — pick from the built-in list.');
    return;
  }
  ui.setLocationMessage('Searching…');
  try {
    const results = await lookup.search(query);
    if (!results) return;
    searchResults = results;
    ui.renderSearchResults(results);
    ui.setLocationMessage(results.length ? 'Tap a city to use it (saved for offline use).' : 'No cities found — try another spelling.');
  } catch (err) {
    showLookupError(err);
  }
}

/** The sheet covers the hero, so on an unattended board it closes itself when left idle. */
function armSettingsTimer(): void {
  clearTimeout(settingsTimer);
  settingsTimer = setTimeout(closeSettings, SETTINGS_IDLE_MS);
}

function openSettings(): void {
  closeOverlay();
  closeShulOverlay();
  ui.renderLocation(place);
  ui.setLocationMessage('');
  ui.renderSettings(settings, settingsStatus());
  ui.settingsPanel.hidden = false;
  armSettingsTimer();
}

function closeSettings(): void {
  clearTimeout(settingsTimer);
  settingsTimer = undefined;
  lookup.cancel();
  ui.setGeoBusy(false);
  // Drop the on-screen keyboard.
  if (document.activeElement === ui.locInput) (document.activeElement as HTMLElement).blur();
  ui.settingsPanel.hidden = true;
}

// ---------------------------------------------------------------------------
// Wiring — every listener is attached exactly once, here.
// ---------------------------------------------------------------------------
ui.list.addEventListener('click', (e) => openOverlayFor(ui.rowIdFromEvent(e.target)));
ui.hero.addEventListener('click', () => openOverlayFor(state?.next.id ?? null));
ui.overlay.addEventListener('click', closeOverlay);
shulUi.shuls.addEventListener('click', (e) => openShulOverlay(shulUi.slotFromEvent(e.target)));
// The expanded shul card stays open while read; a tap outside it (or ✕) closes it.
shulUi.overlay.addEventListener('click', (e) => {
  if (e.target === shulUi.overlay || (e.target instanceof Element && e.target.closest('#sov-close'))) closeShulOverlay();
});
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
  if (target.closest('#loc-geo')) {
    void useMyLocation();
    return;
  }
  const ri = ui.resultIndexFromEvent(target);
  if (ri !== null) {
    const r = searchResults[ri];
    if (r) {
      applyLocation(r.loc);
      ui.setLocationMessage(`Location set to ${r.loc.name}.`);
    }
    return;
  }
  const btn = target.closest<HTMLButtonElement>('.seg button');
  const seg = btn?.closest<HTMLElement>('.seg');
  if (!btn || !seg?.dataset.setting || !btn.dataset.value) return;
  const next = withSetting(settings, seg.dataset.setting, btn.dataset.value);
  if (next) applySettings(next);
});
ui.locSelect.addEventListener('change', () => {
  armSettingsTimer();
  const p = PRESETS[Number(ui.locSelect.value)];
  if (ui.locSelect.value !== '' && p) {
    applyLocation(p);
    ui.setLocationMessage(`Location set to ${p.name}.`);
  }
});
ui.locForm.addEventListener('submit', (e) => {
  e.preventDefault();
  armSettingsTimer();
  void searchCities(ui.locInput.value);
});
// Typing counts as activity: keep the sheet open while the user types.
ui.locInput.addEventListener('input', armSettingsTimer);
ui.spotifyBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  openSpotify();
});
ui.spotifyClose.addEventListener('click', (e) => {
  e.stopPropagation();
  closeSpotify();
});
ui.spotifyFocus.addEventListener('click', (e) => {
  e.stopPropagation();
  openSpotify();
});
shulUi.minyan.addEventListener('click', () => openShulOverlay(0));
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    closeOverlay();
    closeShulOverlay();
    closeSettings();
  } else if (e.key === 'Enter' || e.key === ' ') {
    const el = document.activeElement;
    if (el === ui.hero) openOverlayFor(state?.next.id ?? null);
    else if (el instanceof HTMLElement && el.classList.contains('row')) openOverlayFor(el.dataset.id ?? null);
    else if (el instanceof HTMLElement && el.classList.contains('shul-card')) openShulOverlay(shulUi.slotFromEvent(el));
    else if (el === shulUi.minyan) openShulOverlay(0);
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearTimeout(tickTimer);
    tickTimer = undefined;
  } else {
    if (view === 'music' && (!spotifyWin || spotifyWin.closed)) enterBoardView();
    else forceRefresh();
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
clearLegacyMusicStorage(); // clean migration: remove retired embed-mode key, always boot to full board
ui.setArcPlacement(settings.arc);
ui.renderLocation(place);
ui.setView(view);
forceRefresh();
shuls.start();
weather.start();
wakeLock.start();
registerServiceWorker();
