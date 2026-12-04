// Staging layout types (from the staging_layout() RPC) and placement helpers.
// The database re-validates every placement; these helpers guide the director.

export type SegmentStatus = "open" | "restricted" | "temporarily_closed" | "unavailable";

export interface GeoLine {
  type: "LineString";
  coordinates: [number, number][];
}
export interface GeoPoint {
  type: "Point";
  coordinates: [number, number];
}

export interface LayoutAssignment {
  id: string;
  unit_id: string;
  unit_name: string;
  sequence_number: number | null;
  unit_status: string;
  start_offset_ft: number;
  occupied_length_ft: number;
  /** The unit's own length (vehicles and trailers); the rest of the spot is separation. */
  footprint_length_ft?: number | null;
  separation_ft?: number | null;
  status: "proposed" | "approved" | "flagged" | "released";
  flag_reason: string | null;
  override_reason: string | null;
  instructions_sent_at: string | null;
}

export interface LayoutBlock {
  id: string;
  block_number: number;
  usable_length_ft: number;
  permitted_width_ft: number;
  base_status: SegmentStatus;
  effective_status: SegmentStatus;
  safety_restricted: boolean;
  accessibility_notes: string | null;
  turning_notes: string | null;
  restriction_notes: string | null;
  geometry: GeoLine | null;
  assignments: LayoutAssignment[];
}

export interface LayoutLane {
  id: string;
  lane_number: number;
  direction: string;
  width_ft: number;
  surveyed: boolean;
  geometry: GeoLine | null;
  blocks: LayoutBlock[];
}

export interface LayoutZone {
  id: string;
  code: string;
  street_name: string;
  description: string | null;
  primary_use: "fire_apparatus" | "general" | "overflow";
  field_validated: boolean;
  length_ft: number | null;
  geometry: GeoLine | null;
  /** The street this one empties onto; null means it leads straight to the merge. */
  feeds_into_zone_id: string | null;
  feeds_into: string | null;
  flow_notes: string | null;
  lanes: LayoutLane[];
}

export interface LayoutCheckpoint {
  id: string;
  code: string;
  name: string;
  sequence: number;
  is_merge_point: boolean;
  is_finish: boolean;
  field_validated: boolean;
  geometry: GeoPoint;
}

export interface LayoutRouteSegment {
  id: string;
  sequence: number;
  name: string;
  length_ft: number;
  field_validated: boolean;
  geometry: GeoLine;
}

export interface LayoutRestriction {
  id: string;
  status: SegmentStatus;
  reason: string;
  is_safety: boolean;
  zone_id: string | null;
  lane_id: string | null;
  block_id: string | null;
  responsible_authority: string;
  effective_from: string;
  effective_to: string | null;
  active: boolean;
}

export interface StagingLayout {
  zones: LayoutZone[];
  route: LayoutRouteSegment[];
  checkpoints: LayoutCheckpoint[];
  restrictions: LayoutRestriction[];
}

export const STATUS_COLORS: Record<SegmentStatus, string> = {
  open: "#2f7d4f",
  restricted: "#c98a0b",
  temporarily_closed: "#b3261e",
  unavailable: "#6b6f6c",
};

export const STATUS_LABELS: Record<SegmentStatus, string> = {
  open: "Open",
  restricted: "Restricted",
  temporarily_closed: "Temporarily closed",
  unavailable: "Unavailable",
};

const active = (a: { status: string }) => a.status !== "released";

export function reservedLength(block: LayoutBlock) {
  return block.assignments.filter(active).reduce((s, a) => s + Number(a.occupied_length_ft), 0);
}

/** First offset where `length` fits without overlapping, or null if it doesn't fit anywhere. */
export function firstFreeOffset(block: LayoutBlock, length: number, ignoreAssignmentId?: string): number | null {
  const taken = block.assignments
    .filter((a) => active(a) && a.id !== ignoreAssignmentId)
    .map((a) => [Number(a.start_offset_ft), Number(a.start_offset_ft) + Number(a.occupied_length_ft)] as const)
    .sort((x, y) => x[0] - y[0]);
  let cursor = 0;
  for (const [start, end] of taken) {
    if (start - cursor >= length) return cursor;
    cursor = Math.max(cursor, end);
  }
  return Number(block.usable_length_ft) - cursor >= length ? cursor : null;
}

/**
 * Room to reserve for a unit: its length with the separation in front of it
 * and again behind it, so every unit has clear space at both ends. The
 * database only requires length + separation, which placement falls back to
 * when a block is tight.
 */
export function suggestedSpotLength(unit: { footprint_length_ft: number; separation_ft: number }) {
  return Number(unit.footprint_length_ft) + 2 * Number(unit.separation_ft);
}

/** Feet of a spot left in front of and behind a unit centred in it. */
export function spotMargins(occupied: number, unitLength: number | null | undefined) {
  if (unitLength == null) return { front: 0, back: 0 };
  const spare = Math.max(0, occupied - Math.min(Number(unitLength), occupied));
  return { front: spare / 2, back: spare / 2 };
}

export type PlacementProblem = { severity: "error" | "warning"; message: string };

/** Mirrors validate_staging_assignment() so the director sees problems before saving. */
export function checkPlacement(
  block: LayoutBlock,
  unit: { footprint_length_ft: number; footprint_width_ft: number; separation_ft: number },
  startOffset: number,
  occupied: number,
  ignoreAssignmentId?: string,
): PlacementProblem[] {
  const problems: PlacementProblem[] = [];
  const required = Number(unit.footprint_length_ft) + Number(unit.separation_ft);
  if (block.effective_status === "temporarily_closed" || block.effective_status === "unavailable") {
    problems.push({ severity: "error", message: `Block is ${STATUS_LABELS[block.effective_status].toLowerCase()}.` });
  } else if (block.effective_status === "restricted") {
    problems.push(
      block.safety_restricted
        ? { severity: "error", message: "Block has a safety restriction. Change the approved plan first." }
        : { severity: "warning", message: "Block is restricted. An override reason is required." },
    );
  }
  if (occupied < required) {
    problems.push({ severity: "error", message: `Needs ${required} ft (footprint + separation); ${occupied} ft entered.` });
  }
  if (startOffset < 0 || startOffset + occupied > Number(block.usable_length_ft)) {
    problems.push({
      severity: "error",
      message: `Doesn't fit: block has ${block.usable_length_ft} ft usable; this ends at ${startOffset + occupied} ft.`,
    });
  }
  if (Number(unit.footprint_width_ft) > Number(block.permitted_width_ft)) {
    problems.push({
      severity: "error",
      message: `Unit is ${unit.footprint_width_ft} ft wide; block permits ${block.permitted_width_ft} ft.`,
    });
  }
  const overlap = block.assignments.find(
    (a) =>
      active(a) &&
      a.id !== ignoreAssignmentId &&
      startOffset < Number(a.start_offset_ft) + Number(a.occupied_length_ft) &&
      Number(a.start_offset_ft) < startOffset + occupied,
  );
  if (overlap) problems.push({ severity: "error", message: `Overlaps ${overlap.unit_name}.` });
  return problems;
}

export interface StagedPosition {
  unit_id: string;
  zone: string;
  lane_id: string;
  lane_label: string;
  block_number: number;
  start_offset_ft: number;
}

export function stagedPositions(layout: StagingLayout): Map<string, StagedPosition> {
  const out = new Map<string, StagedPosition>();
  for (const z of layout.zones)
    for (const l of z.lanes)
      for (const b of l.blocks)
        for (const a of b.assignments.filter(active))
          out.set(a.unit_id, {
            unit_id: a.unit_id,
            zone: z.street_name,
            lane_id: l.id,
            lane_label: `${z.street_name} lane ${l.lane_number}`,
            block_number: b.block_number,
            start_offset_ft: Number(a.start_offset_ft),
          });
  return out;
}

export interface LineupWarning {
  unit_ids: string[];
  message: string;
}

/**
 * Units leave a lane front to back (block 1, offset 0 first). A unit placed
 * behind another in the same lane but scheduled earlier would have to pass it.
 */
export function lineupFeasibility(orderedUnitIds: string[], positions: Map<string, StagedPosition>): LineupWarning[] {
  const warnings: LineupWarning[] = [];
  const byLane = new Map<string, { id: string; seq: number; pos: StagedPosition }[]>();
  orderedUnitIds.forEach((id, i) => {
    const pos = positions.get(id);
    if (!pos) return;
    const list = byLane.get(pos.lane_id) ?? [];
    list.push({ id, seq: i + 1, pos });
    byLane.set(pos.lane_id, list);
  });
  for (const list of byLane.values()) {
    const physical = [...list].sort(
      (a, b) => a.pos.block_number - b.pos.block_number || a.pos.start_offset_ft - b.pos.start_offset_ft,
    );
    for (let i = 0; i < physical.length; i++) {
      for (let j = i + 1; j < physical.length; j++) {
        if (physical[j].seq < physical[i].seq) {
          warnings.push({
            unit_ids: [physical[i].id, physical[j].id],
            message: `#${physical[j].seq} is staged behind #${physical[i].seq} in ${physical[i].pos.lane_label} and would have to pass it.`,
          });
        }
      }
    }
  }
  return warnings;
}

/**
 * Streets a unit staged in `zoneId` drives through to reach the merge, starting
 * with its own street. Stops if the chain loops (the database forbids that).
 */
export function flowPath(zones: Pick<LayoutZone, "id" | "street_name" | "feeds_into_zone_id">[], zoneId: string): string[] {
  const byId = new Map(zones.map((z) => [z.id, z]));
  const path: string[] = [];
  const seen = new Set<string>();
  let cursor = byId.get(zoneId);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    path.push(cursor.street_name);
    cursor = cursor.feeds_into_zone_id ? byId.get(cursor.feeds_into_zone_id) : undefined;
  }
  return path;
}

export interface FlowNode {
  zone: Pick<LayoutZone, "id" | "street_name" | "feeds_into_zone_id" | "lanes">;
  feeders: FlowNode[];
}

/** The staging streets as a tree rooted at the streets that lead straight to the merge. */
export function flowTree<Z extends Pick<LayoutZone, "id" | "street_name" | "feeds_into_zone_id" | "lanes">>(zones: Z[]): FlowNode[] {
  const ids = new Set(zones.map((z) => z.id));
  const build = (z: Z, seen: Set<string>): FlowNode => ({
    zone: z,
    feeders: zones
      .filter((f) => f.feeds_into_zone_id === z.id && !seen.has(f.id))
      .map((f) => build(f, new Set([...seen, f.id]))),
  });
  return zones
    .filter((z) => !z.feeds_into_zone_id || !ids.has(z.feeds_into_zone_id))
    .map((z) => build(z, new Set([z.id])));
}

/**
 * Where a street with no "feeds into" leads: the first checkpoint after the
 * merge (the parade start), or the merge itself if the route has no other.
 */
export function flowExit(checkpoints: Pick<LayoutCheckpoint, "name" | "sequence" | "is_merge_point" | "is_finish">[]): string {
  const sorted = [...checkpoints].sort((a, b) => a.sequence - b.sequence);
  const merge = sorted.find((c) => c.is_merge_point);
  const after = sorted.find((c) => !c.is_merge_point && !c.is_finish && (!merge || c.sequence > merge.sequence));
  return (after ?? merge)?.name ?? "Parade route";
}

// Short staging lines: an equirectangular distance is plenty accurate.
function measureLine(line: GeoLine) {
  const pts = line.coordinates;
  const k = pts.length ? Math.cos((pts[0][1] * Math.PI) / 180) : 1;
  const seg = pts.slice(1).map((p, i) => Math.hypot((p[0] - pts[i][0]) * k, p[1] - pts[i][1]));
  const total = seg.reduce((sum, d) => sum + d, 0);
  /** Index of the segment holding `target` (a distance along the line) and how far into it. */
  const locate = (fraction: number) => {
    let target = Math.min(1, Math.max(0, fraction)) * total;
    for (let i = 0; i < seg.length; i++) {
      if (target <= seg[i] || i === seg.length - 1) return { i, t: seg[i] === 0 ? 0 : Math.min(1, target / seg[i]) };
      target -= seg[i];
    }
    return { i: 0, t: 0 };
  };
  const at = (i: number, t: number): [number, number] => {
    const [lng0, lat0] = pts[i];
    const [lng1, lat1] = pts[i + 1];
    return [lat0 + (lat1 - lat0) * t, lng0 + (lng1 - lng0) * t];
  };
  return { pts, locate, at };
}

/** [lat, lng] of the point a given fraction (0–1) along a line, by distance. */
export function pointAlong(line: GeoLine, fraction: number): [number, number] | null {
  const pts = line.coordinates;
  if (pts.length === 0) return null;
  if (pts.length === 1) return [pts[0][1], pts[0][0]];
  const m = measureLine(line);
  const { i, t } = m.locate(fraction);
  return m.at(i, t);
}

/** [lat, lng] points of the stretch of a line between two fractions (0–1) of its length. */
export function lineSlice(line: GeoLine, from: number, to: number): [number, number][] {
  if (line.coordinates.length < 2 || to <= from) return [];
  const m = measureLine(line);
  const a = m.locate(from);
  const b = m.locate(to);
  const out: [number, number][] = [m.at(a.i, a.t)];
  for (let i = a.i + 1; i <= b.i; i++) out.push([m.pts[i][1], m.pts[i][0]]);
  out.push(m.at(b.i, b.t));
  return out;
}

export interface UnitMarker {
  unit_id: string;
  zone_id: string;
  lane_id: string;
  block_id: string;
  /** Lineup number, or null while the lineup isn't set. */
  sequence_number: number | null;
  unit_name: string;
  status: LayoutAssignment["status"];
  /** "Street · lane N · block N" */
  place: string;
  position: [number, number];
  /** The unit's own length on the curb, to scale ([lat, lng] points). */
  unit_span: [number, number][];
  /** The clear space in front of and behind it, to scale; empty when there is none. */
  front_span: [number, number][];
  back_span: [number, number][];
  /** Feet from the front of the block: where the spot starts, the unit starts and ends, and the spot ends. */
  start_ft: number;
  unit_start_ft: number;
  unit_end_ft: number;
  end_ft: number;
}

/**
 * Where each placed unit sits on the map, to scale: the unit centred in its
 * stretch of the block, with clear space in front and behind, and its badge at
 * the middle of the unit. Ordered by lineup number,
 * unnumbered units last.
 */
export function unitMarkers(layout: StagingLayout): UnitMarker[] {
  const out: UnitMarker[] = [];
  for (const z of layout.zones)
    for (const l of z.lanes)
      for (const b of l.blocks) {
        if (!b.geometry || b.usable_length_ft <= 0) continue;
        const usable = Number(b.usable_length_ft);
        for (const a of b.assignments.filter(active)) {
          const start = Number(a.start_offset_ft);
          const end = start + Number(a.occupied_length_ft);
          // Older layouts without the unit's length draw the whole spot as the unit.
          const { front, back } = spotMargins(end - start, a.footprint_length_ft);
          const unitStart = start + front;
          const unitEnd = end - back;
          const position = pointAlong(b.geometry, (unitStart + unitEnd) / 2 / usable);
          if (!position) continue;
          out.push({
            unit_id: a.unit_id,
            zone_id: z.id,
            lane_id: l.id,
            block_id: b.id,
            sequence_number: a.sequence_number,
            unit_name: a.unit_name,
            status: a.status,
            place: `${z.street_name} · lane ${l.lane_number} · block ${b.block_number}`,
            position,
            unit_span: lineSlice(b.geometry, unitStart / usable, unitEnd / usable),
            front_span: lineSlice(b.geometry, start / usable, unitStart / usable),
            back_span: lineSlice(b.geometry, unitEnd / usable, end / usable),
            start_ft: start,
            unit_start_ft: unitStart,
            unit_end_ft: unitEnd,
            end_ft: end,
          });
        }
      }
  return out.sort(
    (x, y) => (x.sequence_number ?? Infinity) - (y.sequence_number ?? Infinity) || x.unit_name.localeCompare(y.unit_name),
  );
}

export interface LaneTrack {
  lane_id: string;
  zone_id: string;
  /** [lat, lng] points, front of the lane (block 1) first. */
  line: [number, number][];
}

/**
 * Each lane's line for laying out badges: its own geometry, or its blocks'
 * lines joined in block order.
 */
export function laneTracks(layout: StagingLayout): LaneTrack[] {
  const out: LaneTrack[] = [];
  for (const z of layout.zones)
    for (const l of z.lanes) {
      const coords =
        l.geometry?.coordinates ??
        [...l.blocks].sort((a, b) => a.block_number - b.block_number).flatMap((b) => b.geometry?.coordinates ?? []);
      if (coords.length >= 2) out.push({ lane_id: l.id, zone_id: z.id, line: coords.map(([lng, lat]) => [lat, lng]) });
    }
  return out;
}
