import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { requireStaffEvent } from "@/lib/data";
import { formatDateTime } from "@/lib/format";
import { unitMarkers, type StagingLayout } from "@/lib/domain/staging";
import { ParadeMap } from "@/components/map";
import { PrintButton } from "@/components/print-button";
import { Notice } from "@/components/ui";

// Printable staging map: every placed unit shown on the staging streets and the
// golf cart lot by its lineup number, with a numbered key. For marshals'
// clipboards and to post at check-in.
export default async function StagingPrintMap({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { event } = await requireStaffEvent(slug);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("staging_layout", { p_event_id: event.id });
  if (error || !data) return <Notice tone="bad">Could not load staging: {error?.message}</Notice>;
  const layout = data as StagingLayout;
  const markers = unitMarkers(layout);
  const unnumbered = markers.filter((m) => !m.sequence_number).length;
  const draft = markers.filter((m) => m.status !== "approved").length;

  return (
    <div className="space-y-4">
      <style>{`
        @page { size: letter landscape; margin: 0.35in; }
        @media print {
          body { background: #fff !important; }
          .leaflet-control-zoom { display: none !important; }
        }
      `}</style>

      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold">Printable staging map</h1>
          <p className="text-sm text-muted">
            Each circle is a unit at its staging spot, labeled with its lineup number. Drag or zoom the map to frame it, then print (landscape).
          </p>
          <Link href={`/admin/${slug}/staging`} className="text-sm text-brand hover:underline">
            ← Back to Staging
          </Link>
        </div>
        <PrintButton label="Print map" />
      </div>

      {(unnumbered > 0 || draft > 0) && (
        <div className="print:hidden">
          <Notice tone="warn">
            {unnumbered > 0 && `${unnumbered} placed ${unnumbered === 1 ? "unit has" : "units have"} no lineup number yet and ${unnumbered === 1 ? "shows" : "show"} "?" (set numbers in the Lineup Builder). `}
            {draft > 0 && `${draft} ${draft === 1 ? "placement is" : "placements are"} not approved yet and ${draft === 1 ? "is" : "are"} drawn as an outline.`}
          </Notice>
        </div>
      )}

      <header className="hidden print:block">
        <h1 className="text-lg font-bold">
          {event.year} {event.name}: Staging map
        </h1>
        <p className="text-xs">
          Numbers are lineup positions · Printed {formatDateTime(new Date().toISOString(), event.timezone)}
        </p>
      </header>

      <div className="w-[10.3in] max-w-full overflow-x-auto print:max-w-none">
        <ParadeMap layout={layout} markers={markers} fit="staging" scrollWheelZoom className="h-[6.4in] w-[10.3in]" />
      </div>

      <p className="text-xs text-muted print:text-black">
        <span className="mr-1 inline-block h-3 w-3 rounded-full bg-[#1c1f1d] align-middle" /> approved spot ·{" "}
        <span className="mr-1 inline-block h-3 w-3 rounded-full border-2 border-[#1c1f1d] align-middle" /> proposed, not yet approved ·{" "}
        <span className="mr-1 inline-block h-3 w-3 rounded-full border-2 border-[#b3261e] align-middle" /> flagged · ? no lineup number yet
      </p>

      {markers.length === 0 ? (
        <Notice tone="info">No units are placed yet. Place units on the Staging page and they appear here.</Notice>
      ) : (
        <section className="break-before-page">
          <h2 className="mb-2 font-semibold">Key</h2>
          <ol className="columns-1 gap-6 text-sm sm:columns-2 lg:columns-3 print:columns-3 print:text-[11px]">
            {markers.map((m) => (
              <li key={m.unit_id} className="mb-1 break-inside-avoid">
                <span className="inline-block w-8 font-mono font-semibold">{m.sequence_number ?? "?"}</span>
                <span className="font-medium">{m.unit_name}</span>
                <span className="text-muted print:text-black"> · {m.place}</span>
                {m.status !== "approved" && <span className="text-muted print:text-black"> ({m.status})</span>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
