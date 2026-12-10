import "server-only";
import QRCode from "qrcode";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatDateTime } from "../format";
import { passUrl } from "../pass";

// The staging instruction email as a full confirmation: the same details as
// the printed confirmation letter, with the pass QR code shown in the email
// (an inline image, which mail apps display; data: URLs are blocked by Gmail).
// Built at delivery time, so it always shows the current placement.

export interface RichEmail {
  html: string;
  attachments: { filename: string; content: Buffer; cid: string }[];
}

interface Row {
  start_offset_ft: number | string;
  staging_blocks: { block_number: number; staging_lanes: { lane_number: number; staging_zones: { street_name: string } } } | null;
  parade_units: {
    name: string;
    sequence_number: number | null;
    pass_token: string;
    applications: {
      entry_name: string;
      responsible_contact_name: string;
      responsible_contact_phone: string;
      responsible_contact_email: string;
      organizations: { name: string } | null;
    } | null;
  } | null;
  events: {
    name: string;
    year: number;
    starts_at: string | null;
    timezone: string;
    host_organization: string | null;
    municipality: string | null;
    settings: Record<string, unknown> | null;
  } | null;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const lines = (s: string) => esc(s).replace(/\n/g, "<br>");

function origin(textBody: string) {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "");
  const m = textBody.match(/(https?:\/\/[^\s/]+)\/pass\/[0-9a-f]{32}/);
  if (m) return m[1];
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  return null;
}

export async function stagingInstructionEmail(
  db: SupabaseClient,
  assignmentId: string,
  subject: string,
  textBody: string,
): Promise<RichEmail | null> {
  const { data } = await db
    .from("staging_assignments")
    .select(
      "start_offset_ft, staging_blocks(block_number, staging_lanes(lane_number, staging_zones(street_name))), parade_units(name, sequence_number, pass_token, applications(entry_name, responsible_contact_name, responsible_contact_phone, responsible_contact_email, organizations(name))), events(name, year, starts_at, timezone, host_organization, municipality, settings)",
    )
    .eq("id", assignmentId)
    .maybeSingle();
  const r = data as unknown as Row | null;
  const unit = r?.parade_units;
  const event = r?.events;
  const site = origin(textBody);
  if (!r || !unit || !event || !site) return null;

  const url = passUrl(unit.pass_token, site);
  const qr = await QRCode.toBuffer(url, { type: "png", width: 360, margin: 1, errorCorrectionLevel: "M" });
  const app = unit.applications;
  const place = r.staging_blocks;
  const when = formatDateTime(event.starts_at, event.timezone);
  const instructions = typeof event.settings?.arrival_instructions === "string" ? event.settings.arrival_instructions.trim() : "";
  const host = event.host_organization ?? event.municipality ?? "";
  const updated = subject.startsWith("UPDATED:");

  const row = (label: string, value: string) =>
    `<tr><td style="padding:6px 12px 6px 0;font-weight:bold;vertical-align:top;white-space:nowrap">${label}</td><td style="padding:6px 0">${value}</td></tr>`;

  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f4f4f2">
<div style="max-width:600px;margin:0 auto;padding:24px 16px;font-family:Arial,Helvetica,sans-serif;color:#1c1f1d;font-size:15px;line-height:1.45">
  <div style="background:#ffffff;border:1px solid #ddd;border-radius:8px;padding:24px">
    ${host ? `<p style="margin:0;font-size:12px;letter-spacing:.05em;text-transform:uppercase;color:#555">${esc(host)}</p>` : ""}
    <h1 style="margin:4px 0 0;font-size:22px">${esc(`${event.year} ${event.name}`)}</h1>
    <p style="margin:2px 0 0;font-size:17px;font-weight:bold">Participant confirmation</p>
    ${when ? `<p style="margin:2px 0 0;color:#555">${esc(when)}</p>` : ""}
    ${updated ? `<p style="margin:16px 0 0;padding:10px 12px;background:#fff4d6;border:1px solid #e8c15a;border-radius:6px"><strong>Updated instructions.</strong> These replace any we sent you earlier.</p>` : ""}

    <p style="margin:18px 0 0">${app ? `${esc(app.responsible_contact_name)},<br><br>` : ""}Your unit <strong>&ldquo;${esc(unit.name)}&rdquo;</strong>${
      app && app.entry_name !== unit.name ? ` (entry &ldquo;${esc(app.entry_name)}&rdquo;)` : ""
    } is confirmed for the parade.</p>

    <table role="presentation" style="margin:18px 0 0;width:100%;border:2px solid #1c1f1d;border-radius:6px;border-collapse:separate;padding:8px 14px">
      ${row("Lineup position", unit.sequence_number ? `#${unit.sequence_number}` : "To be assigned")}
      ${row(
        "Staging location",
        place
          ? `${esc(place.staging_lanes.staging_zones.street_name)}, lane ${place.staging_lanes.lane_number}, block ${place.block_number}<br><span style="font-size:13px;color:#555">About ${Math.round(Number(r.start_offset_ft))} ft from the block start</span>`
          : "To be assigned",
      )}
      ${app?.organizations?.name ? row("Organization", esc(app.organizations.name)) : ""}
      ${app ? row("Contact", `${esc(app.responsible_contact_name)}<br>${esc(app.responsible_contact_phone)}`) : ""}
    </table>

    ${instructions ? `<h2 style="margin:22px 0 4px;font-size:16px">Arrival instructions</h2><p style="margin:0">${lines(instructions)}</p>` : ""}

    <h2 style="margin:22px 0 4px;font-size:16px">Your parade pass</h2>
    <p style="margin:0">Show this QR code to a staging marshal when you arrive, on your phone or printed.</p>
    <div style="text-align:center;margin:14px 0">
      <img src="cid:passqr" width="200" height="200" alt="Parade pass QR code" style="display:inline-block;width:200px;height:200px;border:1px solid #ddd;padding:6px;background:#fff">
    </div>
    <div style="text-align:center;margin:0 0 14px">
      <a href="${esc(url)}" style="display:inline-block;background:#1c1f1d;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:bold">Open my pass</a>
    </div>
    <p style="margin:0;font-size:13px;color:#555">Your pass page also has your dashboard sign and live parade status. Anyone with this link can see your pass, so share it only with your unit.</p>
    <p style="margin:6px 0 0;font-size:12px;color:#777;word-break:break-all">${esc(url)}</p>
  </div>
</div>
</body></html>`;

  return { html, attachments: [{ filename: "parade-pass-qr.png", content: qr, cid: "passqr" }] };
}
