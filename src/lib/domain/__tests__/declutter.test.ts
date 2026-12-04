import { describe, expect, it } from "vitest";
import { declutter, spaceBadges, spaceOrdered, type Badge, type Track, type TrackBadge } from "../declutter";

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

describe("spaceOrdered", () => {
  it("leaves values that already meet their gaps", () => {
    expect(spaceOrdered([0, 30, 60], [24, 24])).toEqual([0, 30, 60]);
  });

  it("spreads a crowded run evenly around its centre", () => {
    const out = spaceOrdered([10, 10, 10], [20, 20]);
    expect(out).toEqual([-10, 10, 30]);
  });

  it("only moves the crowded part", () => {
    const out = spaceOrdered([0, 1, 100], [10, 10]);
    expect(out[0]).toBeCloseTo(-4.5);
    expect(out[1]).toBeCloseTo(5.5);
    expect(out[2]).toBe(100);
  });
});

describe("spaceBadges", () => {
  // A street running left to right with five lanes 4px apart, ten units per
  // lane 8px apart: a South Howe St block zoomed out.
  const lanes = 5;
  const perLane = 10;
  const tracks: Track[] = Array.from({ length: lanes }, (_, l) => ({
    id: `lane${l}`,
    group: "howe",
    points: [{ x: 0, y: l * 4 }, { x: 400, y: l * 4 }],
  }));
  const badges: TrackBadge[] = [];
  for (let l = 0; l < lanes; l++)
    for (let k = 0; k < perLane; k++) badges.push({ x: 100 + k * 8, y: l * 4, r: 12, track: `lane${l}` });
  const pos = spaceBadges(badges, tracks);

  it("leaves no badges overlapping", () => {
    expect(overlapping(pos, badges)).toBeLessThan(1);
  });

  it("keeps each lane a straight row, lanes in order across the street", () => {
    const rowY = Array.from({ length: lanes }, (_, l) => pos.slice(l * perLane, (l + 1) * perLane).map((p) => p.y));
    for (const ys of rowY) expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(1);
    for (let l = 1; l < lanes; l++) expect(rowY[l][0] - rowY[l - 1][0]).toBeGreaterThanOrEqual(25);
  });

  it("keeps lineup order along each lane, centred on the units' real spots", () => {
    for (let l = 0; l < lanes; l++) {
      const xs = pos.slice(l * perLane, (l + 1) * perLane).map((p) => p.x);
      for (let k = 1; k < perLane; k++) expect(xs[k]).toBeGreaterThan(xs[k - 1]);
      const mean = xs.reduce((s, x) => s + x, 0) / perLane;
      expect(mean).toBeCloseTo(100 + 4.5 * 8, 0);
    }
  });

  it("follows a bent lane", () => {
    const bent: Track[] = [{ id: "a", group: "z", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }];
    const b: TrackBadge[] = [
      { x: 100, y: 0, r: 12, track: "a" },
      { x: 100, y: 1, r: 12, track: "a" },
    ];
    const p = spaceBadges(b, bent);
    expect(overlapping(p, b)).toBeLessThan(1);
    // Spread along the line: one before the corner, one after it.
    expect(p[0].x).toBeLessThan(95);
    expect(p[1].y).toBeGreaterThan(5);
  });

  it("still separates badges with no lane", () => {
    const b: TrackBadge[] = Array.from({ length: 4 }, () => ({ x: 0, y: 0, r: 12, track: null }));
    expect(overlapping(spaceBadges(b, []), b)).toBeLessThan(1);
  });
});

describe("spaceBadges with clearance", () => {
  // A vertical street with three lanes at x = 96, 100, 104; two units per lane.
  const tracks: Track[] = [96, 100, 104].map((x, l) => ({ id: `l${l}`, group: "s", points: [{ x, y: 0 }, { x, y: 400 }] }));
  const badges: TrackBadge[] = [];
  for (let l = 0; l < 3; l++) for (const y of [100, 200]) badges.push({ x: 96 + l * 4, y, r: 11, track: `l${l}` });
  const pos = spaceBadges(badges, tracks, { clearance: 6 });

  it("keeps every badge clear of the street", () => {
    for (const p of pos) expect(p.x + 11 <= 96 - 6 || p.x - 11 >= 104 + 6).toBe(true);
  });

  it("puts the left lane on the left and the right lane on the right, rows straight", () => {
    expect(pos[0].x).toBeLessThan(96);
    expect(pos[4].x).toBeGreaterThan(104);
    expect(pos[0].x).toBeCloseTo(pos[1].x, 0);
    expect(overlapping(pos, badges)).toBeLessThan(1);
  });

  it("stays beside the units it labels", () => {
    expect(pos[0].y).toBeCloseTo(100, 0);
    expect(pos[1].y).toBeCloseTo(200, 0);
  });
});
