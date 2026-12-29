// Guest records: who they are, what they ordered before.
import { and, desc, eq, gt, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, posGuests, posOrderItems, posOrders } from "@workspace/db";
import { Refusal } from "./auth";
import { currentStore } from "./banner";
import { storeTaxBps, totals } from "./orders";

export type Guest = typeof posGuests.$inferSelect;

/** Digits only, without the US country code, so one number is always written one way. */
export function cleanPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  if (digits.length < 7 || digits.length > 15) throw new Refusal("Enter a phone number with 7 to 15 digits.", 400);
  return digits;
}

export function cleanProfile(input: { name: string; phone: string; email: string; birthDate: string }) {
  const name = input.name.trim();
  const email = input.email.trim();
  const birthDate = input.birthDate.trim();
  if (!name) throw new Refusal("Enter a name.", 400);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Refusal("Check the email address.", 400);
  const date = new Date(`${birthDate}T00:00:00Z`);
  if (birthDate && (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== birthDate || date > new Date() || birthDate < "1900-01-01")) throw new Refusal("Check the birth date.", 400);
  return { name, phone: cleanPhone(input.phone), email, birthDate };
}

export const guestDto = ({ id, name, phone, email, birthDate }: Guest) => ({ id, name, phone, email, birthDate });

/** A guest of the store this Bell takes orders for. */
export async function storeGuest(id: string, storeId?: string): Promise<Guest> {
  const store = storeId ?? (await currentStore()).id;
  const [guest] = await db.select().from(posGuests).where(and(eq(posGuests.id, id), eq(posGuests.storeId, store)));
  if (!guest) throw new Refusal("Guest not found.", 404);
  return guest;
}

/** The orders of these guests, newest first, with what was on them. */
export async function ordersOf(guestIds: string[], options: { limit?: number; includeActiveWeb?: boolean } = {}) {
  if (!guestIds.length) return [];
  const historyQuery = db.select().from(posOrders).where(inArray(posOrders.guestId, guestIds)).orderBy(desc(posOrders.openedAt));
  const history = options.limit === undefined ? await historyQuery : await historyQuery.limit(options.limit);
  let orders = history;
  if (options.includeActiveWeb) {
    const pickupCutoff = new Date(Date.now() - 12 * 60 * 60 * 1000);
    const [activeWeb, unfinishedWebRows, recentlyPickedUpRows] = await Promise.all([
      db.select().from(posOrders).where(and(
        inArray(posOrders.guestId, guestIds),
        eq(posOrders.source, "web"),
        inArray(posOrders.status, ["open", "sent", "payment_pending"]),
      )),
      db.select({ id: posOrders.id }).from(posOrderItems)
        .innerJoin(posOrders, eq(posOrderItems.orderId, posOrders.id))
        .where(and(
          inArray(posOrders.guestId, guestIds),
          eq(posOrders.source, "web"),
          eq(posOrderItems.status, "sent"),
          isNull(posOrderItems.pickedUpAt),
        )),
      db.select({ id: posOrders.id }).from(posOrderItems)
        .innerJoin(posOrders, eq(posOrderItems.orderId, posOrders.id))
        .where(and(
          inArray(posOrders.guestId, guestIds),
          eq(posOrders.source, "web"),
          isNotNull(posOrderItems.pickedUpAt),
          gt(posOrderItems.pickedUpAt, pickupCutoff),
        )),
    ]);
    const pickupOrderIds = [...new Set([...unfinishedWebRows, ...recentlyPickedUpRows].map(({ id }) => id))];
    const pickupOrders = pickupOrderIds.length
      ? await db.select().from(posOrders).where(and(
          inArray(posOrders.guestId, guestIds),
          inArray(posOrders.id, pickupOrderIds),
        ))
      : [];
    orders = [...new Map([...history, ...activeWeb, ...pickupOrders].map((order) => [order.id, order])).values()]
      .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime());
  }
  if (!orders.length) return [];
  const [items, taxBps] = await Promise.all([
    db.select().from(posOrderItems).where(inArray(posOrderItems.orderId, orders.map((order) => order.id))),
    storeTaxBps(),
  ]);
  return orders.map((order) => {
    const lines = items.filter((item) => item.orderId === order.id && item.status !== "voided");
    return {
      order,
      lines,
      summary: lines.map((item) => `${item.quantity} × ${item.name}`).join(", "),
      totalCents: totals(order, items.filter((item) => item.orderId === order.id), [], taxBps).totalCents,
    };
  });
}

/** A visit is a finished order with something on it. */
export const isVisit = (entry: { order: { status: string }; lines: unknown[] }) => ["paid", "closed"].includes(entry.order.status) && entry.lines.length > 0;

export async function guestDetail(guest: Guest, ids = [guest.id]) {
  const visits = (await ordersOf(ids)).filter(isVisit);
  const counts = new Map<string, number>();
  for (const { lines } of visits) for (const line of lines) counts.set(line.name, (counts.get(line.name) ?? 0) + line.quantity);
  return {
    ...guestDto(guest),
    notes: guest.notes,
    online: Boolean(guest.passwordHash),
    visits: visits.slice(0, 10).map(({ order, summary, totalCents }) => ({ orderId: order.id, at: order.openedAt.toISOString(), summary, totalCents, source: order.source })),
    usual: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, quantity]) => ({ name, quantity })),
  };
}
