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
- `artifacts/api-server/src/routes/` — `auth` (sign-in, shifts), `pos` (orders, payments), `guests` (guest CRM), `web` (public ordering), `manage` (kitchen, manager), `terminal` (Stripe test pad).
- `artifacts/api-server/src/lib/orders.ts` — bill totals, edit permissions, closing and print queue.
- `lib/api-spec/openapi.yaml` — source of truth for the POS API contract.
- `lib/db/src/schema/pos.ts` — PostgreSQL schema for the whole POS.

## Architecture decisions

- Totals (discount, then tax per line: the product group rate or the store rate) are computed on the server. Split payments may not exceed the balance; a part-paid bill is locked.
- Tables carry floor-plan coordinates and shape; menu items carry required/optional modifier groups with single/multiple choice rules.
- Selected modifier labels and their added prices are saved with each order line so order totals and receipts use the same choice snapshot.
- Simulated approvals are explicitly marked as simulator results and never represent real card processing.
- Staff, shifts, table ownership and table groups live in PostgreSQL. PINs and cards are stored as keyed hashes (`SESSION_SECRET`); the sign-in token and current page are kept in `sessionStorage`, so a reload stays put; lock and sign-out drop the token.
- Sample accounts are seeded only in development. A published store needs `BELL_MANAGER_PIN` (6–8 digits) to create its first manager.
- Printers and drawers are virtual: jobs are queued and shown in the manager screen, nothing physical is driven.
- Demo floor and menu rows are inserted only when absent; they are editable starting data, and manager changes persist.
- Payment provider details stay outside the POS workflow so a real provider can be added behind the same payment boundary.

## Product

The POS supports a manager-editable visual floor plan and menu, table and seat assignment, categorized menu search, free and priced modifier choices, kitchen-send workflow, a Quick orders tab (labelled "Quick Orders View", always last on the floor) listing open quick-service and takeaway orders, which are split by party number instead of table/seat, and simulated checkout/receipt preview.

## User preferences

- Brand: Bell. Slogan: “Service, answered.” Do not add ™; name clearance has not been completed.
- Use the supplied Bell mark and orange accent over charcoal, with both dark and light themes.
- Theme choices are independent for POS, guest WEB/account, KDS, and back office; changing one surface must not change another surface's saved theme.
- Use the supplied Bell wordmark in the interface and Poppins as the application sans-serif font.
- Keep table-service and quick-service POS in one product.
- Bell is designed as multi-level enterprise software: Banner (legal entity) → Cluster (a store in that banner) → Node (a physical unit: terminal, kiosk, back-of-house computer, KDS, etc.). The POS itself is still single-store; the back office records the other stores.
- Kiosk flow: Bell welcome screen → staff PIN/card sign-in → choose the role assigned for today → floor plan. Selecting a table or starting a quick order opens the dedicated full-screen order view.
- A page reload must keep the person on the same page and signed in; only typed entry starts over.
- Locking/exiting from the floor or order screen preserves the checked-in staff member and role for the browser session. Unlock requires only the PIN/card credential and returns directly to the floor; it must not repeat clock-in or role selection.
- Employees choose a role at clock-in. Role change, clock out, voids and discounts need a manager PIN/card, checked on the server. Only a manager sees "Manage store". The kitchen display is `/kitchen`, open only to Kitchen Expediter and manager accounts (checked on the server); expediters cannot use the terminal or any other action, and have no shift. Its display settings (columns, visible item rows per ticket, sort, timer colours, counters, sound) are saved per screen in the browser.
- Manage store → Roles lets managers create roles, write declarations, configure POS, checkout, KDS, manager-tools and cash-drawer permissions, and assign roles when creating or editing staff. The Manager role remains protected by the manager-account flag and cannot be granted by a custom role; manager tools remain manager-account-only. Permissions are checked by the API as well as reflected in the interface.
- A server cannot open, view, group or pay another server's table. Take-over needs the owner's or a manager's PIN/card; a manager account working in the Manager role can open any table. Each person on shift gets a pale floor color in clock-in order.
- Reports (manager): period since last end of day or one day, per salesperson, PDF with selectable sections. Money is credited to who took the payment. End of day closes all open orders (status `closed`, unpaid listed, not sales) and clocks out everyone including the manager, saving each shift statement. All `/pos` actions need an open shift. PDFs use built-in fonts (limited accented characters).
- Tip adjustment: Manage store → Tips, manager in the Manager role only, payments on checks closed since the last end of day; audited and listed in reports. User decision (Dec 2026, replaces authorize-then-capture): Stripe card payments are charged at once at checkout, tip included, so a card tip is final. No after-payment card tip changes for now. The capture code remains only for payments held before this change. The sandbox simulated reader declines some totals by their cents, so there "approve" falls back to Stripe's test Visa. Cash and simulator tips change Bell records only.
- Closed checks: Manage store → Closed checks, manager in the Manager role only. Full payment refunds update simulator records or call Stripe test mode; paid checks can reopen only after all payments are refunded. These tools do not refund live Stripe payments.
- Terminal identity: each browser stores its own generated terminal ID and manager-editable name in local storage.
- Ticket: "Table" holds items shared by everyone; the button is "Send" and sits beside Checkout.
- A menu tap adds the item at once with its default options (server-applied). Repeats stack per seat into an expandable "N × item" row; pressing a line opens its options, duplicate, remove or void. Sent lines cannot be edited. An unsent line can be held: Send skips it, Release fires it to the kitchen at once, and checkout waits until nothing is held or unsent. Tables with held items show a blinking red dot and swinging bell on the floor; quick orders with held items get a button there.
- Kitchen "Ready" marks a ticket's items as at the pass; the floor then shows a serving-dome alert (table, Quick orders tab and row, "Food ready" bar) until any server presses "Picked up", even after the bill is paid. "Done" only removes the ticket from the kitchen screen.
- The floor stage fills the whole area beside the action rail, in the POS and the designer.
- Split bill: equally by guest count, by seat (shared items divided), or by items. Check amounts come from `@workspace/db/split` and are re-verified on the server; paid parts are stored on payments, and one method is kept per bill.
- Keep the floor screen focused on the map, sections, and working service actions. Do not add dashboard panels, recent activity, or admin navigation, except the manager-only Floor design button in the quick-action rail (which scrolls). A compact top-bar tape for the signed-in employee's current shift is allowed, including date/time, terminal identity, and simulated cash/card/tip totals.
- Idle screensaver: 10s without input on the welcome, sign-in or lock screen; bouncing logo with date, time, version (from the web app's package.json) and terminal name at bottom center. Bump the version when releasing.
- Floor section buttons, the table-status legend, and floor quick-action labels should use 12px text; align the legend beside the section buttons, flush with their bottom edge.
- Floor quick actions: quick order, table view (tiles show one fact: name, amount, server or time since seated; empty tables show their name), attach, detach, gift card lookup, loyalty lookup (both placeholders until integrated), table transfer, change role, clock out, lock/exit; managers also get floor design, and manage store (table management is a Manage store tab).
- Clock out is blocked while the employee owns an open table. Lock/exit keeps the shift. Table transfer moves all open tables to another server after their PIN/card.
- Keep order entry separate from the floor plan: ticket and seat sheet on the left, menu taking roughly the right two-thirds, categories above the menu grid. Do not embed ticket entry in the floor view.
- Keep payments provider-agnostic; Stripe is the intended first processor, with NCR/Verifone as a possible later adapter.
- The virtual payment terminal is simulation-only until a real payment integration is connected.
- User decisions (Dec 2026): stay on PostgreSQL if it covers everything; use Stripe now (sandbox, emulated PIN pad via Terminal simulated reader, `STRIPE_SECRET_KEY` test key only); NCR access is under review. Devices remain in scope. Cash is still simulator-only.

## Gotchas

- Takeaway orders ask for a source: Phone (guest lookup by number, then party size), Web (jumps to Quick Orders View) or Walk-in. Caller ID is only simulated; no phone system is connected.
- Payments and Email settings (Manage store tabs for managers, and the back office): the Stripe secret key, webhook signing secret and Resend API key can be typed on screen (user's choice, Dec 2026, replacing Secrets-only). They are write-only, stored AES-encrypted with a key from `SESSION_SECRET`, and win over the Replit Secrets. Resend is wired for a test email only.
- WEB customers have `/account`: spend and order history, saved cards, details that edit the same Guest CRM record, password change, and reset by emailed link (needs Resend; link host comes from `REPLIT_DOMAINS`).
- Online ordering is the public `/order` page, off until a manager publishes it (Manage store → Online ordering tab, which also picks the menus guests see (`web.menuIds`, empty = all); opening hours follow the banner (with back-office store overrides) unless the manager writes their own). Guests make a profile and pay at pickup; orders wait unsent in Quick Orders View for staff to send.
- Guest phone numbers are not verified, so online registration always makes a new record and never exposes one staff made; staff lookup merges history by number. Guest CRM: Manage store (managers) and back office (per store).
- Banner level (back office → Banner settings / Banner menus): banner values, look and menus apply to all its stores. `pos_banners.allow` (look, menu, tax) says what a store may change; all off by default, and a lock only bites where the banner set something (menus: always). Store price/availability changes to banner items live in `pos_stores.menu_overrides`. Menus with `banner_id` are shared; product groups are global.
- Store look (Manage store → Customization, or back office → store settings): brand colour, background tone and logo, kept in `pos_stores.brand`, not inherited from the banner. Applied to the terminal and kitchen display of the current store; the back office keeps the Bell look. Empty means the standard Bell theme.
- Back office (`/office`): only for the Bell administrator (the owner, who sets up businesses as a service), signed in with the `BELL_ADMIN_PIN` secret (8–32 digits). Business managers must not see it or have links to it; their only back-office API is the floor plan. Banners → stores → nodes. This installation runs one store (`is_current`); other stores are configuration only. Effective banner service areas (with store overrides) control which Quick service and Takeaway orders the POS allows; a paired terminal's default quick-order type is used when that type remains enabled. Table selections always create Dine in orders. Admins enter node MAC addresses; Bell records the public source IP from pairing and heartbeats, not each node's local DHCP IP. Other store and node settings are saved but not applied. Banner values and locks are fixed in `lib/db/src/store-settings.ts`. Adding banners or stores is not built.
- Floor plans: Floor design button in the rail, or back office → Floor design (current store only). `pos_floors` holds floors and decorations; `pos_tables.section` is the floor name. Designer and POS share the 48×30 grid in `lib/db/src/floor.ts`. Removing a table with past checks archives it; one with an open order cannot be removed.
- Menu management (Manage store → Menu management, business managers): menus → categories → items. Categories belong directly to a menu; nested sub-categories are not used. Every item has a unique SKU (auto `SKU-0001` when blank) and a product group; a group may set its own tax rate, else the store rate. A group rate is snapshotted on the order line when added. Removed items are archived. Stock quantities are not built.
- Product photos: menu items store an optional `image_url`; generated default JPEGs are 480px, and manager uploads are resized to JPEG and stored in App Storage. Public ordering and POS menu cards show them beside the item details.
- Demo prices are illustrative; the tax rate starts at 0 until a manager sets it.
- The current workspace did not expose a Stripe integration when the initial build started. Do not imply live card processing is active.
- The Bell name has known same-category uses from a preliminary web search; trademark clearance remains unresolved.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
