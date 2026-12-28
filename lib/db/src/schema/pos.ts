import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

export const posTables = pgTable("pos_tables", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  section: text("section").notNull(),
  capacity: integer("capacity").notNull().default(4),
  status: text("status").notNull().default("available"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const insertPosTableSchema = createInsertSchema(posTables).omit({
  createdAt: true,
});
export type InsertPosTable = z.infer<typeof insertPosTableSchema>;
export type PosTableRecord = typeof posTables.$inferSelect;

export const posMenuItems = pgTable("pos_menu_items", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  description: text("description").notNull().default(""),
  priceCents: integer("price_cents").notNull(),
  station: text("station").notNull().default("Kitchen"),
  available: boolean("available").notNull().default(true),
});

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
  },
  (table) => [
    index("pos_orders_table_status_idx").on(table.tableId, table.status),
    index("pos_orders_opened_at_idx").on(table.openedAt),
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
    notes: text("notes").notNull().default(""),
    status: text("status").notNull().default("new"),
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
    amountCents: integer("amount_cents").notNull(),
    tipCents: integer("tip_cents").notNull().default(0),
    message: text("message").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("pos_payments_order_id_idx").on(table.orderId),
    index("pos_payments_created_at_idx").on(table.createdAt),
  ],
);

export const insertPosPaymentSchema = createInsertSchema(posPayments).omit({
  createdAt: true,
});
export type InsertPosPayment = z.infer<typeof insertPosPaymentSchema>;
export type PosPaymentRecord = typeof posPayments.$inferSelect;
