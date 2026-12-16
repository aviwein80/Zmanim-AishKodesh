import { describe, expect, it } from 'vitest';
import { countdownKey, formatCountdown, nextTickDelay } from '../src/time';

const S = 1000;
const M = 60 * S;
const H = 60 * M;

describe('formatCountdown', () => {
  it('under a minute: seconds only', () => {
    expect(formatCountdown(45 * S)).toBe('45s');
    expect(formatCountdown(1 * S)).toBe('1s');
    expect(formatCountdown(59 * S)).toBe('59s');
  });

  it('reaches "0s" exactly at the zman, never a negative or blank value', () => {
    expect(formatCountdown(0)).toBe('0s');
  });

  it('1 to 59 minutes: minutes and seconds', () => {
    expect(formatCountdown(22 * M + 59 * S)).toBe('22m 59s');
    expect(formatCountdown(1 * M)).toBe('1m 0s');
    expect(formatCountdown(1 * M + 5 * S)).toBe('1m 5s');
    expect(formatCountdown(59 * M + 59 * S)).toBe('59m 59s');
  });

  it('an hour or more: hours and minutes, no seconds', () => {
    expect(formatCountdown(1 * H + 22 * M)).toBe('1h 22m');
    expect(formatCountdown(1 * H + 22 * M + 59 * S)).toBe('1h 22m');
    expect(formatCountdown(13 * H + 5 * M)).toBe('13h 5m');
  });

  it('exactly 1h 0m', () => {
    expect(formatCountdown(1 * H)).toBe('1h 0m');
  });

  it('rounds future fractions up, so the unit boundaries are seamless', () => {
    expect(formatCountdown(0.2 * S)).toBe('1s'); // never "0s" while the zman is still ahead
    expect(formatCountdown(59 * S + 1)).toBe('1m 0s');
    expect(formatCountdown(H - 1)).toBe('1h 0m');
    expect(formatCountdown(H - S)).toBe('59m 59s');
  });

  it('elapsed (negative) spans round down and use the same format', () => {
    expect(formatCountdown(-45.9 * S)).toBe('45s');
    expect(formatCountdown(-(22 * M + 59 * S + 500))).toBe('22m 59s');
    expect(formatCountdown(-(2 * H + 3 * M + 30 * S))).toBe('2h 3m');
  });

  it('never uses the colon clock format', () => {
    for (const ms of [0, 5 * S, 90 * S, 59 * M, H, 5 * H + 59 * M, -3 * H]) {
      expect(formatCountdown(ms)).not.toContain(':');
    }
  });
});

describe('countdownKey', () => {
  it('stays constant across every second within the same >= 1 h minute bucket', () => {
    // 1h 4m spans total seconds 3840..3899 (ms in (3839s, 3899s])
    const base = countdownKey(1 * H + 4 * M);
    expect(countdownKey(1 * H + 4 * M + 59 * S)).toBe(base);
    expect(countdownKey(1 * H + 4 * M - S + 1)).toBe(base);
    expect(countdownKey(1 * H + 4 * M - S)).not.toBe(base);
  });

  it('changes at the exact 1h 0m -> 59m 59s boundary and every second under 1 h', () => {
    expect(countdownKey(H - 1)).toBe(countdownKey(H));
    expect(countdownKey(H - S)).not.toBe(countdownKey(H));
    expect(countdownKey(10 * S)).not.toBe(countdownKey(9 * S));
    expect(countdownKey(0)).not.toBe(countdownKey(-1));
  });
});

describe('nextTickDelay', () => {
  const base = Date.parse('2026-12-13T10:30:00+02:00');

  it('wakes every second when any visible countdown is <= 1 h away', () => {
    const now = base + 20;
    const d = nextTickDelay({
      now,
      nextRefreshAt: base + M,
      countdownTargets: [base + 45 * M],
    });
    expect(d).toBe(1000);
  });

  it('wakes 1 s after a minute boundary for the >= 1 h countdown drop, then sleeps to the next minute (no bar)', () => {
    const target = base + 64 * M; // 11:34:00
    // At 10:30:00.020, rem = 63m 59.98s -> ceil = 64m 0s ("1h 4m"), drops to "1h 3m" at 10:30:01.000
    const d1 = nextTickDelay({
      now: base + 20,
      nextRefreshAt: base + M,
      countdownTargets: [target],
    });
    expect(d1).toBe(1000);
    // At 10:30:01.020, rem = 63m 58.98s -> "1h 3m", next change is 10:31:01 -> sleeps to 10:31:00.020
    const d2 = nextTickDelay({
      now: base + S + 20,
      nextRefreshAt: base + M,
      countdownTargets: [target],
    });
    expect(d2).toBe(59 * S);
  });

  it('wakes at the next discrete progress-bar step when the bar is visible', () => {
    const prevTime = base - 37 * M; // 09:53:00
    const nextTime = base + 64 * M; // 11:34:00 (span = 101 min = 6060 s -> 30.3 s per 1/200 step)
    const now = base + S + 20; // 10:30:01.020
    const d = nextTickDelay({
      now,
      nextRefreshAt: base + M,
      countdownTargets: [nextTime],
      bar: { prevTime, nextTime, steps: 200 },
    });
    // Next half-step falls ~6 s later, well before the 59 s minute boundary
    expect(d).toBeGreaterThan(2 * S);
    expect(d).toBeLessThan(35 * S);
  });

  it('wakes every second if a second countdown (e.g. Music minyan or open overlay) is < 1 h away', () => {
    const now = base + S + 20;
    const d = nextTickDelay({
      now,
      nextRefreshAt: base + M,
      countdownTargets: [base + 2 * H, base + 12 * M],
    });
    expect(d).toBe(1000);
  });
});
