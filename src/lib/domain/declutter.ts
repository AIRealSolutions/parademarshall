// Spreads map badges so none overlap. Works in screen pixels: each badge starts
// on its anchor (the unit's real spot), overlapping badges push each other
// apart, and a weak pull keeps each one near its anchor. The map then draws a
// leader line from a moved badge back to its anchor.

export interface Badge {
  x: number;
  y: number;
  /** Badge radius in pixels. */
  r: number;
}

export function declutter(badges: Badge[], { gap = 2, iterations = 300, pull = 0.03 } = {}): { x: number; y: number }[] {
  const n = badges.length;
  // Coincident anchors get a small deterministic nudge so they can separate.
  const pos = badges.map((b, i) => ({ x: b.x + Math.cos(i * 2.39996) * 0.01, y: b.y + Math.sin(i * 2.39996) * 0.01 }));

  for (let it = 0; it < iterations; it++) {
    let overlaps = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const min = badges[i].r + badges[j].r + gap;
        const dx = pos[j].x - pos[i].x;
        const dy = pos[j].y - pos[i].y;
        if (Math.abs(dx) >= min || Math.abs(dy) >= min) continue;
        const d = Math.hypot(dx, dy);
        if (d >= min) continue;
        overlaps++;
        const ux = d > 0 ? dx / d : Math.cos(i + j);
        const uy = d > 0 ? dy / d : Math.sin(i + j);
        const push = (min - d) / 2 + 0.01;
        pos[i].x -= ux * push;
        pos[i].y -= uy * push;
        pos[j].x += ux * push;
        pos[j].y += uy * push;
      }
    if (overlaps === 0) break;
    // Pull back toward the anchor; fade it out so the last passes only separate.
    const k = pull * (1 - it / iterations);
    for (let i = 0; i < n; i++) {
      pos[i].x += (badges[i].x - pos[i].x) * k;
      pos[i].y += (badges[i].y - pos[i].y) * k;
    }
  }
  return pos;
}
