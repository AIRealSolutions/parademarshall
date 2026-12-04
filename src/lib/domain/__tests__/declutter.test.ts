import { describe, expect, it } from "vitest";
import { declutter, type Badge } from "../declutter";

const overlapping = (pos: { x: number; y: number }[], badges: Badge[]) => {
  let worst = 0;
  for (let i = 0; i < pos.length; i++)
    for (let j = i + 1; j < pos.length; j++)
      worst = Math.max(worst, badges[i].r + badges[j].r - Math.hypot(pos[i].x - pos[j].x, pos[i].y - pos[j].y));
  return worst;
};

describe("declutter", () => {
  it("leaves badges that already fit where they are", () => {
    const b = [{ x: 0, y: 0, r: 12 }, { x: 100, y: 0, r: 12 }];
    const p = declutter(b);
    expect(p[0].x).toBeCloseTo(0, 1);
    expect(p[1].x).toBeCloseTo(100, 1);
  });

  it("separates five rows of tightly packed units, keeping them near their spots", () => {
    // Five lanes 4px apart, ten units per lane 8px apart: a South Howe St block zoomed out.
    const b: Badge[] = [];
    for (let lane = 0; lane < 5; lane++) for (let k = 0; k < 10; k++) b.push({ x: lane * 4, y: k * 8, r: 12 });
    const p = declutter(b);
    expect(overlapping(p, b)).toBeLessThan(1);
    const furthest = Math.max(...p.map((q, i) => Math.hypot(q.x - b[i].x, q.y - b[i].y)));
    expect(furthest).toBeLessThan(150);
  });

  it("separates badges stacked on the same point", () => {
    const b = Array.from({ length: 6 }, () => ({ x: 50, y: 50, r: 12 }));
    expect(overlapping(declutter(b), b)).toBeLessThan(1);
  });
});
