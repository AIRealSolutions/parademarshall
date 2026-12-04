// Spacing model for the numbered unit badges on the staging map. Works in
// screen pixels, so it is re-run on every zoom.
//
// 1. Rows: each lane is a row of badges, set beside the street so the lanes
//    stay visible: lanes on the left half of the street to its left, the rest
//    to its right, outermost lane outermost. (Without a clearance, rows are
//    only fanned apart until neighbouring rows are a badge apart.)
// 2. Order along the row: badges slide along their own lane, never past each
//    other, until each pair is a badge apart. The slide is the smallest one
//    that works (least-squares), so a crowded stretch spreads evenly around
//    where its units really are.
// 3. Leftovers: badges of different streets that still touch (corners,
//    crossings) are nudged apart by `declutter`.
// The map draws a dot at each unit's real spot and a leader line to its badge.

export interface Point {
  x: number;
  y: number;
}

export interface Badge extends Point {
  /** Badge radius in pixels. */
  r: number;
}

export interface TrackBadge extends Badge {
  /** The lane (track id) the unit is staged in, or null for a free badge. */
  track: string | null;
}

export interface Track {
  id: string;
  /** Tracks in the same group (a street's lanes) are fanned apart side by side. */
  group: string;
  /** The lane line in pixels, front of the lane first. */
  points: Point[];
}

/**
 * Least-squares placement of ordered values with minimum gaps: returns v' with
 * v'[i+1] - v'[i] >= gaps[i], minimising Σ(v'[i] - v[i])². `values` must be
 * sorted ascending. Pool-adjacent-violators on the gap-shifted values.
 */
export function spaceOrdered(values: number[], gaps: number[]): number[] {
  const n = values.length;
  const offset: number[] = [0];
  for (let i = 1; i < n; i++) offset.push(offset[i - 1] + gaps[i - 1]);
  // Blocks of pooled values: [sum, count].
  const blocks: { sum: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    blocks.push({ sum: values[i] - offset[i], count: 1 });
    while (blocks.length > 1) {
      const b = blocks[blocks.length - 1];
      const a = blocks[blocks.length - 2];
      if (a.sum / a.count <= b.sum / b.count) break;
      a.sum += b.sum;
      a.count += b.count;
      blocks.pop();
    }
  }
  const out: number[] = [];
  for (const b of blocks) for (let k = 0; k < b.count; k++) out.push(b.sum / b.count + offset[out.length]);
  return out;
}

/** A polyline measured by distance, extended straight past both ends. */
function measure(points: Point[]) {
  const cum = [0];
  for (let i = 1; i < points.length; i++)
    cum.push(cum[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const total = cum[cum.length - 1];

  /** Distance along the line of the closest point to p (may be <0 or >total). */
  const project = (p: Point): number => {
    let best = Infinity;
    let at = 0;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const len = cum[i] - cum[i - 1];
      if (len === 0) continue;
      let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (len * len);
      if (i > 1) t = Math.max(0, t);
      if (i < points.length - 1) t = Math.min(1, t);
      const cx = a.x + (b.x - a.x) * t;
      const cy = a.y + (b.y - a.y) * t;
      const d = Math.hypot(p.x - cx, p.y - cy);
      if (d < best) {
        best = d;
        at = cum[i - 1] + t * len;
      }
    }
    return at;
  };

  /** The point a distance s along the line (straight on past either end). */
  const pointAt = (s: number): Point => {
    let i = 1;
    while (i < points.length - 1 && cum[i] < s) i++;
    const a = points[i - 1];
    const b = points[i];
    const len = cum[i] - cum[i - 1];
    const t = len === 0 ? 0 : (s - cum[i - 1]) / len;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };

  return { total, project, pointAt };
}

/** Lane-aware badge spacing; see the file comment. Returns one position per badge. */
export function spaceBadges(
  badges: TrackBadge[],
  tracks: Track[],
  {
    gap = 2,
    clearance = 0,
  }: {
    gap?: number;
    /** Pixels to keep clear on each side of a street's outer lanes, so badges don't hide what is drawn there. */
    clearance?: number;
  } = {},
): Point[] {
  const pos: Point[] = badges.map((b) => ({ x: b.x, y: b.y }));
  const usable = tracks.filter((t) => t.points.length >= 2 && measure(t.points).total > 0);
  const byId = new Map(usable.map((t) => [t.id, t]));
  const members = new Map<string, number[]>();
  badges.forEach((b, i) => {
    if (b.track && byId.has(b.track)) members.set(b.track, [...(members.get(b.track) ?? []), i]);
  });

  // 1. Move each street's occupied rows beside the street, clear of the drawn
  //    lanes: lanes left of the street's middle to its left, the rest to its
  //    right, outermost lane outermost. With no clearance asked for, rows only
  //    fan apart enough not to touch, around where they are.
  const shift = new Map<string, Point>();
  const groups = new Map<string, Track[]>();
  for (const t of usable) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  for (const group of groups.values()) {
    const ref = group[0].points;
    const dx = ref[ref.length - 1].x - ref[0].x;
    const dy = ref[ref.length - 1].y - ref[0].y;
    const len = Math.hypot(dx, dy) || 1;
    const normal = { x: -dy / len, y: dx / len };
    const sideOf = (t: Track) => t.points.reduce((sum, p) => sum + p.x * normal.x + p.y * normal.y, 0) / t.points.length;
    const all = group.map(sideOf);
    const rows = group
      .filter((t) => members.has(t.id))
      .map((t) => ({ t, side: sideOf(t), r: Math.max(...members.get(t.id)!.map((i) => badges[i].r)) }))
      .sort((a, b) => a.side - b.side);
    if (rows.length === 0) continue;
    let target: number[];
    if (clearance > 0) {
      const lo = Math.min(...all) - clearance;
      const hi = Math.max(...all) + clearance;
      const mid = (lo + hi) / 2;
      const left = rows.filter((row) => row.side < mid - 0.5);
      const centre = rows.filter((row) => Math.abs(row.side - mid) <= 0.5);
      const right = rows.filter((row) => row.side > mid + 0.5);
      // A row on the middle lane joins whichever side has fewer rows.
      if (left.length <= right.length) left.push(...centre);
      else right.unshift(...centre);
      target = [];
      let edge = lo - gap;
      const l: number[] = [];
      for (let k = left.length - 1; k >= 0; k--) {
        l.unshift(edge - left[k].r);
        edge -= 2 * left[k].r + gap;
      }
      edge = hi + gap;
      const rr: number[] = [];
      for (const row of right) {
        rr.push(edge + row.r);
        edge += 2 * row.r + gap;
      }
      target = [...l, ...rr];
      rows.splice(0, rows.length, ...left, ...right);
    } else {
      target = spaceOrdered(
        rows.map((row) => row.side),
        rows.slice(1).map((row, k) => row.r + rows[k].r + gap),
      );
    }
    rows.forEach((row, k) => {
      const d = target[k] - row.side;
      shift.set(row.t.id, { x: normal.x * d, y: normal.y * d });
    });
  }

  // 2. Space each row's badges along its lane, in order.
  const axes: (Point | null)[] = badges.map(() => null);
  for (const [id, idx] of members) {
    const t = byId.get(id)!;
    const line = measure(t.points);
    const along = idx.map((i) => ({ i, s: line.project(badges[i]) })).sort((a, b) => a.s - b.s);
    const spaced = spaceOrdered(
      along.map((a) => a.s),
      along.slice(1).map((a, k) => badges[a.i].r + badges[along[k].i].r + gap),
    );
    const d = shift.get(id) ?? { x: 0, y: 0 };
    along.forEach((a, k) => {
      const p = line.pointAt(spaced[k]);
      pos[a.i] = { x: p.x + d.x, y: p.y + d.y };
      const q = line.pointAt(spaced[k] + 1);
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      axes[a.i] = { x: (q.x - p.x) / len, y: (q.y - p.y) / len };
    });
  }

  // 3. Resolve whatever still touches (other streets, free badges): slide
  //    along the row first so rows stay straight, then move freely if needed.
  const start = badges.map((b, i) => ({ x: pos[i].x, y: pos[i].y, r: b.r }));
  const slid = declutter(start, { gap, pull: 0.05, axes });
  return declutter(
    start.map((b, i) => ({ ...b, x: slid[i].x, y: slid[i].y })),
    { gap, pull: 0.15 },
  );
}

/**
 * Pushes overlapping badges apart, with a weak pull back toward where each
 * started. Used for whatever the lane model leaves touching.
 */
export function declutter(
  badges: Badge[],
  {
    gap = 2,
    iterations = 300,
    pull = 0.03,
    axes,
  }: {
    gap?: number;
    iterations?: number;
    pull?: number;
    /** Per badge, a unit direction it may only move along (null: any way). */
    axes?: (Point | null)[];
  } = {},
): Point[] {
  const n = badges.length;
  // Coincident anchors get a small deterministic nudge so they can separate.
  const pos = badges.map((b, i) => ({ x: b.x + Math.cos(i * 2.39996) * 0.01, y: b.y + Math.sin(i * 2.39996) * 0.01 }));

  const move = (i: number, dx: number, dy: number) => {
    const a = axes?.[i];
    if (a) {
      // Only the part of the push along the axis.
      const t = dx * a.x + dy * a.y;
      // Pick a direction even when pushed straight across the row.
      const along = Math.abs(t) > 1e-6 ? t : Math.hypot(dx, dy) * (i % 2 ? 1 : -1);
      pos[i].x += a.x * along;
      pos[i].y += a.y * along;
    } else {
      pos[i].x += dx;
      pos[i].y += dy;
    }
  };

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
        move(i, -ux * push, -uy * push);
        move(j, ux * push, uy * push);
      }
    if (overlaps === 0) break;
    // Pull back toward the start; fade it out so the last passes only separate.
    const k = pull * (1 - it / iterations);
    for (let i = 0; i < n; i++) {
      pos[i].x += (badges[i].x - pos[i].x) * k;
      pos[i].y += (badges[i].y - pos[i].y) * k;
    }
  }
  return pos;
}
