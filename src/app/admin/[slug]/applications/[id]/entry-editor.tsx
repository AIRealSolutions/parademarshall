"use client";

import { useState } from "react";
import { Field, Notice, buttonClass } from "@/components/ui";
import { useAction } from "@/components/use-action";
import { updateEntryDetails, type EntryDetails } from "@/lib/actions/staff";

// Staff correction of what the participant entered. Changes are recorded in
// the entry's history. Unit names and vehicles are managed separately.
export function EntryEditor({ applicationId, initial }: { applicationId: string; initial: EntryDetails }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(initial);
  const action = useAction();
  const text = (k: keyof EntryDetails) => ({
    id: k,
    value: String(v[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value }),
    className: "input text-sm",
  });

  if (!open)
    return (
      <div className="space-y-2">
        {action.message && <Notice tone="good">{action.message}</Notice>}
        <button className={buttonClass("secondary")} onClick={() => { setV(initial); setOpen(true); }}>
          Edit entry details
        </button>
      </div>
    );

  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => updateEntryDetails(applicationId, v), "Entry details saved.")) setOpen(false);
      }}
    >
      {action.error && <Notice tone="bad">{action.error}</Notice>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Entry name" htmlFor="entry_name" required><input {...text("entry_name")} required /></Field>
        <Field label="Participants" htmlFor="participant_count"><input {...text("participant_count")} type="number" min={0} /></Field>
        <Field label="Responsible contact" htmlFor="responsible_contact_name" required><input {...text("responsible_contact_name")} required /></Field>
        <Field label="Contact phone" htmlFor="responsible_contact_phone" required><input {...text("responsible_contact_phone")} type="tel" required /></Field>
        <Field label="Contact email" htmlFor="responsible_contact_email" required hint="Confirmation and staging emails go here.">
          <input {...text("responsible_contact_email")} type="email" required />
        </Field>
        <Field label="Public name" htmlFor="public_name" hint="Shown to spectators; blank uses the entry name."><input {...text("public_name")} /></Field>
      </div>
      <Field label="Purpose" htmlFor="purpose"><textarea {...text("purpose")} rows={2} /></Field>
      <Field label="Public description" htmlFor="public_description"><textarea {...text("public_description")} rows={2} /></Field>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={v.has_animals} onChange={(e) => setV({ ...v, has_animals: e.target.checked })} /> Animals
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={v.has_amplified_sound} onChange={(e) => setV({ ...v, has_amplified_sound: e.target.checked })} /> Amplified sound
        </label>
      </div>
      <Field label="Safety requirements" htmlFor="safety_requirements"><textarea {...text("safety_requirements")} rows={2} /></Field>
      <Field label="Accessibility needs" htmlFor="accessibility_needs"><textarea {...text("accessibility_needs")} rows={2} /></Field>
      <p className="text-xs text-muted">
        Unit names (used in confirmation emails) and footprints are edited under Units → Manage. Already-sent emails are not
        changed; send the confirmation again after correcting.
      </p>
      <div className="flex gap-2">
        <button className={buttonClass()} disabled={action.pending}>Save</button>
        <button type="button" className={buttonClass("secondary")} disabled={action.pending} onClick={() => setOpen(false)}>Cancel</button>
      </div>
    </form>
  );
}
