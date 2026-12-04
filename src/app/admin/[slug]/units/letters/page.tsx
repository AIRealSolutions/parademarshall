import Link from "next/link";
import QRCode from "qrcode";
import { createClient } from "@/lib/supabase/server";
import { requireStaffEvent } from "@/lib/data";
import { isDirector } from "@/lib/domain/roles";
import { formatDateTime } from "@/lib/format";
import { passUrl } from "@/lib/pass";
import { siteOrigin } from "@/lib/site-origin";
import { PrintButton } from "@/components/print-button";
import { Notice } from "@/components/ui";

// Hard-copy backup of the confirmation email: one US Letter page per unit with
// the same staging details, arrival instructions and pass link (plus its QR),
// to mail, hand out at check-in, or use when email isn't available.

interface Place {
  status: string;
  start_offset_ft: number | string;
  staging_blocks: { block_number: number; staging_lanes: { lane_number: number; staging_zones: { street_name: string } } };
}
interface App {
  entry_name: string;
  status: string;
  responsible_contact_name: string;
  responsible_contact_phone: string;
  responsible_contact_email: string;
  organizations: { name: string } | null;
}

export default async function LettersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ unit?: string }>;
}) {
  const { slug } = await params;
  const { unit: onlyUnit } = await searchParams;
  const { event, access } = await requireStaffEvent(slug);
  if (!isDirector(access)) return <Notice tone="warn">Letters can be printed by the director or assistant director.</Notice>;

  const supabase = await createClient();
  let q = supabase
    .from("parade_units")
    .select(
      "id, name, sequence_number, pass_token, applications(entry_name, status, responsible_contact_name, responsible_contact_phone, responsible_contact_email, organizations(name)), staging_assignments(status, start_offset_ft, staging_blocks(block_number, staging_lanes(lane_number, staging_zones(street_name))))",
    )
    .eq("event_id", event.id)
    .not("status", "in", "(withdrawn,finished)")
    .order("sequence_number", { ascending: true, nullsFirst: false })
    .order("name");
  if (onlyUnit) q = q.eq("id", onlyUnit);
  const { data: units } = await q;

  const origin = await siteOrigin();
  const instructions = typeof event.settings?.arrival_instructions === "string" ? event.settings.arrival_instructions : "";
  const title = `${event.year} ${event.name}`;
  const when = formatDateTime(event.starts_at, event.timezone);

  const letters = await Promise.all(
    (units ?? []).map(async (u) => {
      const url = passUrl(u.pass_token, origin);
      return {
        id: u.id,
        name: u.name,
        sequence: u.sequence_number,
        url,
        svg: await QRCode.toString(url, { type: "svg", margin: 1 }),
        app: u.applications as unknown as App | null,
        place: (u.staging_assignments as unknown as Place[]).find((a) => a.status === "approved") ?? null,
      };
    }),
  );
  const unplaced = letters.filter((l) => !l.place).length;

  return (
    <div className="space-y-6">
      <style>{`
        @page { size: letter portrait; margin: 0.6in; }
        @media print {
          body { background: #fff !important; }
          .letter { break-after: page; page-break-after: always; border: none !important; box-shadow: none !important; padding: 0 !important; }
          .letter:last-of-type { break-after: auto; page-break-after: auto; }
        }
      `}</style>

      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold">Confirmation letters</h1>
          <p className="text-sm text-muted">
            {letters.length} {letters.length === 1 ? "unit" : "units"} · US Letter, one page each. Hard-copy backup of the confirmation email.
          </p>
          {onlyUnit && (
            <Link href={`/admin/${slug}/units/letters`} className="text-sm text-brand hover:underline">
              Show all units
            </Link>
          )}
        </div>
        <div className="flex items-center gap-4">
          <Link href={`/admin/${slug}/units/passes`} className="text-sm text-brand hover:underline">
            Pass cards →
          </Link>
          <Link href={`/admin/${slug}/units/signs`} className="text-sm text-brand hover:underline">
            Dashboard signs →
          </Link>
          <PrintButton label={letters.length === 1 ? "Print letter" : "Print all letters"} />
        </div>
      </div>

      {unplaced > 0 && (
        <div className="print:hidden">
          <Notice tone="warn">
            {unplaced} {unplaced === 1 ? "unit has" : "units have"} no approved staging spot yet; {unplaced === 1 ? "its letter says" : "their letters say"}{" "}
            &quot;to be assigned&quot;. Approve placements on the Staging page first for complete letters.
          </Notice>
        </div>
      )}

      {letters.length === 0 && <Notice tone="info">No active units yet. Units are created when an application is approved.</Notice>}

      {letters.map((l) => (
        <article key={l.id} className="letter mx-auto max-w-[8.5in] rounded-md border border-border bg-white p-10 text-black shadow-sm">
          <header className="border-b-2 border-black pb-3">
            <p className="text-sm uppercase tracking-wide">{event.host_organization ?? event.municipality ?? ""}</p>
            <h2 className="text-2xl font-bold">{title}</h2>
            <p className="text-lg font-semibold">Participant confirmation</p>
            {when && <p className="text-sm">{when}</p>}
          </header>

          <section className="mt-5 grid grid-cols-[1fr_auto] gap-6">
            <div className="space-y-1 text-sm">
              {l.app && (
                <>
                  <p className="font-semibold">{l.app.responsible_contact_name}</p>
                  {l.app.organizations?.name && <p>{l.app.organizations.name}</p>}
                  <p>{l.app.responsible_contact_phone}</p>
                  <p>{l.app.responsible_contact_email}</p>
                </>
              )}
              <p className="pt-4 text-base">
                Your unit <strong>&ldquo;{l.name}&rdquo;</strong>
                {l.app && l.app.entry_name !== l.name && <> (entry &ldquo;{l.app.entry_name}&rdquo;)</>} is confirmed for the parade.
              </p>
            </div>
            <div className="text-center">
              <div className="w-40" dangerouslySetInnerHTML={{ __html: l.svg }} />
              <p className="mt-1 text-xs">Scan for your live pass</p>
            </div>
          </section>

          <section className="mt-6 rounded-md border-2 border-black p-4">
            <dl className="grid grid-cols-[10rem_1fr] gap-y-2 text-base">
              <dt className="font-semibold">Lineup position</dt>
              <dd>{l.sequence ? `#${l.sequence}` : "To be assigned"}</dd>
              <dt className="font-semibold">Staging location</dt>
              <dd>
                {l.place ? (
                  <>
                    {l.place.staging_blocks.staging_lanes.staging_zones.street_name}, lane {l.place.staging_blocks.staging_lanes.lane_number}, block{" "}
                    {l.place.staging_blocks.block_number}
                    <span className="text-sm"> (about {Math.round(Number(l.place.start_offset_ft))} ft from the block start)</span>
                  </>
                ) : (
                  "To be assigned"
                )}
              </dd>
            </dl>
          </section>

          {instructions && (
            <section className="mt-6">
              <h3 className="font-semibold">Arrival instructions</h3>
              <p className="mt-1 whitespace-pre-line text-sm">{instructions}</p>
            </section>
          )}

          <section className="mt-6 text-sm">
            <h3 className="font-semibold">On parade day</h3>
            <p className="mt-1">
              Bring this letter or your pass, on your phone or printed, and show it to a staging marshal when you arrive. Your pass page also has your
              dashboard sign and live parade status:
            </p>
            <p className="mt-1 font-mono text-xs break-all">{l.url}</p>
            <p className="mt-2 text-xs">Anyone with this link can see your pass, so share it only with your unit.</p>
          </section>
        </article>
      ))}
    </div>
  );
}
