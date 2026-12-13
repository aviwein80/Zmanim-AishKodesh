import { describe, expect, it } from 'vitest';
import { formatCountdown } from '../src/time';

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
