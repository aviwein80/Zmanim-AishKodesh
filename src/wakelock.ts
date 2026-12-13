/**
 * Keeps the screen awake with the Screen Wake Lock API. The browser drops the lock whenever
 * the page is hidden, so it is re-requested on visibility, on the next tap, and from the
 * minute refresh via `ensure()`. Unsupported browsers: silently does nothing.
 */
export class WakeLockKeeper {
  readonly supported: boolean = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  private sentinel: WakeLockSentinel | null = null;
  private pending = false;

  get active(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  start(): void {
    if (!this.supported) return;
    document.addEventListener('visibilitychange', this.ensure);
    // Some browsers only grant the lock after a user gesture.
    document.addEventListener('pointerdown', this.ensure, { passive: true });
    this.ensure();
  }

  readonly ensure = (): void => {
    if (!this.supported || this.pending || this.active) return;
    if (document.visibilityState !== 'visible') return;
    this.pending = true;
    navigator.wakeLock
      .request('screen')
      .then((s) => {
        this.sentinel = s;
        // Property handler (not addEventListener) so nothing accumulates across re-acquires.
        s.onrelease = () => {
          if (this.sentinel === s) this.sentinel = null;
        };
      })
      .catch(() => {
        /* not allowed right now (hidden, battery saver, no gesture yet) — retried later */
      })
      .finally(() => {
        this.pending = false;
      });
  };
}
