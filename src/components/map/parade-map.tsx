"use client";

import "leaflet/dist/leaflet.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap, useMapEvents } from "react-leaflet";
import L, { type LatLngBoundsExpression, type LatLngExpression, type LatLngTuple } from "leaflet";
import { spaceBadges } from "@/lib/domain/declutter";
import { STATUS_COLORS, STATUS_LABELS, laneTracks, reservedLength, type GeoLine, type GeoPoint, type LaneTrack, type StagingLayout, type UnitMarker } from "@/lib/domain/staging";

export interface MapRoute {
  name: string;
  geometry: GeoLine;
}
export interface MapCheckpoint {
  code: string;
  name: string;
  geometry: GeoPoint;
  is_finish?: boolean;
  is_merge_point?: boolean;
}

export interface DrawState {
  mode: "line" | "point";
  points: LatLngTuple[];
  onChange: (points: LatLngTuple[]) => void;
}

export interface ParadeMapProps {
  layout?: StagingLayout;
  route?: MapRoute[];
  checkpoints?: MapCheckpoint[];
  selectedBlockId?: string | null;
  selectedZoneId?: string | null;
  onSelectBlock?: (blockId: string) => void;
  draw?: DrawState | null;
  className?: string;
  /** "staging" zooms to the staging streets; "all" shows the whole route. */
  fit?: "staging" | "all";
  /** One line drawn prominently, e.g. a participant's staging spot. */
  highlight?: { geometry: GeoLine; label: string } | null;
  /** Numbered badges at each placed unit's spot (its lineup number). */
  markers?: UnitMarker[];
  /** Frame these lines instead of the default view, e.g. one street's lanes. */
  focus?: GeoLine[];
  /** Closest zoom when framing (default 18; close-ups use 20). */
  maxFitZoom?: number;
  /** Zoom with the mouse wheel (off by default so pages scroll). */
  scrollWheelZoom?: boolean;
}

const toLatLngs = (g: GeoLine | null | undefined): LatLngTuple[] =>
  g ? g.coordinates.map(([lng, lat]) => [lat, lng] as LatLngTuple) : [];

const pointLatLng = (g: GeoPoint): LatLngTuple => [g.coordinates[1], g.coordinates[0]];

function FitBounds({ bounds, maxZoom = 18 }: { bounds: LatLngTuple[]; maxZoom?: number }) {
  const map = useMap();
  const key = bounds.length;
  useEffect(() => {
    if (bounds.length > 1) map.fitBounds(bounds as LatLngBoundsExpression, { padding: [24, 24], maxZoom });
    // Fit once per geometry set, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key]);
  return null;
}

// Draggable handles. Leaflet's default marker images don't bundle with Next,
// so handles are plain styled divs.
const vertexIcon = L.divIcon({
  className: "",
  html: '<div style="width:18px;height:18px;border-radius:9999px;background:#7c3aed;border:3px solid #fff;box-shadow:0 0 0 1px #7c3aed"></div>',
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});
const midpointIcon = L.divIcon({
  className: "",
  html: '<div style="width:12px;height:12px;border-radius:9999px;background:#fff;border:2px solid #7c3aed;opacity:.85"></div>',
  iconSize: [12, 12],
  iconAnchor: [6, 6],
});

const badgeSize = (label: string) => (label.length > 2 ? 28 : 22);

// Lineup-number badge. Approved spots are solid; proposed or flagged ones are
// outlined so a draft plan isn't mistaken for the final one.
const markerIcons = new Map<string, L.DivIcon>();
function markerIcon(label: string, status: UnitMarker["status"]) {
  const key = `${label}|${status}`;
  let icon = markerIcons.get(key);
  if (!icon) {
    const solid = status === "approved";
    const color = status === "flagged" ? "#b3261e" : "#1c1f1d";
    const size = badgeSize(label);
    icon = L.divIcon({
      className: "",
      html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;display:flex;align-items:center;justify-content:center;font:700 12px/1 system-ui,sans-serif;background:${solid ? color : "#fff"};color:${solid ? "#fff" : color};border:2px solid ${solid ? "#fff" : color};box-shadow:0 0 0 1px ${color};-webkit-print-color-adjust:exact;print-color-adjust:exact">${label}</div>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
    markerIcons.set(key, icon);
  }
  return icon;
}

const round = (ll: L.LatLng): LatLngTuple => [Number(ll.lat.toFixed(6)), Number(ll.lng.toFixed(6))];

/**
 * Editing layer: drag a purple point to move it, drag a white midpoint to add a
 * point between two others, tap a point to remove it, tap the map to extend the
 * line from its far end (or to place a checkpoint).
 */
function DrawLayer({ draw }: { draw: DrawState }) {
  const { points, onChange, mode } = draw;
  // Tapping "Remove point" also reaches the map as a click once the popup is
  // gone; ignore map taps briefly so it doesn't add a point where it was.
  const ignoreClicksUntil = useRef(0);
  useMapEvents({
    click(e) {
      if (Date.now() < ignoreClicksUntil.current) return;
      if ((e.originalEvent.target as Element | null)?.closest?.(".leaflet-popup")) return;
      onChange(mode === "point" ? [round(e.latlng)] : [...points, round(e.latlng)]);
    },
  });
  const move = (i: number, ll: L.LatLng) => onChange(points.map((p, j) => (j === i ? round(ll) : p)));
  const insert = (i: number, ll: L.LatLng) => onChange([...points.slice(0, i + 1), round(ll), ...points.slice(i + 1)]);
  const remove = (i: number) => {
    ignoreClicksUntil.current = Date.now() + 400;
    onChange(points.filter((_, j) => j !== i));
  };
  const midpoints =
    mode === "line"
      ? points.slice(1).map((p, i) => [(points[i][0] + p[0]) / 2, (points[i][1] + p[1]) / 2] as LatLngTuple)
      : [];
  return (
    <>
      {mode === "line" && points.length > 1 && (
        <Polyline positions={points} pathOptions={{ color: "#7c3aed", weight: 5, dashArray: "6 6" }} interactive={false} />
      )}
      {midpoints.map((m, i) => (
        <Marker
          key={`m${i}-${m[0]}-${m[1]}`}
          position={m}
          icon={midpointIcon}
          draggable
          title="Drag to add a point here"
          eventHandlers={{ dragend: (e) => insert(i, (e.target as L.Marker).getLatLng()) }}
        />
      ))}
      {points.map((p, i) => (
        <Marker
          key={`v${i}`}
          position={p}
          icon={vertexIcon}
          draggable
          title={`Point ${i + 1}: drag to move`}
          eventHandlers={{
            drag: (e) => move(i, (e.target as L.Marker).getLatLng()),
            dragend: (e) => move(i, (e.target as L.Marker).getLatLng()),
          }}
        >
          {mode === "line" && points.length > 2 && (
            <Popup>
              <button type="button" className="text-sm font-medium text-rose-700" onClick={() => remove(i)}>
                Remove point {i + 1}
              </button>
            </Popup>
          )}
        </Marker>
      ))}
    </>
  );
}

const SPOT_COLORS: Record<UnitMarker["status"], string> = {
  approved: "#1c1f1d",
  proposed: "#1c1f1d",
  flagged: "#b3261e",
  released: "#6b6f6c",
};

/**
 * One unit's staging spot drawn to scale on its lane: a dark bar the length of
 * the unit itself (dashed while only proposed), centred between pale stretches
 * for the clear space in front and behind. Free curb shows the block's status
 * colour underneath.
 */
function UnitSpot({ marker: m, onSelect }: { marker: UnitMarker; onSelect?: (blockId: string) => void }) {
  const click = onSelect ? { click: () => onSelect(m.block_id) } : undefined;
  const color = SPOT_COLORS[m.status];
  const tip = (
    <Tooltip sticky>
      <strong>{m.sequence_number ? `#${m.sequence_number} ` : ""}{m.unit_name}</strong>
      <br />
      {m.place}
      <br />
      Unit {m.unit_start_ft}–{m.unit_end_ft} ft
      {m.end_ft > m.unit_end_ft && ` · ${m.unit_start_ft - m.start_ft} ft clear in front, ${m.end_ft - m.unit_end_ft} ft behind`}
      {m.status !== "approved" && ` (${m.status})`}
    </Tooltip>
  );
  return (
    <>
      {[m.front_span, m.back_span].map((span, k) =>
        span.length > 1 ? (
          <Polyline key={k} positions={span} eventHandlers={click} pathOptions={{ color: "#fff", weight: 5, opacity: 0.9, lineCap: "butt" }}>
            {tip}
          </Polyline>
        ) : null,
      )}
      {m.unit_span.length > 1 && (
        <Polyline
          positions={m.unit_span}
          eventHandlers={click}
          pathOptions={{ color, weight: 9, opacity: 1, lineCap: "butt", dashArray: m.status === "approved" ? undefined : "6 3" }}
        >
          {tip}
        </Polyline>
      )}
    </>
  );
}

/**
 * Numbered unit badges laid out by the lane spacing model (see declutter.ts):
 * each badge sits centred on its unit, moved along its lane (in lineup order)
 * only as far as needed so that nothing overlaps at the current zoom. Each unit's spot is drawn
 * to scale under the badges, with a thin line to its badge when the badge had
 * to move.
 * Re-spaces on every zoom or resize.
 */
function UnitMarkersLayer({
  markers,
  tracks,
  onSelectBlock,
}: {
  markers: UnitMarker[];
  tracks: LaneTrack[];
  onSelectBlock?: (blockId: string) => void;
}) {
  const map = useMap();
  const [placed, setPlaced] = useState<LatLngTuple[] | null>(null);
  const spread = useCallback(() => {
    const px = (ll: LatLngTuple) => map.latLngToLayerPoint(ll);
    const pos = spaceBadges(
      markers.map((m) => {
        const a = px(m.position);
        return { x: a.x, y: a.y, r: badgeSize(m.sequence_number ? String(m.sequence_number) : "?") / 2, track: m.lane_id };
      }),
      tracks.map((t) => ({ id: t.lane_id, group: t.zone_id, points: t.line.map((ll) => { const p = px(ll); return { x: p.x, y: p.y }; }) })),
    );
    setPlaced(pos.map((q) => round(map.layerPointToLatLng(L.point(q.x, q.y)))));
  }, [map, markers, tracks]);
  useEffect(() => spread(), [spread]);
  useMapEvents({ zoomend: spread, viewreset: spread, resize: spread });

  return (
    <>
      {markers.map((m) => (
        <UnitSpot key={`s${m.unit_id}`} marker={m} onSelect={onSelectBlock} />
      ))}
      {markers.map((m, i) => {
        const at = placed?.[i] ?? m.position;
        const moved = map.latLngToLayerPoint(at).distanceTo(map.latLngToLayerPoint(m.position)) > 3;
        return moved ? (
          <Polyline key={`l${m.unit_id}`} positions={[m.position, at]} interactive={false} pathOptions={{ color: "#1c1f1d", weight: 1, opacity: 0.7 }} />
        ) : null;
      })}
      {markers.map((m, i) => (
        <Marker key={m.unit_id} position={placed?.[i] ?? m.position} icon={markerIcon(m.sequence_number ? String(m.sequence_number) : "?", m.status)}>
          <Tooltip direction="top" offset={[0, -12]}>
            <strong>{m.sequence_number ? `#${m.sequence_number} ` : ""}{m.unit_name}</strong>
            <br />
            {m.place}
            {m.status !== "approved" && ` (${m.status})`}
          </Tooltip>
        </Marker>
      ))}
    </>
  );
}

export default function ParadeMap({
  layout,
  route = layout?.route ?? [],
  checkpoints = layout?.checkpoints ?? [],
  selectedBlockId,
  selectedZoneId,
  onSelectBlock,
  draw,
  className = "h-[28rem]",
  fit = "staging",
  highlight = null,
  markers = [],
  focus,
  maxFitZoom,
  scrollWheelZoom = false,
}: ParadeMapProps) {
  // Staging views zoom to the staging streets; route views show the whole route.
  const bounds = useMemo(() => {
    const pts: LatLngTuple[] = [];
    if (focus?.length) {
      focus.forEach((g) => pts.push(...toLatLngs(g)));
      if (pts.length > 1) return pts;
    }
    if (highlight) pts.push(...toLatLngs(highlight.geometry));
    layout?.zones.forEach((z) => pts.push(...toLatLngs(z.geometry)));
    if (fit === "staging" && pts.length > 1) return pts;
    route.forEach((r) => pts.push(...toLatLngs(r.geometry)));
    checkpoints.forEach((c) => pts.push(pointLatLng(c.geometry)));
    return pts;
  }, [route, checkpoints, layout, fit, highlight, focus]);

  const tracks = useMemo(() => (layout ? laneTracks(layout) : []), [layout]);

  const center: LatLngExpression = bounds[0] ?? [33.9165, -78.0195];

  return (
    <div className={`overflow-hidden rounded-lg border border-border ${className} ${draw ? "cursor-crosshair" : ""}`}>
      <MapContainer center={center} zoom={16} maxZoom={21} zoomSnap={0.25} className="h-full w-full" scrollWheelZoom={scrollWheelZoom}>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxNativeZoom={19}
          maxZoom={21}
        />
        <FitBounds bounds={bounds} maxZoom={maxFitZoom} />

        {route.map((r) => (
          <Polyline key={r.name} positions={toLatLngs(r.geometry)} pathOptions={{ color: "#1d4ed8", weight: 6, opacity: 0.55 }}>
            <Tooltip sticky>{r.name}</Tooltip>
          </Polyline>
        ))}

        {layout?.zones.map((z) => (
          <Polyline
            key={z.id}
            positions={toLatLngs(z.geometry)}
            pathOptions={{ color: z.id === selectedZoneId ? "#7c3aed" : "#1c1f1d", weight: z.id === selectedZoneId ? 3 : 1, opacity: 0.6, dashArray: "2 6" }}
          />
        ))}

        {layout?.zones.flatMap((z) =>
          z.lanes.flatMap((l) =>
            l.blocks.map((b) => {
              const positions = toLatLngs(b.geometry);
              if (positions.length < 2) return null;
              const selected = b.id === selectedBlockId;
              const reserved = reservedLength(b);
              return (
                <Polyline
                  key={b.id}
                  positions={positions}
                  eventHandlers={onSelectBlock && !draw ? { click: () => onSelectBlock(b.id) } : undefined}
                  pathOptions={{
                    color: selected ? "#7c3aed" : STATUS_COLORS[b.effective_status],
                    weight: selected ? 10 : 6,
                    opacity: selected ? 1 : 0.85,
                    lineCap: "butt",
                  }}
                >
                  <Tooltip sticky>
                    <strong>
                      {z.street_name} · lane {l.lane_number} · block {b.block_number}
                    </strong>
                    <br />
                    {STATUS_LABELS[b.effective_status]} · {reserved}/{b.usable_length_ft} ft reserved
                    {b.assignments.length > 0 && (
                      <>
                        <br />
                        {b.assignments.map((a) => a.unit_name).join(", ")}
                      </>
                    )}
                  </Tooltip>
                </Polyline>
              );
            }),
          ),
        )}

        {checkpoints.map((c) => (
          <CircleMarker
            key={c.code}
            center={pointLatLng(c.geometry)}
            radius={8}
            pathOptions={{ color: "#fff", weight: 2, fillColor: c.is_finish ? "#b3261e" : "#1d4ed8", fillOpacity: 1 }}
          >
            <Tooltip direction="right">{c.name}</Tooltip>
          </CircleMarker>
        ))}

        {markers.length > 0 && <UnitMarkersLayer markers={markers} tracks={tracks} onSelectBlock={draw ? undefined : onSelectBlock} />}

        {highlight && (
          <Polyline positions={toLatLngs(highlight.geometry)} pathOptions={{ color: "#7c3aed", weight: 10, opacity: 0.9 }}>
            <Tooltip permanent direction="top">
              {highlight.label}
            </Tooltip>
          </Polyline>
        )}

        {draw && <DrawLayer draw={draw} />}
      </MapContainer>
    </div>
  );
}
