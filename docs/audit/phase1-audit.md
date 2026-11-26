# Phase 1 Audit: ParadeMarshal Multi-City Conversion

**Date:** 2026-11-26
**Scope:** Phase 1 of the InteractiveParades development plan: inventory both parade projects, run the baseline tests, and record what can be reused and what is risky.
**Repositories:**
- `AIRealSolutions/parademarshall` (main @ `498e2c0`, last commit 2026-11-20)
- `AIRealSolutions/NC4thofjuly` (main @ `e7335fb`, last commit 2026-07-03). This is the "second parade project" the plan could not find.

No application code was changed. No production systems were touched.

---

## 1. Baseline results

| Check | parademarshall | NC4thofjuly |
|---|---|---|
| Install | ✅ `npm ci` | ✅ `pnpm install --frozen-lockfile` |
| Typecheck | ✅ 0 errors (needs `next build` or `next dev` to run first, which generates the image type declarations) | ✅ `tsc --noEmit` clean |
| Lint | ✅ `eslint` clean | — (no lint script) |
| Unit tests | ✅ 28/28 (vitest, domain logic) | ✅ 21/21 (vitest) |
| Production build | ✅ `next build` | not run (needs a MySQL database and the Manus OAuth environment variables) |
| Database tests | ✅ 9 migrations + seed + 6 SQL suites pass on PostgreSQL 16 + PostGIS 3 (business rules, operations, engagement, fire chief, police, pass) | none |

**Phase 1 gate (reconciled inventory and baseline test results): met.**

---

## 2. The two projects compared

| | parademarshall | NC4thofjuly |
|---|---|---|
| Purpose | Parade operations platform (Southport Christmas Parade) | Festival website, committee back office and live parade board (NC 4th of July) |
| Stack | Next.js 15, Supabase Postgres + PostGIS, RLS, Realtime, Vercel | Vite/React 19, Express + tRPC, Socket.IO, Drizzle **MySQL**, Manus OAuth/runtime |
| Fits the plan's target stack | **Yes**, matches it exactly | **No**: different database, auth, hosting model, and Socket.IO needs a long-running server (it can't run as Vercel serverless) |
| Size | about 11k lines of TS/TSX | about 23k lines (much of it shadcn/ui and Manus scaffolding) |
| Tables | 31 | 14 |
| Server-side rule enforcement | Strong: `SECURITY DEFINER` workflows, RLS, audit log, exclusion constraints, idempotent offline actions, all tested in SQL | Weak (see §4) |
| Multi-event | Every record is scoped to an event | Scoped by `year` only, with one festival built in |

### Feature crosswalk

| Capability | parademarshall | NC4thofjuly | Decision |
|---|---|---|---|
| Registration, waivers, QR pass | ✅ full | basic forms | Keep PM |
| Returning-participant renewal | annual duplication | ✅ "returning" lookup flow | **Port the UX idea** (prefill from last year) |
| Special-group signup (Shriners) | categories | ✅ dedicated flow, auto-assigned staging zone | **Generalize** into "category-specific forms plus a default staging zone" |
| Staging map, lanes, footprints | ✅ PostGIS editor | text zone/spot fields | Keep PM |
| Lineup, dispatch, holds | ✅ | session + "current unit" | Keep PM |
| Marshal check-in / checkpoints | ✅ signed in, role-based, offline queue | ✅ PIN-gated station screens | Keep PM. **Consider a PIN or station-code quick login** for volunteers without email accounts (done safely, see §4) |
| Staging-zone marshal (no-show, walk-up entry) | partial (check-in) | ✅ | **Port**: walk-up/late entry and zone roster |
| Live board (big-screen display) | dispatch center | ✅ dark "command center" board | **Port** as a read-only kiosk view |
| "Find My Unit" / unit tracker with ETA | pass page | ✅ public search + ETA | **Port** into the spectator portal (PM-08), using sanitized data only |
| Parade Day Reset / rehearsal mode | — | ✅ | **Port**: needed for the Phase 3 rehearsal gate |
| Festival content (events, heritage, queens, committees, volunteers) | — | ✅ | Out of scope for ParadeMarshal. It could later become an optional "Festival Site" module, or the NC 4th of July site can stay standalone and link in |
| Payments, entry media | not built | not built | Build new (PM-12, PM-13) |

**Recommendation:** Use **parademarshall as the single codebase**. Treat NC4thofjuly as a **feature donor and the second pilot customer**: the NC 4th of July Festival is a natural second, unrelated tenant for the Phase 2 two-tenant isolation gate. Do not merge the codebases. The lineup data in `NC4thofjuly/seed-lineup.mjs` (101 real units) can be imported into a ParadeMarshal event to test that migration path.

---

## 3. parademarshall: what the multi-city conversion touches

### 3.1 Important naming conflict
`public.organizations` and `organization_members` **already exist**, but they mean **participant organizations** (the groups that apply to march, linked from `applications.organization_id`). They are not customer tenants. Events have **no owner**: `events.host_organization` is free text, and staff access comes from `event_roles` per event.

The plan's data model (`organizations`, `organization_members`, `organization_subscriptions`) would collide with these tables. **Proposal:** name the tenant layer `accounts` / `account_members` / `account_subscriptions` / `module_entitlements`, add `events.account_id`, and leave the participant `organizations` table alone. (The alternative, renaming the existing tables to `participant_organizations`, touches RLS, the workflows, the tests and the UI. It's higher risk with no benefit.)

### 3.2 Tenancy model today
- Isolation is **per event**, using `is_event_staff(event_id)` / role helpers in about 84 RLS policies. This is a solid base: account isolation can be added by making "account admin" give staff rights on that account's events, without rewriting each policy.
- `is_system_admin` overrides everything. It should stay platform-only, and every use of it should be audited before onboarding real customers.
- Spectators read only `publications` snapshots. This already meets the plan's "sanitized spectator snapshots" requirement.
- Realtime uses the same RLS, so account scoping comes along automatically once the policies include it.

### 3.3 Hard-coded Southport assumptions (outside seed data)
Few, and all in the presentation layer:

| File | What's hard-coded |
|---|---|
| `src/app/page.tsx` | "Southport, North Carolina", "Southport Christmas Parade", "A Southport tradition". The home page is the Southport landing page. It should become the InteractiveParades/ParadeMarshal landing page, with per-event branding |
| `src/lib/images/index.ts` | Southport Fire Department photos used as site imagery. These should become per-event branding assets in Storage |
| `src/app/globals.css` | Theme colors and a comment. Move them to event/account branding settings |
| `src/app/admin/[slug]/dispatch/page.tsx` | One label or comment reference |
| `supabase/migrations/…09_staging_flow.sql` | A comment only |
| `.env.example` | `NEXT_PUBLIC_DEFAULT_EVENT_SLUG`, and a Southport sender name |
| tests | Southport fixtures. These are fine, but should be paired with a second, fictional town |

The routing, staging flow, footprints and checkpoints are already **data-driven**. The Southport geometry lives only in `seed.sql` and is marked `field_validated = false`.

### 3.4 Other gaps against the plan
- No customer onboarding wizard. Events are created by SQL or seed (README step 5).
- No templates beyond "duplicate to next year".
- No billing or entitlements (PM-12).
- No CI workflow in the repo (`.github/` is absent). Add a GitHub Actions workflow for build, lint, typecheck, vitest and `test:db`. All of these already run headless (PostGIS installs from apt).
- OSM tiles: switch to a commercial provider before public launch (the README already notes this).
- Notifications cron runs once a day on Vercel Hobby. Parade-day alerts need Pro, or the "Deliver pending now" path.

---

## 4. NC4thofjuly: security findings (relevant if it is used on a live parade day)

These matter now if the NC 4th of July site runs live operations in 2027. They are also the reasons not to adopt its operations layer.

| Severity | Finding | Where |
|---|---|---|
| **High** | **Socket.IO events are unauthenticated.** Anyone who connects to `/api/parade-socket` can send `parade:marshal_confirm`, `parade:checkpoint_pass`, `parade:unit_status` and `parade:session_update`, and change any unit's status or the parade session. The PIN gate exists only in the browser. | `server/paradeSocket.ts` |
| **High** | **Public endpoints return participants' phone numbers.** `paradeLive.units` and `paradeLive.searchUnits` are public and return full `parade_units` rows, including `contactName` and `contactPhone`. Search also matches on contact name. | `server/routers.ts:324,431`, `server/db.ts:360` |
| Medium | `stagingAddUnit` is a public mutation (the repo's own todo lists this as open). Anyone can add units. | `server/routers.ts:439` |
| Medium | Marshal PINs are 4 digits, stored in plain text, with no rate limit on `marshalPin.verify`, so they can be guessed by brute force in minutes. | `drizzle/schema.ts:297`, `server/db.ts:456` |
| Low | Tied to the Manus runtime and OAuth (`server/_core/*`, `vite-plugin-manus-runtime`). Hosting it anywhere else means replacing the auth. | `server/_core/sdk.ts` |

**Minimum fixes if NC4thofjuly stays in use:** require a server-verified marshal session token on every socket write and on `stagingAddUnit`; return a public projection (number, name, type, status, zone) from the public endpoints; rate-limit and lengthen the PINs.

---

## 5. Risks carried into Phase 2

1. **Tenant layer naming**: see §3.1. Decide before writing migrations.
2. **Migrating existing data:** the Southport 2026 event (and any production rows on the live Supabase project) must be assigned to a first account in a reversible migration. Production row counts were not inspected in this audit.
3. **Dispatch and safety invariants** must keep passing `test:db` unchanged after every tenancy migration. They're the regression net.
4. **Field validation:** all Southport staging geometry is still a placeholder.
5. **Real-time scaling:** Supabase Realtime limits at peak spectator load are untested. Spectators should poll published snapshots and not subscribe to Realtime.

---

## 6. Proposed Phase 2 plan (weeks 3–5)

1. Migration: `accounts`, `account_members` (owner/admin/billing roles), `events.account_id` (backfill the Southport event into a "Southport Christmas Parade" account), `account_subscriptions`, `module_entitlements`.
2. RLS: account admins get staff rights on their account's events. Add `test_account_isolation.sql` with **two unrelated accounts** (Southport, plus a fictional demo town or NC 4th of July) and prove there's no cross-account read or write across tables, Storage and Realtime.
3. Server-side `create_event_for_account()` workflow, plus an onboarding wizard UI (steps 1–3 of the plan's wizard; the map steps reuse the existing editor).
4. Event templates: generalize "duplicate to next year" into "create from template".
5. Move Southport branding from code into event/account settings; neutral platform home page.
6. Fictional demo event seed (for the InteractiveParades.com demo).
7. GitHub Actions CI running all five checks.

Backlog items carried from NC4thofjuly: rehearsal reset mode, live board kiosk view, staging-zone roster and walk-up entry, returning-participant prefill, public "Find My Unit" search with ETA.
