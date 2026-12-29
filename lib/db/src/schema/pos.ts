import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { z } from "zod/v4";
import type { ReportData } from "../report";

export type PosMenuModifierOption = {
  id: string;
  name: string;
  priceCents: number;
};

export type PosMenuModifierGroup = {
  id: string;
  name: string;
  required: boolean;
  selectionMode: "single" | "multiple";
  /** Applied to a required group when an item is added with one tap. */
  defaultOptionId?: string;
  options: PosMenuModifierOption[];
};

export type PosModifierSelection = {
  groupId: string;
  groupName: string;
  optionId: string;
  optionName: string;
  priceCents: number;
};

export type PosSplit = { kind: "equal" | "seat" | "items"; seat?: number; itemIds?: string[] };

export type ShiftWindow = { from: string; to: string };
export type ShiftDefaults = { first: ShiftWindow; second: ShiftWindow; third: ShiftWindow };
export type ShiftWeekdayOverride = { weekday: number; shifts: ShiftDefaults };
export type ShiftDateOverride = { date: string; shifts: ShiftDefaults };
export type StaffDayShift = "unassigned" | "day_off" | "first" | "second" | "third";
export type StaffWeeklyAssignment = { staffId: string; days: StaffDayShift[] };
export type EmployeeWeeklySchedule = { weekOf: string; repeatWeekly: boolean; assignments: StaffWeeklyAssignment[] };
export type ScheduleEmployee = { id: string; name: string };
export type RoleBreakRule = { roleId: string; durationMinutes: number; afterHours: number };
export type StoreSchedule = {
  weeklyOverrides: ShiftWeekdayOverride[];
  dateOverrides: ShiftDateOverride[];
  employeeWeeklySchedule: EmployeeWeeklySchedule | null;
  breakRules: RoleBreakRule[];
};

export const DEFAULT_SHIFT_DEFAULTS: ShiftDefaults = {
  first: { from: "08:00", to: "16:00" },
  second: { from: "16:00", to: "00:00" },
  third: { from: "00:00", to: "08:00" },
};
export const EMPTY_STORE_SCHEDULE: StoreSchedule = {
  weeklyOverrides: [],
  dateOverrides: [],
  employeeWeeklySchedule: null,
  breakRules: [],
};

export const posTables = pgTable("pos_tables", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  section: text("section").notNull(),
  capacity: integer("capacity").notNull().default(4),
  mapX: integer("map_x").notNull().default(50),
  mapY: integer("map_y").notNull().default(50),
  shape: text("shape").notNull().default("round"),
  rotation: integer("rotation").notNull().default(0),
  // Removed from the floor but kept because past checks refer to it.
  archived: boolean("archived").notNull().default(false),
  status: text("status").notNull().default("available"),
  groupId: text("group_id"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertPosTableSchema = createInsertSchema(posTables).omit({
  createdAt: true,
});
export type InsertPosTable = z.infer<typeof insertPosTableSchema>;
export type PosTableRecord = typeof posTables.$inferSelect;

export const posMenus = pgTable("pos_menus", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  active: boolean("active").notNull().default(true),
  // Set for a menu the banner shares with all its stores; null is a store's own menu.
  bannerId: text("banner_id"),
  sortOrder: integer("sort_order").notNull().default(0),
});

// A category belongs to a menu; with a parent it is a sub-category (one level).
export const posCategories = pgTable("pos_categories", {
  id: text("id").primaryKey(),
  menuId: text("menu_id").notNull(),
  parentId: text("parent_id"),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
});

// What kind of product it is (food, drink...). A null rate means the store's tax rate.
export const posProductGroups = pgTable("pos_product_groups", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  taxRateBps: integer("tax_rate_bps"),
});

export const posMenuItems = pgTable("pos_menu_items", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  description: text("description").notNull().default(""),
  priceCents: integer("price_cents").notNull(),
  station: text("station").notNull().default("Kitchen"),
  available: boolean("available").notNull().default(true),
  modifierGroups: jsonb("modifier_groups")
    .$type<PosMenuModifierGroup[]>()
    .notNull()
    .default([]),
  sku: text("sku"),
  categoryId: text("category_id"),
  groupId: text("group_id"),
  imageUrl: text("image_url"),
  // Removed from the menu but kept for past orders.
  archived: boolean("archived").notNull().default(false),
}, (table) => [uniqueIndex("pos_menu_items_sku_idx").on(table.sku)]);

export const insertPosMenuItemSchema = createInsertSchema(posMenuItems);
export type InsertPosMenuItem = z.infer<typeof insertPosMenuItemSchema>;
export type PosMenuItemRecord = typeof posMenuItems.$inferSelect;

export const posOrders = pgTable(
  "pos_orders",
  {
    id: text("id").primaryKey(),
    tableId: text("table_id").references(() => posTables.id, {
      onDelete: "restrict",
    }),
    mode: text("mode").notNull(),
    label: text("label").notNull(),
    status: text("status").notNull().default("open"),
    guestCount: integer("guest_count").notNull().default(1),
    openedAt: timestamp("opened_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    ownerStaffId: text("owner_staff_id"),
    discountKind: text("discount_kind"),
    discountValue: integer("discount_value").notNull().default(0),
    discountReason: text("discount_reason").notNull().default(""),
    // Copied from store settings at the first payment so a later change cannot alter a part-paid bill.
    taxRateBps: integer("tax_rate_bps"),
    pendingIntentId: text("pending_intent_id"),
    pendingSplit: jsonb("pending_split").$type<PosSplit>(),
    // Takeaway orders: where the order came from and who it is for.
    source: text("source"),
    guestId: text("guest_id"),
    guestName: text("guest_name"),
    // Client-generated idempotency key for a single online card checkout.
    webCheckoutId: text("web_checkout_id"),
  },
  (table) => [
    index("pos_orders_table_status_idx").on(table.tableId, table.status),
    index("pos_orders_opened_at_idx").on(table.openedAt),
    uniqueIndex("pos_orders_guest_web_checkout_idx").on(table.guestId, table.webCheckoutId),
  ],
);

export const insertPosOrderSchema = createInsertSchema(posOrders).omit({
  openedAt: true,
  sentAt: true,
  closedAt: true,
});
export type InsertPosOrder = z.infer<typeof insertPosOrderSchema>;
export type PosOrderRecord = typeof posOrders.$inferSelect;

export const posOrderItems = pgTable(
  "pos_order_items",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => posOrders.id, { onDelete: "cascade" }),
    menuItemId: text("menu_item_id")
      .notNull()
      .references(() => posMenuItems.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    seatNumber: integer("seat_number").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitPriceCents: integer("unit_price_cents").notNull(),
    modifierPriceCents: integer("modifier_price_cents").notNull().default(0),
    // The product group's own rate when added; null follows the store rate.
    taxRateBps: integer("tax_rate_bps"),
    modifierSelections: jsonb("modifier_selections")
      .$type<PosModifierSelection[]>()
      .notNull()
      .default([]),
    notes: text("notes").notNull().default(""),
    status: text("status").notNull().default("new"),
    /** An unsent item kept back: Send skips it until it is released. */
    held: boolean("held").notNull().default(false),
    station: text("station").notNull().default("Kitchen"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    bumpedAt: timestamp("bumped_at", { withTimezone: true }),
    // The kitchen says the food is at the pass; a server says it was taken.
    readyAt: timestamp("ready_at", { withTimezone: true }),
    pickedUpAt: timestamp("picked_up_at", { withTimezone: true }),
    voidReason: text("void_reason").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("pos_order_items_order_id_idx").on(table.orderId),
    index("pos_order_items_status_idx").on(table.status),
  ],
);

export const insertPosOrderItemSchema = createInsertSchema(posOrderItems).omit({
  createdAt: true,
});
export type InsertPosOrderItem = z.infer<typeof insertPosOrderItemSchema>;
export type PosOrderItemRecord = typeof posOrderItems.$inferSelect;

export const posPayments = pgTable(
  "pos_payments",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => posOrders.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    status: text("status").notNull(),
    tenderType: text("tender_type"),
    amountCents: integer("amount_cents").notNull(),
    tipCents: integer("tip_cents").notNull().default(0),
    shiftId: text("shift_id"),
    staffId: text("staff_id"),
    message: text("message").notNull(),
    // A card amount that is authorized but not yet charged, so a tip can still be added.
    held: boolean("held").notNull().default(false),
    // Sandbox practice: the part of the tip that Stripe would not let us charge.
    unchargedCents: integer("uncharged_cents").notNull().default(0),
    // Which part of a split bill this payment covered.
    split: jsonb("split").$type<PosSplit>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("pos_payments_order_id_idx").on(table.orderId),
    index("pos_payments_created_at_idx").on(table.createdAt),
    index("pos_payments_shift_staff_idx").on(table.shiftId, table.staffId, table.status),
  ],
);

export const insertPosPaymentSchema = createInsertSchema(posPayments).omit({
  createdAt: true,
});
export type InsertPosPayment = z.infer<typeof insertPosPaymentSchema>;
export type PosPaymentRecord = typeof posPayments.$inferSelect;

export const posStaff = pgTable("pos_staff", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  // Keyed hashes of the PIN and card token; the raw values are never stored.
  pinHash: text("pin_hash").notNull().unique(),
  cardHash: text("card_hash").unique(),
  isManager: boolean("is_manager").notNull().default(false),
  // Kitchen Expediter: may use the kitchen display and nothing else.
  isKitchen: boolean("is_kitchen").notNull().default(false),
  roleNames: text("role_names").array().notNull().default(sql`ARRAY['Server', 'Bartender', 'Cashier']::text[]`),
  active: boolean("active").notNull().default(true),
});

export const posRoles = pgTable("pos_roles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  declaration: text("declaration").notNull().default(""),
  permissions: text("permissions").array().notNull().default(sql`ARRAY['pos', 'checkout', 'cash_drawer']::text[]`),
  builtIn: boolean("built_in").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  uniqueIndex("pos_roles_name_lower_idx").on(sql`lower(${table.name})`),
]);
export const insertPosRoleSchema = createInsertSchema(posRoles).omit({ createdAt: true });
export type InsertPosRole = z.infer<typeof insertPosRoleSchema>;
export type PosRoleRecord = typeof posRoles.$inferSelect;

export const posShifts = pgTable("pos_shifts", {
  id: text("id").primaryKey(),
  staffId: text("staff_id").notNull(),
  role: text("role").notNull(),
  // Floor color, given out first come, first served among people on shift.
  color: integer("color").notNull().default(0),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export const posSettings = pgTable("pos_settings", {
  id: text("id").primaryKey(),
  taxRateBps: integer("tax_rate_bps").notNull().default(0),
});

// Stripe and Resend settings. Secret values are stored encrypted (see the API's lib/providers.ts).
export const posProviderSettings = pgTable("pos_provider_settings", {
  id: text("id").primaryKey(),
  stripePublishableKey: text("stripe_publishable_key").notNull().default(""),
  resendFromEmail: text("resend_from_email").notNull().default(""),
  resendFromName: text("resend_from_name").notNull().default(""),
  stripeSecretKeyEnc: text("stripe_secret_key_enc").notNull().default(""),
  stripeWebhookSecretEnc: text("stripe_webhook_secret_enc").notNull().default(""),
  resendApiKeyEnc: text("resend_api_key_enc").notNull().default(""),
});

export const posDevices = pgTable("pos_devices", {
  id: text("id").primaryKey(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  station: text("station").notNull().default("All"),
  address: text("address").notNull().default(""),
  active: boolean("active").notNull().default(true),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestResult: text("last_test_result").notNull().default(""),
});

export const posPrintJobs = pgTable("pos_print_jobs", {
  id: text("id").primaryKey(),
  deviceId: text("device_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Saved end-of-day settlements and shift statements, frozen as they were.
export const posReports = pgTable("pos_reports", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  data: jsonb("data").$type<ReportData>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const posAudit = pgTable("pos_audit", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").notNull(),
  action: text("action").notNull(),
  objectId: text("object_id").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

// Back office: a banner (legal entity) has stores, and a store has nodes (physical units).
export const posBanners = pgTable("pos_banners", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  legal: text("legal").notNull().default(""),
  // Values, look and permissions every store in the banner starts from.
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  shiftDefaults: jsonb("shift_defaults").$type<ShiftDefaults>().notNull().default(DEFAULT_SHIFT_DEFAULTS),
  brand: jsonb("brand").$type<{ primary?: string | null; base?: string | null; logo?: string | null }>().notNull().default({}),
  allow: jsonb("allow").$type<{ look?: boolean; menu?: boolean; tax?: boolean }>().notNull().default({}),
});

export const posStores = pgTable("pos_stores", {
  id: text("id").primaryKey(),
  bannerId: text("banner_id").notNull().references(() => posBanners.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  phone: text("phone").notNull().default(""),
  // Only what this store overrides; everything else is inherited from the banner.
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  schedule: jsonb("schedule").$type<StoreSchedule>().notNull().default(EMPTY_STORE_SCHEDULE),
  // null means this store has not restricted the POS menu list.
  posMenuIds: text("pos_menu_ids").array(),
  // Store look: colours and logo. Empty means the standard Bell look.
  brand: jsonb("brand").$type<{ primary?: string | null; base?: string | null; logo?: string | null }>().notNull().default({}),
  // This store's permitted changes to banner menu items.
  menuOverrides: jsonb("menu_overrides").$type<Record<string, { priceCents: number; available: boolean }>>().notNull().default({}),
  // The online ordering page.
  web: jsonb("web").$type<{ published?: boolean; headline?: string; about?: string; hours?: string; pickupMinutes?: number; menuIds?: string[] }>().notNull().default({}),
  // The one store this Bell installation takes orders for.
  isCurrent: boolean("is_current").notNull().default(false),
});
export type PosStoreRecord = typeof posStores.$inferSelect;

export type AnnouncementPlacement = "left" | "right";
export const posAnnouncements = pgTable("pos_announcements", {
  id: text("id").primaryKey(),
  storeId: text("store_id").notNull().references(() => posStores.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  message: text("message").notNull(),
  placement: text("placement").$type<AnnouncementPlacement>().notNull().default("left"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
}, (table) => [index("pos_announcements_store_active_order_idx").on(table.storeId, table.active, table.sortOrder)]);
export const insertPosAnnouncementSchema = createInsertSchema(posAnnouncements).omit({ createdAt: true, updatedAt: true });
export type PosAnnouncementRecord = typeof posAnnouncements.$inferSelect;

export const posNodes = pgTable("pos_nodes", {
  id: text("id").primaryKey(),
  storeId: text("store_id").notNull().references(() => posStores.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  name: text("name").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull().default({}),
  macAddress: text("mac_address"),
  ipAddress: text("ip_address"),
  // Keyed hashes; the pairing code and the unit's token are never stored.
  pairCodeHash: text("pair_code_hash"),
  pairExpiresAt: timestamp("pair_expires_at", { withTimezone: true }),
  tokenHash: text("token_hash"),
  pairedAt: timestamp("paired_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("pos_nodes_store_id_idx").on(table.storeId)]);

// A floor groups tables (by name, in pos_tables.section) and holds its decorations.
export const posFloors = pgTable("pos_floors", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  elements: jsonb("elements").$type<PosFloorElement[]>().notNull().default([]),
});

export type PosFloorElement = {
  id: string;
  kind: "wall" | "plant" | "torus" | "circle" | "rectangle" | "text";
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  color: string;
  label: string;
  thickness: number;
};

// A store's guest records. Phone numbers are not verified, so two records may share one:
// a record staff made is never handed to whoever registers online with the same number.
export const posGuests = pgTable("pos_guests", {
  id: text("id").primaryKey(),
  storeId: text("store_id").notNull().references(() => posStores.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  phone: text("phone").notNull(),
  email: text("email").notNull().default(""),
  birthDate: text("birth_date").notNull().default(""),
  notes: text("notes").notNull().default(""),
  // Set only for a guest with an online profile.
  passwordHash: text("password_hash"),
  // Incremented on password reset to revoke every previously issued WEB session.
  webSessionVersion: integer("web_session_version").notNull().default(0),
  // Stripe owns the actual card data; Bell stores only the Stripe customer reference.
  stripeCustomerId: text("stripe_customer_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (table) => [
  index("pos_guests_phone_idx").on(table.storeId, table.phone),
  uniqueIndex("pos_guests_web_phone_idx").on(table.storeId, table.phone).where(sql`password_hash is not null`),
  uniqueIndex("pos_guests_stripe_customer_idx").on(table.stripeCustomerId),
]);
