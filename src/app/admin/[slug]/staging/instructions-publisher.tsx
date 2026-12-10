"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge, Notice, buttonClass } from "@/components/ui";
import { previewArrivalInstructions, sendArrivalInstructions, type InstructionPreview } from "@/lib/actions/staff";
import type { useAction } from "@/components/use-action";

type Action = ReturnType<typeof useAction>;

// Publish staging instructions to participants: new placements only, or a
// resend of every approved placement after the directions were changed.
// Each path shows the emails exactly as they will be sent before queueing.
export function InstructionsPublisher({
  eventId,
  slug,
  awaitingInstructions,
  sentInstructions,
  action,
  bare = false,
}: {
  eventId: string;
  slug: string;
  awaitingInstructions: number;
  sentInstructions: number;
  action: Action;
  // Inside a card that has its own title.
  bare?: boolean;
}) {
  const [preview, setPreview] = useState<{ resend: boolean; messages: InstructionPreview[] } | null>(null);
  const [open, setOpen] = useState(0);
  const [loading, startLoading] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function load(resend: boolean) {
    setError(null);
    startLoading(async () => {
      const r = await previewArrivalInstructions(eventId, resend);
      if (r.error) setError(r.error);
      else {
        setPreview({ resend, messages: r.data ?? [] });
        setOpen(0);
      }
    });
  }

  async function queue() {
    if (!preview) return;
    const n = preview.messages.length;
    if (preview.resend && !window.confirm(`Resend staging instructions to all ${n} placed unit(s)? Each will be marked as an update.`)) return;
    const ok = await action.run(
      () => sendArrivalInstructions(eventId, preview.resend),
      (q) => `${q ?? 0} instruction email(s) queued. Send them from Communications → Deliver pending now.`,
    );
    if (ok) setPreview(null);
  }

  const missing = preview?.messages.filter((m) => !m.recipient).length ?? 0;
  const shown = preview?.messages[open];

  return (
    <section className={bare ? "space-y-2" : "space-y-2 border-t border-border pt-4"}>
      {!bare && <h3 className="text-sm font-semibold">Publish to participants</h3>}
      <p className="text-xs text-muted">
        Emails each entry&apos;s responsible contact with its staging location, the{" "}
        <Link href={`/admin/${slug}/settings#arrival_instructions`} className="text-brand hover:underline">
          arrival instructions from Settings
        </Link>{" "}
        and its parade pass. To change the directions, edit the arrival instructions or move placements first (moved
        placements must be re-approved), then preview and resend. Queued emails go out from{" "}
        <Link href={`/admin/${slug}/communications`} className="text-brand hover:underline">
          Communications → Deliver pending now
        </Link>
        . For a paper backup,{" "}
        <Link href={`/admin/${slug}/units/letters`} className="text-brand hover:underline">
          print confirmation letters
        </Link>
        .
      </p>
      <div className="flex flex-wrap gap-2">
        <button className={buttonClass("secondary")} disabled={loading || action.pending || awaitingInstructions === 0} onClick={() => load(false)}>
          Preview new ({awaitingInstructions})
        </button>
        <button
          className={buttonClass("secondary")}
          disabled={loading || action.pending || awaitingInstructions + sentInstructions === 0}
          onClick={() => load(true)}
        >
          Preview resend to all ({awaitingInstructions + sentInstructions})
        </button>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}

      {preview && (
        <div className="space-y-2 rounded-md border border-border p-2">
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="font-medium">
              {preview.resend ? "Resend to all placed units" : "New placements"}: {preview.messages.length} email(s)
            </span>
            <button className="text-xs text-muted hover:underline" onClick={() => setPreview(null)}>
              Close
            </button>
          </div>
          {preview.messages.length === 0 ? (
            <p className="text-xs text-muted">Nothing to send.</p>
          ) : (
            <>
              {missing > 0 && (
                <Notice tone="warn">
                  {missing} entr{missing === 1 ? "y has" : "ies have"} no responsible contact email; their message goes to the
                  account that submitted the application.
                </Notice>
              )}
              <ul className="max-h-40 space-y-0.5 overflow-y-auto text-xs">
                {preview.messages.map((m, i) => (
                  <li key={m.assignment_id}>
                    <button className={`w-full text-left hover:underline ${i === open ? "font-semibold" : ""}`} onClick={() => setOpen(i)}>
                      {m.unit_name} → {m.recipient ?? "submitter's account"}
                      {m.sent_at && <span className="ml-1"><Badge tone="neutral">update</Badge></span>}
                    </button>
                  </li>
                ))}
              </ul>
              {shown && (
                <div className="rounded bg-stone-50 p-2 text-xs">
                  <p className="font-medium">{shown.subject}</p>
                  <pre className="mt-1 font-sans whitespace-pre-wrap">{shown.body}</pre>
                </div>
              )}
              <button className={buttonClass()} disabled={action.pending} onClick={queue}>
                {preview.resend ? `Resend to all ${preview.messages.length}` : `Queue ${preview.messages.length} email(s)`}
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
