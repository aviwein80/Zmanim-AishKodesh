import { arcPoint } from './arc';
import type { HeaderInfo } from './calendar';
import { WEATHER_STALE_MS } from './config';
import type { ArcPlacement, Settings } from './settings';
import { formatDuration, formatGregorian, formatTime, type TimeFormat } from './time';
import { describeWeather, type WeatherData } from './weather';
import { ZMAN_DEFS, roundToMinute, type BoardState, type SolarWindow, type Zman, type ZmanId } from './zmanim';

/** Arc geometry in SVG user units (viewBox 0 0 200 116). */
export const ARC_CX = 100;
export const ARC_CY = 100;
export const ARC_R = 84;

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

/** Only touch the DOM when the value actually changes. */
function setText(el: Element, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

interface TimeEl {
  main: HTMLElement;
  suf: HTMLElement;
}

function timeEl(host: HTMLElement): TimeEl {
  return { main: host.querySelector('.t-main')!, suf: host.querySelector('.t-suf')! };
}

function setTime(t: TimeEl, instant: number, fmt: TimeFormat): void {
  const f = formatTime(instant, fmt);
  setText(t.main, f.main);
  setText(t.suf, f.suffix);
}

interface RowRefs {
  li: HTMLLIElement;
  q: HTMLElement;
  time: TimeEl;
}

/**
 * Owns every DOM node of the board. Nodes are created exactly once (in the constructor);
 * afterwards renderers only mutate text, attributes and classes.
 */
export class BoardUI {
  readonly root = document.documentElement;
  readonly list = $('list') as HTMLOListElement;
  readonly hero = $('hero');
  readonly overlay = $('overlay');
  readonly settingsPanel = $('settings');
  readonly settingsBtn = $('settings-btn');

  private readonly clock = timeEl($('clock'));
  private readonly hebHe = $('heb-he');
  private readonly hebEn = $('heb-en');
  private readonly gregDay = $('greg-day');
  private readonly gregDate = $('greg-date');
  private readonly parshaEn = $('parsha-en');
  private readonly parshaSub = $('parsha-sub');

  private readonly wx = $('wx');
  private readonly wxUse = $('wx-use');
  private readonly wxTemp = $('wx-temp');
  private readonly wxDesc = $('wx-desc');

  private readonly heroTomorrow = $('hero-tomorrow');
  private readonly heroName = $('hero-name');
  private readonly heroQ = $('hero-q');
  private readonly heroHe = $('hero-he');
  private readonly heroTime = timeEl($('hero-time'));
  private readonly heroCd = $('hero-cd');

  private readonly arcSvg = $('arc');
  private readonly arcBody = $('arc-body');
  private readonly arcTrail = $('arc-trail');
  private readonly arcLeft = $('arc-left');
  private readonly arcRight = $('arc-right');

  private readonly ovName = $('ov-name');
  private readonly ovQ = $('ov-q');
  private readonly ovHe = $('ov-he');
  private readonly ovTime = timeEl($('ov-time'));
  private readonly ovRelLabel = $('ov-rel-label');
  private readonly ovRel = $('ov-rel');
  private readonly ovDay = $('ov-day');

  private readonly settingsStatus = $('settings-status');

  private readonly rows = new Map<ZmanId, RowRefs>();
  /** The zman currently enlarged in the overlay (null when closed). */
  overlayZman: Zman | null = null;

  constructor() {
    const frag = document.createDocumentFragment();
    for (const def of ZMAN_DEFS) {
      const li = document.createElement('li');
      li.className = 'row';
      li.dataset.id = def.id;
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.innerHTML =
        '<span class="row-name"><span class="row-en"></span><span class="row-q"></span></span>' +
        '<span class="row-time"><span class="t-main"></span><span class="t-suf"></span></span>';
      li.querySelector('.row-en')!.textContent = def.en;
      const q = li.querySelector<HTMLElement>('.row-q')!;
      q.textContent = def.q;
      this.rows.set(def.id, { li, q, time: timeEl(li.querySelector<HTMLElement>('.row-time')!) });
      frag.appendChild(li);
    }
    this.list.appendChild(frag);
  }

  /** The list row id under an event target, if any. */
  rowIdFromEvent(target: EventTarget | null): ZmanId | null {
    const li = target instanceof Element ? target.closest<HTMLElement>('.row') : null;
    return (li?.dataset.id as ZmanId | undefined) ?? null;
  }

  renderClock(now: number, fmt: TimeFormat): void {
    setTime(this.clock, now, fmt);
  }

  renderHeader(info: HeaderInfo, now: number): void {
    setText(this.hebHe, info.hebrewHe);
    setText(this.hebEn, info.hebrewEn);
    const g = formatGregorian(now);
    setText(this.gregDay, g.weekday);
    setText(this.gregDate, g.date);
    setText(this.parshaEn, info.parshaEn);
    setText(this.parshaSub, info.holiday || info.parshaHe);
    this.parshaSub.classList.toggle('is-holiday', info.holiday !== '');
    setAttr(this.parshaSub, 'dir', info.holiday ? 'ltr' : 'rtl');
  }

  renderList(state: BoardState, now: number, fmt: TimeFormat): void {
    const zmanim = state.shown.zmanim;
    const present = new Set<ZmanId>();
    for (let i = 0; i < zmanim.length; i++) {
      const z = zmanim[i];
      const row = this.rows.get(z.id)!;
      present.add(z.id);
      row.li.hidden = false;
      const order = String(i);
      if (row.li.style.order !== order) row.li.style.order = order;
      setText(row.q, z.q);
      setTime(row.time, z.time, fmt);
      row.li.classList.toggle('is-past', z.time <= now);
      row.li.classList.toggle('is-next', i === state.nextIndex);
    }
    for (const [id, row] of this.rows) {
      if (!present.has(id)) row.li.hidden = true;
    }
    this.list.classList.toggle('is-tomorrow', state.isTomorrow);
    setAttr(this.list, 'aria-label', state.isTomorrow ? "Tomorrow's zmanim" : "Today's zmanim");
    this.list.dataset.count = String(zmanim.length);
  }

  renderHero(state: BoardState, fmt: TimeFormat): void {
    const z = state.next;
    this.heroTomorrow.hidden = !state.isTomorrow;
    setText(this.heroName, z.en);
    setText(this.heroQ, z.q);
    setText(this.heroHe, z.he);
    setTime(this.heroTime, z.time, fmt);
  }

  renderCountdown(state: BoardState, now: number): void {
    setText(this.heroCd, formatDuration(state.next.time - now));
    if (this.overlayZman) this.renderOverlayRel(this.overlayZman, now);
  }

  setArcPlacement(p: ArcPlacement): void {
    if (this.root.dataset.arc !== p) this.root.dataset.arc = p;
  }

  renderArc(win: SolarWindow, progress: number, fmt: TimeFormat): void {
    const pt = arcPoint(progress, ARC_CX, ARC_CY, ARC_R);
    setAttr(this.arcBody, 'transform', `translate(${pt.x} ${pt.y})`);
    setAttr(this.arcTrail, 'stroke-dasharray', `${(progress * 100).toFixed(2)} 100`);
    this.arcSvg.classList.toggle('is-night', win.mode === 'night');
    // Label with the same stringent rounding as the list: Netz rounds up, Shkiah rounds down.
    const day = win.mode === 'day';
    const left = formatTime(roundToMinute(win.start, day ? 'up' : 'down'), fmt);
    const right = formatTime(roundToMinute(win.end, day ? 'down' : 'up'), fmt);
    setText(this.arcLeft, `${left.main}${left.suffix ? ' ' + left.suffix : ''}`);
    setText(this.arcRight, `${right.main}${right.suffix ? ' ' + right.suffix : ''}`);
    setAttr(this.arcSvg, 'data-progress', progress.toFixed(4));
  }

  applyTheme(theme: 'light' | 'dark'): void {
    if (this.root.dataset.theme !== theme) this.root.dataset.theme = theme;
  }

  renderWeather(w: WeatherData | null, now: number): void {
    if (!w) {
      setText(this.wxTemp, '—');
      setText(this.wxDesc, navigator.onLine ? 'Weather' : 'Offline');
      setAttr(this.wxUse, 'href', '#wx-cloud');
      this.wx.classList.add('is-stale');
      return;
    }
    const look = describeWeather(w.code, w.isDay);
    setAttr(this.wxUse, 'href', `#wx-${look.icon}`);
    setText(this.wxTemp, `${Math.round(w.temp)}°`);
    // A future timestamp means the clock was corrected after saving: treat as stale, not fresh.
    const age = now - w.at;
    const stale = age < 0 || age > WEATHER_STALE_MS;
    setText(this.wxDesc, stale ? (age < 0 ? 'Cached' : `${Math.max(1, Math.round(age / 3_600_000))}h ago`) : look.label);
    this.wx.classList.toggle('is-stale', stale);
  }

  openOverlay(z: Zman, isTomorrow: boolean, now: number, fmt: TimeFormat): void {
    this.overlayZman = z;
    setText(this.ovName, z.en);
    setText(this.ovQ, z.q);
    setText(this.ovHe, z.he);
    setTime(this.ovTime, z.time, fmt);
    setText(this.ovDay, isTomorrow ? 'Tomorrow' : 'Today');
    this.renderOverlayRel(z, now);
    this.overlay.hidden = false;
  }

  closeOverlay(): void {
    this.overlayZman = null;
    this.overlay.hidden = true;
  }

  private renderOverlayRel(z: Zman, now: number): void {
    const future = z.time > now;
    setText(this.ovRelLabel, future ? 'Time remaining' : 'Passed');
    setText(this.ovRel, future ? formatDuration(z.time - now) : `${formatDuration(z.time - now)} ago`);
    this.overlay.classList.toggle('is-past', !future);
  }

  renderSettings(s: Settings, status: string): void {
    for (const seg of this.settingsPanel.querySelectorAll<HTMLElement>('.seg')) {
      const key = seg.dataset.setting as keyof Settings;
      const current = String(s[key]);
      for (const b of seg.querySelectorAll<HTMLButtonElement>('button')) {
        setAttr(b, 'aria-pressed', String(b.dataset.value === current));
      }
    }
    setText(this.settingsStatus, status);
  }
}
