import { and, asc, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { db, posDevices, posOrderItems, posOrders, posPayments, posPrintJobs, posSettings, posStaff, posTables, type PosSplit } from "@workspace/db";
import { splitCents } from "@workspace/db/split";
import { openShift, randomUUID, Refusal, type Staff } from "./auth";
import { releasePending } from "./stripe";

export const activeStatuses = ["open", "sent"];
export type Order = typeof posOrders.$inferSelect;
export type Item = typeof posOrderItems.$inferSelect;
export type Payment = typeof posPayments.$inferSelect;

export const lineTotal = (item: Item) =>
  item.status === "voided" ? 0 : item.quantity * (item.unitPriceCents + item.modifierPriceCents);

export function totals(order: Order, items: Item[], payments: Payment[], storeTaxBps: number) {
  const subtotalCents = items.reduce((sum, item) => sum + lineTotal(item), 0);
  const discountCents = Math.min(
    subtotalCents,
    order.discountKind === "percent"
      ? Math.round((subtotalCents * order.discountValue) / 100)
      : order.discountKind === "amount" ? order.discountValue : 0,
  );
  const taxRateBps = order.taxRateBps ?? storeTaxBps;
  // A discount lowers every line's taxable amount by the same share.
  const taxed = items.reduce((sum, item) => sum + lineTotal(item) * (item.taxRateBps ?? taxRateBps), 0);
  const taxCents = subtotalCents ? Math.round((taxed * (subtotalCents - discountCents)) / subtotalCents / 10_000) : 0;
  const totalCents = subtotalCents - discountCents + taxCents;
  const approved = payments.filter((payment) => payment.orderId === order.id && payment.status === "approved");
  const splits = approved.flatMap((payment) => payment.split ?? []);
  const paidCents = approved
    .reduce((sum, payment) => sum + payment.amountCents, 0);
  return {
    taxRateBps, subtotalCents, discountCents, taxCents, totalCents, paidCents, balanceCents: totalCents - paidCents,
    splitKind: splits[0]?.kind ?? null,
    equalPaid: splits.filter((split) => split.kind === "equal").length,
    paidSeats: splits.flatMap((split) => (split.kind === "seat" && split.seat ? [split.seat] : [])),
    paidItemIds: splits.flatMap((split) => split.itemIds ?? []),
  };
}

export async function storeTaxBps(): Promise<number> {
  const [settings] = await db.select().from(posSettings).where(eq(posSettings.id, "store"));
  return settings?.taxRateBps ?? 0;
}

export function orderDto(order: Order, items: Item[], payments: Payment[], taxBps: number, owners: Staff[]) {
  return {
    id: order.id,
    tableId: order.tableId,
    mode: order.mode as "table" | "quick_service" | "takeaway",
    label: order.label,
    status: order.status as "open" | "sent" | "paid" | "closed",
    guestCount: order.guestCount,
    openedAt: order.openedAt.toISOString(),
    sentAt: order.sentAt?.toISOString() ?? null,
    discountReason: order.discountReason,
    ownerName: owners.find((staff) => staff.id === order.ownerStaffId)?.name ?? null,
    heldCount: items.reduce((sum, item) => sum + (item.status === "new" && item.held ? item.quantity : 0), 0),
    itemCount: items.reduce((sum, item) => sum + (item.status === "voided" ? 0 : item.quantity), 0),
    source: order.source,
    guestName: order.guestName,
    ...totals(order, items, payments, taxBps),
  };
}

export async function loadOrder(orderId: string) {
  const [order] = await db.select().from(posOrders).where(eq(posOrders.id, orderId));
  if (!order) throw new Refusal("Order not found.", 404);
  const [items, payments, taxBps, owners] = await Promise.all([
    db.select().from(posOrderItems).where(eq(posOrderItems.orderId, orderId)).orderBy(posOrderItems.createdAt),
    db.select().from(posPayments).where(eq(posPayments.orderId, orderId)),
    storeTaxBps(),
    db.select().from(posStaff),
  ]);
  return { order, items, payments, taxBps, dto: orderDto(order, items, payments, taxBps, owners) };
}

export async function activeTableOrder(tableId: string) {
  const [order] = await db
    .select()
    .from(posOrders)
    .where(and(eq(posOrders.tableId, tableId), inArray(posOrders.status, activeStatuses)))
    .orderBy(desc(posOrders.openedAt))
    .limit(1);
  return order ?? null;
}

/** Only the owner may see or change an order, except a manager working in the Manager role. */
export async function canAccess(order: Order, staff: Staff): Promise<boolean> {
  if (!order.ownerStaffId || order.ownerStaffId === staff.id) return true;
  return staff.isManager && (await openShift(staff.id))?.role === "Manager";
}

export async function requireAccess(order: Order, staff: Staff): Promise<void> {
  if (await canAccess(order, staff)) return;
  const [owner] = await db.select().from(posStaff).where(eq(posStaff.id, order.ownerStaffId!));
  throw new Refusal(`${order.label} belongs to ${owner?.name ?? "another server"}. Take it over first.`, 403);
}

/**
 * Loads an order the signed-in person may change. A bill that is already
 * part-paid is locked.
 */
export async function editableOrder(orderId: string, staff: Staff, { allowPartPaid = false, allowPaidWebOrder = false } = {}) {
  const snapshot = await loadOrder(orderId);
  const { order, dto } = snapshot;
  if (!activeStatuses.includes(order.status)) throw new Refusal("This order is already closed.");
  await requireAccess(order, staff);
  const fullyPaidWebCardOrder = allowPaidWebOrder &&
    order.source === "web" &&
    Boolean(order.webCheckoutId) &&
    dto.balanceCents === 0 &&
    snapshot.payments.some((payment) => payment.status === "approved" && payment.provider === "stripe" && payment.tenderType === "card");
  if (!allowPartPaid && dto.paidCents > 0 && !fullyPaidWebCardOrder) throw new Refusal("This bill is part-paid and can no longer be changed.");
  if (order.pendingIntentId) {
    await releasePending(order);
    return editableOrder(orderId, staff, { allowPartPaid });
  }
  return snapshot;
}

/** Rejects a split check that does not match what the server works out. */
export function checkSplit(order: Order, items: Item[], bill: ReturnType<typeof totals>, split: PosSplit | undefined, amountCents: number): void {
  if (!split) return;
  if (bill.splitKind && bill.splitKind !== split.kind) throw new Refusal("This bill is already being split another way. Use that, or pay the full balance.");
  if (amountCents !== splitCents({ ...bill, guestCount: order.guestCount }, items, split)) throw new Refusal("The bill changed. Open checkout again.");
}

/** Queues a ticket for the first matching device. No physical printer is driven yet. */
export async function queuePrint(kind: string, station: string, title: string, body: string): Promise<void> {
  const devices = await db.select().from(posDevices).where(and(eq(posDevices.kind, kind), eq(posDevices.active, true)));
  const device = devices.find((entry) => entry.station === station) ?? devices.find((entry) => entry.station === "All");
  await db.insert(posPrintJobs).values({
    id: `job-${randomUUID()}`,
    deviceId: device?.id ?? null,
    title: `${title} → ${device?.name ?? "no device assigned"}`,
    body,
    status: device ? "virtual" : "no_device",
  });
}

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** Closes the order once nothing is left to pay, freeing its table. */
export async function settle(orderId: string): Promise<void> {
  const { order, items, dto } = await loadOrder(orderId);
  if (!activeStatuses.includes(order.status) || dto.balanceCents > 0) return;
  const [closed] = await db
    .update(posOrders)
    .set({ status: "paid", closedAt: new Date(), pendingIntentId: null })
    .where(and(eq(posOrders.id, orderId), inArray(posOrders.status, activeStatuses)))
    .returning();
  if (!closed) return;
  if (closed.tableId) await db.update(posTables).set({ status: "available", groupId: null }).where(eq(posTables.id, closed.tableId));
  if (dto.totalCents > 0) {
    const lines = items.filter((item) => item.status !== "voided").map((item) => `${item.quantity} x ${item.name}  ${money(lineTotal(item))}`);
    await queuePrint("receipt_printer", "All", `Receipt ${order.label}`,
      [...lines, `Subtotal ${money(dto.subtotalCents)}`, `Discount -${money(dto.discountCents)}`, `Tax ${money(dto.taxCents)}`, `Total ${money(dto.totalCents)}`].join("\n"));
  }
}

/** Online orders are paid before pickup, so collecting the food is what finishes them. Unpaid ones stay open. */
export async function closeCollectedWebOrders(orderId?: string): Promise<void> {
  const orders = await db.select({ id: posOrders.id }).from(posOrders)
    .where(and(eq(posOrders.source, "web"), inArray(posOrders.status, activeStatuses), orderId ? eq(posOrders.id, orderId) : undefined));
  for (const { id } of orders) {
    const { items } = await loadOrder(id);
    const food = items.filter((item) => item.status !== "voided");
    if (food.length > 0 && food.every((item) => item.pickedUpAt)) await settle(id);
  }
}

/** Orders with food at the pass. Paid orders stay listed until it is picked up. */
export async function readyOrders() {
  const rows = await db
    .select({ orderId: posOrders.id, tableId: posOrders.tableId, label: posOrders.label, quantity: posOrderItems.quantity })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(and(
      eq(posOrderItems.status, "sent"),
      isNull(posOrderItems.pickedUpAt),
      // Also drops alerts nobody cleared on an earlier day.
      gt(posOrderItems.readyAt, new Date(Date.now() - 12 * 60 * 60 * 1000)),
      ne(posOrders.status, "closed"),
    ))
    .orderBy(asc(posOrderItems.readyAt));
  const ready = new Map<string, { orderId: string; tableId: string | null; label: string; count: number }>();
  for (const { quantity, ...order } of rows) {
    const entry = ready.get(order.orderId) ?? { ...order, count: 0 };
    entry.count += quantity;
    ready.set(order.orderId, entry);
  }
  return [...ready.values()];
}
