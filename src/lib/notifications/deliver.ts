import "server-only";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import nodemailer from "nodemailer";
import { stagingInstructionEmail, type RichEmail } from "./staging-email";

// Delivers queued notifications. Runs with the service role (server only):
// from the Vercel cron route, or when a director presses "Deliver now".
// Providers are optional; without one, messages stay pending.
// Email goes through Gmail (an App Password) when GMAIL_USER and
// GMAIL_APP_PASSWORD are set, otherwise through Resend.

function gmailConfigured() {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

export function providerStatus() {
  return {
    email: gmailConfigured() || Boolean(process.env.RESEND_API_KEY && process.env.NOTIFICATION_FROM_EMAIL),
    sms: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_FROM_NUMBER),
    worker: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
  };
}

interface Pending {
  id: string;
  channel: "email" | "sms" | "in_app";
  subject: string;
  body: string;
  recipient_address: string | null;
  related_table: string | null;
  related_id: string | null;
  profiles: { email: string | null; phone: string | null } | null;
}

let gmail: nodemailer.Transporter | null = null;

async function sendEmail(to: string, subject: string, text: string, rich?: RichEmail | null) {
  if (gmailConfigured()) {
    gmail ??= nodemailer.createTransport({
      service: "gmail",
      auth: { user: process.env.GMAIL_USER, pass: process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, "") },
    });
    const name = process.env.NOTIFICATION_FROM_NAME;
    await gmail.sendMail({
      from: name ? { name, address: process.env.GMAIL_USER! } : process.env.GMAIL_USER!,
      to,
      subject,
      text,
      ...(rich && {
        html: rich.html,
        attachments: rich.attachments.map((a) => ({ filename: a.filename, content: a.content, cid: a.cid, contentDisposition: "inline" as const })),
      }),
    });
    return;
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.NOTIFICATION_FROM_EMAIL,
      to: [to],
      subject,
      text,
      ...(rich && {
        html: rich.html,
        attachments: rich.attachments.map((a) => ({ filename: a.filename, content: a.content.toString("base64"), content_id: a.cid })),
      }),
    }),
  });
  if (!res.ok) throw new Error(`Email provider ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function sendSms(to: string, body: string) {
  const sid = process.env.TWILIO_ACCOUNT_SID!;
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: to, From: process.env.TWILIO_FROM_NUMBER!, Body: body.slice(0, 1500) }),
  });
  if (!res.ok) throw new Error(`SMS provider ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

function serviceDb() {
  return createServiceClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  });
}

/** With ids, delivers only those pending notifications. */
export async function deliverPending(eventId?: string, limit = 100, ids?: string[]) {
  const status = providerStatus();
  if (!status.worker) return { sent: 0, failed: 0, skipped: 0, error: "SUPABASE_SERVICE_ROLE_KEY is not set." };

  const db = serviceDb();
  let q = db
    .from("notifications")
    .select("id, channel, subject, body, recipient_address, related_table, related_id, profiles:recipient_id(email, phone)")
    .eq("status", "pending")
    .in("channel", ["email", "sms"])
    .order("created_at")
    .limit(limit);
  if (eventId) q = q.eq("event_id", eventId);
  if (ids) q = q.in("id", ids);
  const { data, error } = await q.returns<Pending[]>();
  if (error) return { sent: 0, failed: 0, skipped: 0, error: error.message };

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const n of data ?? []) {
    // SMS falls back to email when no SMS provider or phone number is available.
    const phone = n.channel === "sms" ? (n.recipient_address ?? n.profiles?.phone) : null;
    const useSms = n.channel === "sms" && status.sms && phone;
    const email = n.channel === "email" ? (n.recipient_address ?? n.profiles?.email) : n.profiles?.email;
    if (!useSms && !(status.email && email)) {
      skipped++;
      continue;
    }
    try {
      if (useSms) await sendSms(phone!, `${n.subject}\n${n.body}`);
      else {
        // Staging instructions go out as a full confirmation with the pass QR code;
        // if that can't be built, the plain text still goes.
        const rich =
          n.related_table === "staging_assignments" && n.related_id
            ? await stagingInstructionEmail(db, n.related_id, n.subject, n.body).catch(() => null)
            : null;
        await sendEmail(email!, n.subject, n.body, rich);
      }
      await db.from("notifications").update({ status: "sent", sent_at: new Date().toISOString(), error: null }).eq("id", n.id);
      sent++;
    } catch (e) {
      await db
        .from("notifications")
        .update({ status: "failed", error: e instanceof Error ? e.message : String(e) })
        .eq("id", n.id);
      failed++;
    }
  }
  return { sent, failed, skipped };
}

/**
 * Queues and sends one unit's confirmation (staging instructions with its
 * pass QR) now. The caller must already have checked that the user is the
 * event's director: `message` comes from assignment_instruction_messages(),
 * which only a director can call.
 */
export async function sendUnitConfirmationNow(
  eventId: string,
  message: { assignment_id: string; subject: string; body: string; recipient: string | null },
): Promise<{ sentTo: string | null; status: "sent" | "failed" | "pending"; error: string | null }> {
  const status = providerStatus();
  if (!status.worker) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set.");
  const db = serviceDb();

  const { data: owner, error: ownerError } = await db
    .from("staging_assignments")
    .select("parade_units(applications(submitted_by))")
    .eq("id", message.assignment_id)
    .single();
  if (ownerError) throw new Error(ownerError.message);
  const submittedBy = (owner as unknown as { parade_units: { applications: { submitted_by: string } | null } | null })
    .parade_units?.applications?.submitted_by;

  // An older copy still waiting is replaced by this one.
  await db
    .from("notifications")
    .update({ status: "cancelled", error: "Replaced by updated instructions" })
    .eq("status", "pending")
    .eq("related_table", "staging_assignments")
    .eq("related_id", message.assignment_id);

  const { data: n, error } = await db
    .from("notifications")
    .insert({
      event_id: eventId,
      recipient_id: submittedBy ?? null,
      channel: "email",
      subject: message.subject,
      body: message.body,
      related_table: "staging_assignments",
      related_id: message.assignment_id,
      recipient_address: message.recipient,
    })
    .select("id, recipient_address")
    .single();
  if (error) throw new Error(error.message);
  await db.from("staging_assignments").update({ instructions_sent_at: new Date().toISOString() }).eq("id", message.assignment_id);

  await deliverPending(eventId, 1, [n.id]);
  const { data: after } = await db.from("notifications").select("status, error, recipient_address").eq("id", n.id).single();
  return {
    sentTo: after?.recipient_address ?? n.recipient_address ?? null,
    status: (after?.status ?? "pending") as "sent" | "failed" | "pending",
    error: after?.error ?? null,
  };
}
