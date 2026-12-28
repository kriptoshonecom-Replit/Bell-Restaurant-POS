# Bell POS

Restaurant point of sale for table and quick service, starting with a seat-based ordering workflow and a clearly labeled virtual checkout emulator.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/bell-pos/` — POS experience and theme.
- `artifacts/api-server/src/routes/pos.ts` — POS order, kitchen-send, and simulated-payment API.
- `lib/api-spec/openapi.yaml` — source of truth for the POS API contract.
- `lib/db/src/schema/pos.ts` — PostgreSQL schema for tables, menu items, orders, order lines, and simulator payments.

## Architecture decisions

- Order totals are derived from persisted order lines; the API validates simulator payments against the current subtotal.
- Tables carry floor-plan coordinates and shape; menu items carry required/optional modifier groups with single/multiple choice rules.
- Selected modifier labels and their added prices are saved with each order line so order totals and receipts use the same choice snapshot.
- Simulated approvals are explicitly marked as simulator results and never represent real card processing.
- Demo cash/card/tip totals are attributed to a browser-session shift and demo employee; they are not a trustworthy payroll record or settlement report.
- Demo floor and menu rows are inserted idempotently by the POS API; they are sample data, not a live restaurant configuration.
- Payment provider details stay outside the POS workflow so a real provider can be added behind the same payment boundary.

## Product

The POS supports a visual floor plan, table and seat assignment, categorized menu search, free and priced modifier choices, kitchen-send workflow, quick-service and takeaway orders, and simulated checkout/receipt preview.

## User preferences

- Brand: Bell. Slogan: “Ready. Set. Ring.” Do not add ™; name clearance has not been completed.
- Use the supplied Bell mark and orange accent over charcoal, with both dark and light themes.
- Use the supplied Bell wordmark in the interface and Poppins as the application sans-serif font.
- Keep table-service and quick-service POS in one product.
- Kiosk flow: Bell welcome screen → staff PIN/card sign-in → choose the role assigned for today → floor plan. Selecting a table or starting a quick order opens the dedicated full-screen order view.
- Locking/exiting from the floor or order screen preserves the checked-in staff member and role for the browser session. Unlock requires only the PIN/card credential and returns directly to the floor; it must not repeat clock-in or role selection.
- Employees may choose an assigned role at clock-in. Changing roles after clock-in requires manager authorization; the local demo accepts manager PIN `2468` or card token `MGR-2468` only as a simulation, and production must verify the manager server-side.
- Keep the floor screen focused on the map, sections, and working service actions. Do not add dashboard panels, recent activity, or admin navigation. A compact top-bar tape for the signed-in employee's current shift is allowed, including date/time, terminal identity, and simulated cash/card/tip totals.
- Floor section buttons, the table-status legend, and floor quick-action labels should use 12px text; align the legend beside the section buttons, flush with their bottom edge.
- Floor quick actions: quick order, table view (name/amount/server, `N/A` when no server), attach, detach, gift card lookup, loyalty lookup (both placeholders until integrated), table transfer, change role, clock out, lock/exit.
- Clock out ends the current employee's shift only after manager PIN/card approval (same demo manager flow as role change), then returns to the welcome screen. Clock out is blocked while the employee owns any open table; they must close (pay) or transfer it first. Lock/exit keeps the shift.
- Table transfer moves all the current server's open tables to another server after their PIN/card. Demo receiver: Mark, `1009` / `CARD-1009`. Ownership and table groups are browser-session only.
- Keep order entry separate from the floor plan: ticket and seat sheet on the left, menu taking roughly the right two-thirds, categories above the menu grid. Do not embed ticket entry in the floor view.
- Until a staff-authentication and daily-role API exists, label any local PIN/card sign-in as demonstration-only; it is not production authentication.
- Keep payments provider-agnostic; Stripe is the intended first processor, with NCR/Verifone as a possible later adapter.
- The virtual payment terminal is simulation-only until a real payment integration is connected.
- User decisions (Dec 2026): stay on PostgreSQL if it covers everything; use Stripe now (sandbox, emulated PIN pad via Terminal simulated reader, test key only, stored in the `BELL` secret); NCR access is under review. Devices remain in scope. Cash is still simulator-only.

## Gotchas

- Demo prices are illustrative and exclude tax; no real store tax or currency rules have been configured.
- The current workspace did not expose a Stripe integration when the initial build started. Do not imply live card processing is active.
- The Bell name has known same-category uses from a preliminary web search; trademark clearance remains unresolved.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
