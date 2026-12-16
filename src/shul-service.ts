import { SHUL_RETRY_MS, SHUL_TIMEOUT_MS } from './config';
import { ShulDayCache, parseShulIndex, parseShulSchedule, type ShulIndexEntry } from './shul';

/** At most two card slots exist on the board. */
export const SHUL_SLOTS = 2;

export type ShulSlot =
  | { status: 'loading' }
  /** The slot has no shul in index.json (e.g. slot 2 while only one shul is listed) */
  | { status: 'empty' }
  | { status: 'error' }
  | { status: 'ready'; entry: ShulIndexEntry; cache: ShulDayCache };

/**
 * Loads `shuls/index.json` and the first two shuls it lists, once per page load (the 03:00
 * daily reload picks up new deploys). The files are precached by the service worker, so this
 * works offline. One AbortController, one retry timer and one `online` listener — nothing
 * accumulates. Slot order = index.json order.
 */
export class ShulService {
  private readonly base: string;
  private readonly onChange: () => void;
  private readonly slots: ShulSlot[] = [{ status: 'loading' }, { status: 'loading' }];
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private inFlight: AbortController | null = null;

  constructor(base: string, onChange: () => void) {
    this.base = base;
    this.onChange = onChange;
  }

  start(): void {
    window.addEventListener('online', this.handleOnline);
    document.addEventListener('visibilitychange', this.handleVisibility);
    void this.load();
  }

  slot(i: number): ShulSlot {
    return this.slots[i] ?? { status: 'empty' };
  }

  private readonly handleOnline = (): void => {
    if (!document.hidden && this.needsRetry() && !this.inFlight) void this.load();
  };

  private readonly handleVisibility = (): void => {
    if (document.hidden) {
      clearTimeout(this.retryTimer);
      this.retryTimer = undefined;
    } else if (this.needsRetry() && !this.inFlight) {
      void this.load();
    }
  };

  private needsRetry(): boolean {
    return this.slots.some((s) => s.status === 'error');
  }

  private async getJson(path: string, signal: AbortSignal): Promise<unknown> {
    const res = await fetch(`${this.base}shuls/${path}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  private async load(): Promise<void> {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    // Offline without a service worker: a fetch could only fail (and log a console error).
    const controlled = 'serviceWorker' in navigator && navigator.serviceWorker.controller !== null;
    if (!navigator.onLine && !controlled) {
      this.fail();
      return;
    }
    const ctrl = new AbortController();
    this.inFlight = ctrl;
    const timeout = setTimeout(() => ctrl.abort(), SHUL_TIMEOUT_MS);
    try {
      const index = parseShulIndex(await this.getJson('index.json', ctrl.signal));
      for (let i = 0; i < SHUL_SLOTS; i++) {
        const entry = index[i];
        if (!entry) {
          this.slots[i] = { status: 'empty' };
          continue;
        }
        try {
          const schedule = parseShulSchedule(await this.getJson(entry.file, ctrl.signal));
          this.slots[i] = schedule ? { status: 'ready', entry, cache: new ShulDayCache(schedule) } : { status: 'error' };
        } catch {
          this.slots[i] = { status: 'error' };
        }
      }
    } catch {
      for (let i = 0; i < SHUL_SLOTS; i++) if (this.slots[i].status === 'loading') this.slots[i] = { status: 'error' };
    } finally {
      clearTimeout(timeout);
      if (this.inFlight === ctrl) this.inFlight = null;
    }
    if (this.needsRetry()) this.scheduleRetry();
    this.onChange();
  }

  private fail(): void {
    for (let i = 0; i < SHUL_SLOTS; i++) if (this.slots[i].status === 'loading') this.slots[i] = { status: 'error' };
    this.scheduleRetry();
    this.onChange();
  }

  private scheduleRetry(): void {
    clearTimeout(this.retryTimer);
    if (document.hidden) {
      this.retryTimer = undefined;
      return;
    }
    this.retryTimer = setTimeout(() => void this.load(), SHUL_RETRY_MS);
  }
}
