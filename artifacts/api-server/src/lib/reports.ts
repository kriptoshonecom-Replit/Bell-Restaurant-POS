import { and, desc, eq, gte, inArray, isNull, like, lte } from "drizzle-orm";
import { db, posAudit, posOrderItems, posOrders, posPayments, posReports, posShifts, posStaff } from "@workspace/db";
import type { Money, ReportData } from "@workspace/db/report";
import { activeStatuses, lineTotal, orderDto, storeTaxBps } from "./orders";

/** A business day runs from the last end-of-day settlement. */
export async function lastSettlement(): Promise<Date> {
  const [last] = await db.select().from(posReports).where(like(posReports.name, "EOD %")).orderBy(desc(posReports.createdAt)).limit(1);
  return last?.createdAt ?? new Date(0);
}

type Options = { from: Date; to: Date; generatedBy: string; staffId?: string; shiftId?: string };

/** Money is credited to whoever took the payment; items to the table's server. */
export async function buildReport({ from, to, generatedBy, staffId, shiftId }: Options): Promise<ReportData> {
  const [people, payments, closed, open, events, taxBps] = await Promise.all([
    db.select().from(posStaff),
    db.select().from(posPayments).where(and(eq(posPayments.status, "approved"), gte(posPayments.createdAt, from), lte(posPayments.createdAt, to))).orderBy(posPayments.createdAt),
    db.select().from(posOrders).where(and(eq(posOrders.status, "paid"), gte(posOrders.closedAt, from), lte(posOrders.closedAt, to))),
    db.select().from(posOrders).where(inArray(posOrders.status, activeStatuses)),
    db.select().from(posAudit).where(and(inArray(posAudit.action, ["void", "discount", "tip"]), gte(posAudit.createdAt, from), lte(posAudit.createdAt, to))).orderBy(posAudit.createdAt),
    storeTaxBps(),
  ]);
  const nameOf = (id: string | null) => people.find((person) => person.id === id)?.name ?? "Unassigned";
  const mine = payments.filter((payment) => (!staffId || payment.staffId === staffId) && (!shiftId || payment.shiftId === shiftId));
  const myClosed = closed.filter((order) => !staffId || order.ownerStaffId === staffId);

  const orderIds = [...new Set([...closed, ...open, ...payments.map((payment) => ({ id: payment.orderId }))].map((order) => order.id))];
  const [items, allOrders, allPayments] = orderIds.length
    ? await Promise.all([
        db.select().from(posOrderItems).where(inArray(posOrderItems.orderId, orderIds)),
        db.select().from(posOrders).where(inArray(posOrders.id, orderIds)),
        db.select().from(posPayments).where(inArray(posPayments.orderId, orderIds)),
      ])
    : [[], [], []];
  const dto = (order: (typeof allOrders)[number]) => orderDto(order, items.filter((item) => item.orderId === order.id), allPayments, taxBps, people);

  const money = (rows: typeof mine): Money => {
    const sum = (tender: string) => rows.filter((row) => row.tenderType === tender).reduce((total, row) => total + row.amountCents, 0);
    return { cashCents: sum("cash"), cardCents: sum("card"), tipCents: rows.reduce((total, row) => total + row.tipCents, 0), salesCents: rows.reduce((total, row) => total + row.amountCents, 0), payments: rows.length };
  };

  const sold = new Map<string, { name: string; quantity: number; cents: number }>();
  for (const item of items) {
    if (item.status === "voided" || !myClosed.some((order) => order.id === item.orderId)) continue;
    const row = sold.get(item.name) ?? { name: item.name, quantity: 0, cents: 0 };
    row.quantity += item.quantity;
    row.cents += lineTotal(item);
    sold.set(item.name, row);
  }
  const checks = myClosed.map(dto);
  const total = (key: "subtotalCents" | "discountCents" | "taxCents") => checks.reduce((sum, check) => sum + check[key], 0);

  // Voids are filed under the line, discounts under the order.
  const audited = events.length ? await db.select().from(posOrderItems).where(inArray(posOrderItems.id, events.map((event) => event.objectId))) : [];
  const eventOrders = events.length ? await db.select().from(posOrders).where(inArray(posOrders.id, [...events.map((event) => event.objectId), ...audited.map((item) => item.orderId)])) : [];
  const ownerOfEvent = (objectId: string) => eventOrders.find((order) => order.id === (audited.find((item) => item.id === objectId)?.orderId ?? objectId))?.ownerStaffId;

  return {
    from: from.toISOString(),
    to: to.toISOString(),
    staffName: staffId ? nameOf(staffId) : null,
    generatedBy,
    totals: {
      ...money(mine),
      checksClosed: checks.length,
      grossCents: total("subtotalCents"),
      discountCents: total("discountCents"),
      taxCents: total("taxCents"),
      itemsSold: [...sold.values()].reduce((sum, row) => sum + row.quantity, 0),
    },
    staff: [...new Set(mine.map((payment) => payment.staffId))].map((id) => ({ name: nameOf(id), ...money(mine.filter((payment) => payment.staffId === id)) })),
    items: [...sold.values()].sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)),
    payments: mine.map((payment) => ({
      at: payment.createdAt.toISOString(),
      label: allOrders.find((order) => order.id === payment.orderId)?.label ?? "Order",
      staff: nameOf(payment.staffId),
      tender: payment.tenderType ?? "",
      provider: payment.provider !== "stripe" ? "Simulator" : payment.unchargedCents ? "Stripe test, tip not charged" : "Stripe test",
      cents: payment.amountCents,
      tipCents: payment.tipCents,
    })),
    adjustments: events
      .filter((event) => !staffId || ownerOfEvent(event.objectId) === staffId)
      .map((event) => ({ at: event.createdAt.toISOString(), kind: event.action === "void" ? "Void" : event.action === "tip" ? "Tip change" : "Discount", detail: event.detail, approvedBy: nameOf(event.actorId) })),
    unpaid: open
      .filter((order) => !staffId || order.ownerStaffId === staffId)
      .map((order) => ({ order, check: dto(order) }))
      .filter(({ check }) => check.balanceCents > 0)
      .map(({ order, check }) => ({ label: order.label, staff: nameOf(order.ownerStaffId), cents: check.balanceCents })),
    notes: [
      "Test data: card payments are Stripe sandbox or simulated, cash is simulated. No real money moved.",
      ...(mine.some((payment) => payment.unchargedCents) ? [`Card tips include ${(mine.reduce((sum, payment) => sum + payment.unchargedCents, 0) / 100).toFixed(2)} of practice tips that were not charged.`] : []),
    ],
  };
}

export async function saveReport(id: string, name: string, data: ReportData) {
  await db.insert(posReports).values({ id, name, data });
  return { name, data };
}

/** Freezes a person's shift statement, then clocks them out. */
export async function closeShift(shift: typeof posShifts.$inferSelect, approvedBy: string) {
  const to = new Date();
  const data = await buildReport({ from: shift.openedAt, to, staffId: shift.staffId, shiftId: shift.id, generatedBy: approvedBy });
  data.notes.unshift(`Shift as ${shift.role}: ${Math.floor((to.getTime() - shift.openedAt.getTime()) / 60_000)} minutes.`);
  await db.update(posShifts).set({ closedAt: to }).where(and(eq(posShifts.id, shift.id), isNull(posShifts.closedAt)));
  return saveReport(`report-${shift.id}`, `Shift ${data.staffName} ${to.toISOString().slice(0, 10)}`, data);
}
