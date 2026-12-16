import {
  formatUpdated,
  minyanNote,
  shulRows,
  type NextMinyanView,
  type ShulCardView,
  type ShulColumn,
  type ShulItem,
  type ShulOverlayView,
  type ShulSchedule,
} from './shul';
import type { ShulMode } from './settings';
import { countdownKey, formatCountdown, formatCountdownMinutes, formatTimeIn, getBoardTimeZone, type TimeFormat } from './time';

/** Row slots per card (Shabbat grid: Kabbalat Shabbat + 6 Shabbat minyanim, plus one spare). */
const CARD_ROWS = 8;
/** Row slots per overlay column (a weekday has up to 8 minyanim). */
const OV_ROWS = 9;

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el;
}

function setText(el: Element, value: string): void {
  if (el.textContent !== value) el.textContent = value;
}

function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

function setHidden(el: HTMLElement, hidden: boolean): void {
  if (el.hidden !== hidden) el.hidden = hidden;
}

interface RowRefs {
  li: HTMLLIElement;
  label: HTMLElement;
  tag: HTMLElement;
  cd: HTMLElement;
  main: HTMLElement;
  suf: HTMLElement;
}

interface CardRefs {
  el: HTMLElement;
  name: HTMLElement;
  he: HTMLElement;
  ctx: HTMLElement;
  next: HTMLElement;
  rows: RowRefs[];
  msgTitle: HTMLElement;
  msgSub: HTMLElement;
}

interface OvRowRefs {
  li: HTMLLIElement;
  label: HTMLElement;
  note: HTMLElement;
  cd: HTMLElement;
  main: HTMLElement;
  suf: HTMLElement;
}

interface OvColRefs {
  title: HTMLElement;
  list: HTMLElement;
  msg: HTMLElement;
  rows: OvRowRefs[];
}

/** What one card slot shows. */
export type ShulCardState =
  | { kind: 'view'; schedule: ShulSchedule; view: ShulCardView }
  | { kind: 'msg'; name: string; title: string; sub: string }
  /** 2-shul mode with a single shul listed: a calm "slot ready" card */
  | { kind: 'placeholder' };

/** What Music mode's slim "next minyan" card shows. */
export type MinyanCardState =
  | { kind: 'view'; schedule: ShulSchedule; view: NextMinyanView }
  | { kind: 'msg'; title: string; sub: string };


/**
 * Owns the shul card(s) and the expanded shul card. Every node is created once (constructor);
 * renderers only change text, attributes and classes.
 */
export class ShulUI {
  readonly shuls = $('shuls');
  readonly overlay = $('shul-overlay');
  readonly closeBtn = $('sov-close');
  private readonly cards: CardRefs[] = [];
  private readonly ovName = $('sov-name');
  private readonly ovHe = $('sov-he');
  private readonly ovCity = $('sov-city');
  private readonly ovNotes = $('sov-notes');
  private readonly ovFoot = $('sov-foot');
  private readonly ovCols: OvColRefs[];
  /** Slot whose expanded card is open, -1 when closed. */
  overlaySlot = -1;

  /** Music mode: the slim next-minyan card (slot 0). */
  readonly minyan = $('minyan');
  private readonly mnShul = $('minyan-shul');
  private readonly mnLabel = $('minyan-label');
  private readonly mnTag = $('minyan-tag');
  private readonly mnMain = this.minyan.querySelector<HTMLElement>('.minyan-time .t-main')!;
  private mnCdKey = 0;
  private readonly mnSuf = this.minyan.querySelector<HTMLElement>('.minyan-time .t-suf')!;
  private readonly mnCd = $('minyan-cd');
  private readonly mnNote = $('minyan-note');
  private readonly mnMsgTitle = $('minyan-msg-title');
  private readonly mnMsgSub = $('minyan-msg-sub');

  constructor() {
    for (const el of this.shuls.querySelectorAll<HTMLElement>('.shul-card')) {
      const list = el.querySelector<HTMLElement>('.shul-items')!;
      const rows: RowRefs[] = [];
      const frag = document.createDocumentFragment();
      for (let i = 0; i < CARD_ROWS; i++) {
        const li = document.createElement('li');
        li.className = 'mi';
        li.hidden = true;
        li.innerHTML =
          '<span class="mi-name"><span class="mi-label"></span><span class="mi-tag"></span></span>' +
          '<span class="mi-cd"></span><span class="mi-time"><span class="t-main"></span><span class="t-suf"></span></span>';
        rows.push({
          li,
          label: li.querySelector<HTMLElement>('.mi-label')!,
          tag: li.querySelector<HTMLElement>('.mi-tag')!,
          cd: li.querySelector<HTMLElement>('.mi-cd')!,
          main: li.querySelector<HTMLElement>('.t-main')!,
          suf: li.querySelector<HTMLElement>('.t-suf')!,
        });
        frag.appendChild(li);
      }
      list.appendChild(frag);
      this.cards.push({
        el,
        name: el.querySelector<HTMLElement>('.shul-name')!,
        he: el.querySelector<HTMLElement>('.shul-he')!,
        ctx: el.querySelector<HTMLElement>('.shul-ctx')!,
        next: el.querySelector<HTMLElement>('.shul-next')!,
        rows,
        msgTitle: el.querySelector<HTMLElement>('.shul-msg-title')!,
        msgSub: el.querySelector<HTMLElement>('.shul-msg-sub')!,
      });
    }
    this.ovCols = [
      this.buildCol('sov-lt', 'sov-left', 'sov-lmsg'),
      this.buildCol('sov-rt', 'sov-right', 'sov-rmsg'),
    ];
  }

  private buildCol(titleId: string, listId: string, msgId: string): OvColRefs {
    const list = $(listId);
    const rows: OvRowRefs[] = [];
    const frag = document.createDocumentFragment();
    for (let i = 0; i < OV_ROWS; i++) {
      const li = document.createElement('li');
      li.hidden = true;
      li.innerHTML =
        '<span class="sov-l"><span class="sov-label"></span><span class="sov-note"></span></span>' +
        '<span class="sov-cd"></span><span class="sov-time"><span class="t-main"></span><span class="t-suf"></span></span>';
      rows.push({
        li,
        label: li.querySelector<HTMLElement>('.sov-label')!,
        note: li.querySelector<HTMLElement>('.sov-note')!,
        cd: li.querySelector<HTMLElement>('.sov-cd')!,
        main: li.querySelector<HTMLElement>('.t-main')!,
        suf: li.querySelector<HTMLElement>('.t-suf')!,
      });
      frag.appendChild(li);
    }
    list.appendChild(frag);
    return { title: $(titleId), list, msg: $(msgId), rows };
  }

  setMode(mode: ShulMode): void {
    if (this.shuls.dataset.mode !== mode) this.shuls.dataset.mode = mode;
    setHidden(this.cards[1].el, mode !== '2');
  }

  /** Card slot under an event target (null for the placeholder / outside a card). */
  slotFromEvent(target: EventTarget | null): number | null {
    const card = target instanceof Element ? target.closest<HTMLElement>('.shul-card') : null;
    if (!card || card.dataset.state === 'placeholder') return null;
    return Number(card.dataset.slot);
  }

  renderCard(slot: number, state: ShulCardState, now: number, fmt: TimeFormat, compact: boolean): void {
    const c = this.cards[slot];
    if (!c) return;
    if (state.kind === 'placeholder') {
      setAttr(c.el, 'data-state', 'placeholder');
      setAttr(c.el, 'aria-label', 'Second shul slot');
      setText(c.name, '');
      setText(c.he, '');
      setText(c.msgTitle, 'Second shul slot ready');
      setText(c.msgSub, 'Add a shul to shuls/index.json');
      return;
    }
    if (state.kind === 'msg') {
      setAttr(c.el, 'data-state', 'msg');
      setAttr(c.el, 'aria-label', `${state.name || 'Shul'} davening times`);
      setText(c.name, state.name);
      setText(c.he, '');
      setText(c.ctx, '');
      setText(c.next, '');
      setText(c.msgTitle, state.title);
      setText(c.msgSub, state.sub);
      return;
    }
    const { schedule, view } = state;
    setText(c.name, schedule.name);
    setText(c.he, schedule.hebrewName);
    setAttr(c.el, 'aria-label', `${schedule.name} davening times`);
    if (view.status !== 'ok') {
      setAttr(c.el, 'data-state', 'msg');
      setText(c.ctx, '');
      setText(c.next, '');
      setText(c.msgTitle, view.status === 'outdated' ? 'Schedule out of date' : 'Schedule not started yet');
      setText(
        c.msgSub,
        view.status === 'outdated'
          ? `The ${schedule.seasonTitle || 'current'} sheet ended ${schedule.validThrough} — the next update brings the new times.`
          : `This sheet starts ${schedule.validFrom}.`,
      );
      return;
    }
    setAttr(c.el, 'data-state', 'ok');
    const layout = compact ? 'compact' : view.mode === 'shabbat' ? 'grid' : 'list';
    if (c.el.dataset.layout !== layout) c.el.dataset.layout = layout;
    const otherZone = schedule.location.tzid !== getBoardTimeZone();
    setText(c.ctx, otherZone ? `${view.context} · local time` : view.context);
    const rows = shulRows(view, now, fmt, schedule.location.tzid);
    const nextRow = rows[view.nextIndex];
    setText(c.next, layout === 'grid' && nextRow ? nextRow.cd : '');
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i];
      const row = rows[i];
      setHidden(r.li, !row);
      if (!row) continue;
      setText(r.label, row.label);
      // In the Shabbat grid the context line already says "Shabbat …": no day tags there.
      setText(r.tag, layout === 'grid' ? '' : row.tag);
      setText(r.cd, layout === 'grid' ? '' : row.cd);
      setText(r.main, row.main);
      setText(r.suf, row.suffix);
      r.li.classList.toggle('is-next', row.isNext);
      r.li.classList.toggle('is-past', row.isPast);
      r.li.classList.toggle('is-flagged', row.flagged);
    }
  }

  /**
   * Music mode's slim card: the single next minyan (name, time, countdown) or a calm message.
   * Returns the next minyan's start (ms) for the 1-second countdown, NaN when there is none.
   */
  renderMinyan(state: MinyanCardState, now: number, fmt: TimeFormat): number {
    if (state.kind === 'msg') {
      setAttr(this.minyan, 'data-state', 'msg');
      setText(this.mnShul, '');
      setText(this.mnMsgTitle, state.title);
      setText(this.mnMsgSub, state.sub);
      return NaN;
    }
    const { schedule, view } = state;
    setText(this.mnShul, schedule.name);
    setAttr(this.minyan, 'aria-label', `Next minyan at ${schedule.name}`);
    const it = view.item;
    if (view.status !== 'ok' || !it) {
      setAttr(this.minyan, 'data-state', 'msg');
      setText(this.mnMsgTitle, view.status === 'notyet' ? 'Schedule not started yet' : 'Schedule out of date');
      setText(
        this.mnMsgSub,
        view.status === 'notyet'
          ? `This sheet starts ${schedule.validFrom}.`
          : `The ${schedule.seasonTitle || 'current'} sheet ended ${schedule.validThrough} — the next update brings the new times.`,
      );
      return NaN;
    }
    setAttr(this.minyan, 'data-state', 'ok');
    setText(this.mnLabel, it.marked ? `${it.label} **` : it.label);
    setText(this.mnTag, view.tag);
    const t = formatTimeIn(it.time, fmt, schedule.location.tzid);
    setText(this.mnMain, t.main);
    setText(this.mnSuf, t.suffix);
    setText(this.mnNote, minyanNote(view, schedule.location.tzid !== getBoardTimeZone()));
    this.renderMinyanCountdown(it.time - now);
    return it.time;
  }

  /** Every second while Music mode is on: "1h 12m" / "22m 59s" / "45s", as UP NEXT. */
  renderMinyanCountdown(ms: number): void {
    const clamped = Math.max(0, ms);
    const key = countdownKey(clamped);
    if (key === this.mnCdKey) return;
    this.mnCdKey = key;
    setText(this.mnCd, formatCountdown(clamped));
  }

  openOverlay(slot: number, schedule: ShulSchedule, view: ShulOverlayView, now: number, fmt: TimeFormat): void {
    this.overlaySlot = slot;
    setText(this.ovName, schedule.name);
    setText(this.ovHe, schedule.hebrewName);
    setText(this.ovCity, schedule.city);
    const updated = formatUpdated(schedule.updatedAt, schedule.location.tzid);
    const host = hostOf(schedule.sourceUrl);
    setText(
      this.ovFoot,
      [updated ? `Updated ${updated}` : '', schedule.seasonTitle, host ? `Source: ${host}` : '', 'Tap outside to close']
        .filter(Boolean)
        .join(' · '),
    );
    this.renderOverlay(schedule, view, now, fmt);
    setHidden(this.overlay, false);
  }

  /** Re-render the open overlay (each minute: countdown, next highlight). */
  renderOverlay(schedule: ShulSchedule, view: ShulOverlayView, now: number, fmt: TimeFormat): void {
    const tz = schedule.location.tzid;
    this.renderCol(this.ovCols[0], view.left, view, now, fmt, tz, view.status === 'outdated' ? 'Schedule out of date' : 'No minyanim today');
    this.renderCol(this.ovCols[1], view.right, view, now, fmt, tz, 'Not on the current sheet yet');
    setText(this.ovNotes, view.notes.join(' '));
  }

  private renderCol(col: OvColRefs, data: ShulColumn, view: ShulOverlayView, now: number, fmt: TimeFormat, tz: string, empty: string): void {
    setText(col.title, data.title || 'Next week');
    setHidden(col.msg, data.items.length > 0);
    setText(col.msg, data.items.length ? '' : empty);
    for (let i = 0; i < col.rows.length; i++) {
      const r = col.rows[i];
      const it: ShulItem | undefined = data.items[i];
      setHidden(r.li, !it);
      if (!it) continue;
      const isNext = it === view.next;
      setText(r.label, it.marked ? `${it.label} **` : it.label);
      setText(r.note, overlayNote(it, fmt, tz));
      setText(r.cd, isNext ? `in ${formatCountdownMinutes(it.time - now)}` : '');
      if (it.flagged) {
        setText(r.main, 'check');
        setText(r.suf, '');
      } else {
        const t = formatTimeIn(it.time, fmt, tz);
        setText(r.main, t.main);
        setText(r.suf, t.suffix);
      }
      r.li.classList.toggle('is-next', isNext);
      r.li.classList.toggle('is-past', !it.flagged && it.time <= now);
      r.li.classList.toggle('is-flagged', it.flagged);
    }
  }

  closeOverlay(): void {
    this.overlaySlot = -1;
    setHidden(this.overlay, true);
  }
}

/** Small grey qualifier after a minyan's name in the expanded card. */
function overlayNote(it: ShulItem, fmt: TimeFormat, tz: string): string {
  if (it.flagged) return `sheet says ${it.sheetTime}`;
  if (it.fromNetz && Number.isFinite(it.sunrise)) {
    const s = formatTimeIn(Math.ceil(it.sunrise / 60_000) * 60_000, fmt, tz);
    return `sunrise ${s.main}${s.suffix ? ' ' + s.suffix : ''}`;
  }
  if (it.role === 'kabbalatShabbat') return 'Fri';
  return it.note;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
