/**
 * Pure Sun/Moon arc math.
 *
 * Progress is piecewise-linear so the body is *exactly* at the apex at the midpoint zman:
 *   day:   Netz → 0, Chatzot → 0.5, Shkiah → 1
 *   night: Shkiah → 0, Chatzot HaLayla → 0.5, next Netz → 1
 */
export function arcProgress(now: number, start: number, mid: number, end: number): number {
  if (!(end > start) || now <= start) return 0;
  if (now >= end) return 1;
  if (now <= mid) return mid > start ? 0.5 * ((now - start) / (mid - start)) : 0.5;
  return end > mid ? 0.5 + 0.5 * ((now - mid) / (end - mid)) : 1;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Point on an upper semicircle centred at (cx, cy) with radius r (SVG coordinates, y down).
 * progress 0 = left horizon, 0.5 = top centre (90°), 1 = right horizon.
 * Rounded to 1e-4 so the apex is exactly (cx, cy - r).
 */
export function arcPoint(progress: number, cx: number, cy: number, r: number): Point {
  const p = Math.min(1, Math.max(0, progress));
  const angle = Math.PI * (1 - p);
  return {
    x: round4(cx + r * Math.cos(angle)),
    y: round4(cy - r * Math.sin(angle)),
  };
}

/** Angle above the horizon in degrees (0 at either horizon, 90 at the apex). */
export function arcAngleDeg(progress: number): number {
  const p = Math.min(1, Math.max(0, progress));
  return round4(180 * (1 - p));
}

function round4(v: number): number {
  const r = Math.round(v * 1e4) / 1e4;
  return r === 0 ? 0 : r; // normalise -0
}
