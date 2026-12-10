import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { stagingInstructionEmail } = await import("../staging-email");

const row = {
  start_offset_ft: 65,
  staging_blocks: { block_number: 2, staging_lanes: { lane_number: 1, staging_zones: { street_name: "South Lord Street" } } },
  parade_units: {
    name: "Tower 361 <Ladder>",
    sequence_number: 14,
    pass_token: "0123456789abcdef0123456789abcdef",
    applications: {
      entry_name: "Southport Fire Department",
      responsible_contact_name: "Pat Smith",
      responsible_contact_phone: "910-555-0100",
      responsible_contact_email: "pat@example.test",
      organizations: { name: "Southport Fire Department" },
    },
  },
  events: {
    name: "Christmas Parade",
    year: 2026,
    starts_at: "2026-12-12T23:00:00Z",
    timezone: "America/New_York",
    host_organization: "City of Southport",
    municipality: null,
    settings: { arrival_instructions: "Arrive by 5:00 pm.\nPark trailers on Moore St." },
  },
};

function fakeDb(data: unknown) {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data, error: null }) };
  return { from: () => q } as never;
}

describe("stagingInstructionEmail", () => {
  it("builds the full confirmation with the pass QR code", async () => {
    const text = "Your unit ... https://parade.example.test/pass/0123456789abcdef0123456789abcdef";
    const r = await stagingInstructionEmail(fakeDb(row), "a1", "UPDATED: 2026 Christmas Parade: staging instructions", text);
    expect(r).not.toBeNull();
    const html = r!.html;
    expect(html).toContain("Updated instructions.");
    expect(html).toContain("#14");
    expect(html).toContain("South Lord Street, lane 1, block 2");
    expect(html).toContain("Arrive by 5:00 pm.<br>Park trailers on Moore St.");
    expect(html).toContain("Tower 361 &lt;Ladder&gt;");
    expect(html).toContain('src="cid:passqr"');
    expect(html).toContain("https://parade.example.test/pass/0123456789abcdef0123456789abcdef");
    expect(r!.attachments[0].cid).toBe("passqr");
    expect(r!.attachments[0].content.subarray(1, 4).toString()).toBe("PNG");
    if (process.env.EMAIL_PREVIEW)
      writeFileSync(process.env.EMAIL_PREVIEW, html.replace("cid:passqr", `data:image/png;base64,${r!.attachments[0].content.toString("base64")}`));
  });

  it("falls back to plain text when the placement is gone or no site address is known", async () => {
    expect(await stagingInstructionEmail(fakeDb(null), "a1", "s", "body")).toBeNull();
    expect(await stagingInstructionEmail(fakeDb(row), "a1", "s", "no link here")).toBeNull();
  });
});
