// Kitchen display and manager screens.
import { asc, desc, eq, gt, inArray, isNull, and, isNotNull } from "drizzle-orm";
import { Router, type IRouter, type RequestHandler } from "express";
import {
  AdjustTipBody,
  BumpKitchenItemsBody,
  CreateMenuItemBody,
  CreatePosTableBody,
  CreateDeviceBody,
  CreateStaffBody,
  PreviewReportBody,
  RunEndOfDayBody,
  SetDeviceActiveBody,
  SetMenuItemActiveBody,
  SetStaffActiveBody,
  UpdateMenuItemBody,
  UpdatePosTableBody,
  UpdateSettingsBody,
} from "@workspace/api-zod";
import { db, posDevices, posMenuItems, posPayments, posOrderItems, posOrders, posPrintJobs, posReports, posSettings, posShifts, posStaff, posTables, type PosMenuModifierGroup } from "@workspace/db";
import { audit, credentialHash, openShift, randomUUID, Refusal, requireManagerCode, requireStaff, staffOf } from "../lib/auth";
import { buildReport, closeShift, lastSettlement, saveReport } from "../lib/reports";
import { releasePending } from "../lib/stripe";
import { activeStatuses, loadOrder, settle, storeTaxBps } from "../lib/orders";
import { failure, testStripe } from "../lib/stripe";

const router: IRouter = Router();
const requireManager: RequestHandler = (_req, res, next) => {
  if (!staffOf(res).isManager) {
    res.status(403).json({ error: "Manager account required." });
    return;
  }
  next();
};
const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};
const checkedModifierGroups = (groups: PosMenuModifierGroup[]) => {
  const groupIds = new Set<string>();
  const optionIds = new Set<string>();
  for (const group of groups) {
    if (!group.id.trim() || groupIds.has(group.id)) throw new Refusal("Modifier group IDs must be present and unique.", 400);
    groupIds.add(group.id);
    if (!group.options.length) throw new Refusal(`Add at least one option to ${group.name || "each modifier group"}.`, 400);
    for (const option of group.options) {
      if (!option.id.trim() || optionIds.has(option.id)) throw new Refusal("Modifier option IDs must be present and unique.", 400);
      optionIds.add(option.id);
    }
    if (group.defaultOptionId && !group.options.some((option) => option.id === group.defaultOptionId)) {
      throw new Refusal(`Choose a default option from the ${group.name} group.`, 400);
    }
  }
  return groups;
};

router.get("/pos/kitchen", requireStaff, async (_req, res): Promise<void> => {
  const rows = await db
    .select({ item: posOrderItems, label: posOrders.label, mode: posOrders.mode })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(and(inArray(posOrderItems.status, ["sent", "voided"]), isNull(posOrderItems.bumpedAt), isNotNull(posOrderItems.sentAt)))
    .orderBy(asc(posOrderItems.sentAt));
  const tickets = new Map<string, { id: string; label: string; quick: boolean; sentAt: string; items: object[] }>();
  for (const { item, label, mode } of rows) {
    const sentAt = item.sentAt!.toISOString();
    const id = `${item.orderId}@${sentAt}`;
    const ticket = tickets.get(id) ?? { id, label, quick: mode !== "table", sentAt, items: [] };
    ticket.items.push({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      seatNumber: item.seatNumber,
      details: [...item.modifierSelections.map((modifier) => modifier.optionName), item.notes].filter(Boolean).join(" · "),
      station: item.station,
      voided: item.status === "voided",
    });
    tickets.set(id, ticket);
  }
  res.json([...tickets.values()]);
});

router.post("/pos/kitchen/bump", requireStaff, async (req, res): Promise<void> => {
  const body = valid(BumpKitchenItemsBody.safeParse(req.body));
  await db.update(posOrderItems).set({ bumpedAt: new Date() }).where(inArray(posOrderItems.id, body.itemIds));
  res.json({ message: "Done." });
});

router.use("/admin", requireStaff, requireManager);

// Changing money after a check is closed needs a manager working in the Manager role.
async function requireManagerRole(staffId: string): Promise<void> {
  if ((await openShift(staffId))?.role !== "Manager") throw new Refusal("Switch to the Manager role to adjust tips.", 403);
}

/** Approved payments on closed checks in the current business day. A settled day stays as reported. */
async function closedPayments() {
  return db
    .select({ payment: posPayments, label: posOrders.label, staffName: posStaff.name, orderId: posOrders.id })
    .from(posPayments)
    .innerJoin(posOrders, eq(posOrders.id, posPayments.orderId))
    .leftJoin(posStaff, eq(posStaff.id, posPayments.staffId))
    .where(and(eq(posPayments.status, "approved"), eq(posOrders.status, "paid"), gt(posPayments.createdAt, await lastSettlement())))
    .orderBy(desc(posPayments.createdAt));
}

router.get("/admin/closed-checks", async (_req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  res.json((await closedPayments()).map(({ payment, label, staffName }) => ({
    id: payment.id,
    label,
    staffName: staffName ?? "Unassigned",
    provider: payment.provider,
    tenderType: payment.tenderType ?? "",
    amountCents: payment.amountCents,
    tipCents: payment.tipCents,
    paidAt: payment.createdAt.toISOString(),
  })));
});

router.post("/admin/payments/:paymentId/tip", async (req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  const { tipCents } = valid(AdjustTipBody.safeParse(req.body));
  const row = (await closedPayments()).find((entry) => entry.payment.id === String(req.params.paymentId));
  if (!row) throw new Refusal("Only a check closed since the last end of day can be adjusted.");
  await db.update(posPayments).set({ tipCents }).where(eq(posPayments.id, row.payment.id));
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  await audit(staffOf(res).id, "tip", row.orderId, `${row.label}: tip ${money(row.payment.tipCents)} to ${money(tipCents)}`);
  const card = row.payment.provider === "stripe" ? " The card charge itself was not changed." : "";
  res.json({ message: `${row.label} tip is now ${money(tipCents)}.${card}` });
});

router.post("/admin/reports/preview", async (req, res): Promise<void> => {
  const body = valid(PreviewReportBody.safeParse(req.body));
  const from = body.from ? new Date(body.from) : await lastSettlement();
  const to = body.to ? new Date(body.to) : new Date();
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) throw new Refusal("Choose a valid date.", 400);
  const data = await buildReport({ from, to, staffId: body.staffId || undefined, generatedBy: staffOf(res).name });
  const onShift = await db.select({ name: posStaff.name }).from(posShifts).innerJoin(posStaff, eq(posStaff.id, posShifts.staffId)).where(isNull(posShifts.closedAt));
  res.json({ name: "Sales report", data: { ...data, onShift: onShift.map((row) => row.name) } });
});

router.get("/admin/reports", async (_req, res): Promise<void> => {
  const rows = await db.select({ id: posReports.id, name: posReports.name, createdAt: posReports.createdAt }).from(posReports).orderBy(desc(posReports.createdAt)).limit(30);
  res.json(rows);
});

router.get("/admin/reports/:reportId", async (req, res): Promise<void> => {
  const [report] = await db.select().from(posReports).where(eq(posReports.id, String(req.params.reportId)));
  if (!report) throw new Refusal("Report not found.", 404);
  res.json({ name: report.name, data: report.data });
});

// Settles the business day: takes the report, clocks everyone out and closes every open order.
router.post("/admin/end-of-day", async (req, res): Promise<void> => {
  const { managerCode } = valid(RunEndOfDayBody.safeParse(req.body));
  const manager = await requireManagerCode(req, managerCode);

  // Finish or cancel card requests first, so a payment in flight is counted.
  const waiting = await db.select().from(posOrders).where(inArray(posOrders.status, activeStatuses));
  for (const order of waiting) {
    await releasePending(order);
    // Fully paid or zero bills close normally.
    const { items, dto } = await loadOrder(order.id);
    if (dto.balanceCents <= 0 && !items.some((item) => item.status === "new")) await settle(order.id);
  }

  const from = await lastSettlement();
  const to = new Date();
  const data = await buildReport({ from, to, generatedBy: manager.name });
  // Statements are built while tables are still open, so each shows what was left unpaid.
  const shifts = await db.select().from(posShifts).where(isNull(posShifts.closedAt));
  const clockedOut: string[] = [];
  for (const shift of shifts) clockedOut.push((await closeShift(shift, manager.name)).data.staffName!);
  const closed = await db.update(posOrders).set({ status: "closed", closedAt: to }).where(inArray(posOrders.status, activeStatuses)).returning();
  if (closed.length) {
    await db.update(posOrderItems).set({ bumpedAt: to }).where(inArray(posOrderItems.orderId, closed.map((order) => order.id)));
    const tableIds = closed.flatMap((order) => order.tableId ?? []);
    if (tableIds.length) await db.update(posTables).set({ status: "available", groupId: null }).where(inArray(posTables.id, tableIds));
  }
  const date = to.toISOString().slice(0, 10);
  data.notes.unshift(`Clocked out: ${clockedOut.join(", ") || "nobody was on shift"}.`);
  data.notes.unshift(`${closed.length} open ${closed.length === 1 ? "order was" : "orders were"} closed. Unpaid amounts are listed separately and are not sales.`);
  await audit(manager.id, "end-of-day", date, `${closed.length} orders closed`);
  res.json(await saveReport(`report-${randomUUID()}`, `EOD ${date}`, data));
});

router.get("/admin", async (_req, res): Promise<void> => {
  const [taxRateBps, staff, devices, jobs, tables, menuItems] = await Promise.all([
    storeTaxBps(),
    db.select().from(posStaff).orderBy(asc(posStaff.name)),
    db.select().from(posDevices).orderBy(asc(posDevices.kind), asc(posDevices.name)),
    db.select().from(posPrintJobs).orderBy(desc(posPrintJobs.createdAt)).limit(20),
    db.select().from(posTables).orderBy(asc(posTables.section), asc(posTables.label)),
    db.select().from(posMenuItems).orderBy(asc(posMenuItems.category), asc(posMenuItems.name)),
  ]);
  res.json({
    taxRateBps,
    // Credential hashes never leave the server.
    staff: staff.map(({ id, name, isManager, active }) => ({ id, name, isManager, active })),
    devices,
    jobs,
    tables: tables.map((table) => ({
      id: table.id,
      label: table.label,
      section: table.section,
      seats: table.capacity,
      x: table.mapX,
      y: table.mapY,
      shape: table.shape,
      status: table.status,
      guests: null,
      openSince: null,
      totalCents: 0,
      ownerName: null,
      groupId: table.groupId,
      ownerColor: null,
      mine: false,
      locked: false,
      heldCount: 0,
    })),
    menuItems,
  });
});

router.post("/admin/menu-items", async (req, res): Promise<void> => {
  const body = valid(CreateMenuItemBody.safeParse(req.body));
  const id = `item-${randomUUID()}`;
  await db.insert(posMenuItems).values({
    id,
    name: body.name.trim(),
    category: body.category.trim(),
    description: body.description.trim(),
    priceCents: body.priceCents,
    station: body.station.trim(),
    available: body.available,
    modifierGroups: checkedModifierGroups(body.modifierGroups),
  });
  await audit(staffOf(res).id, "menu-add", id, body.name.trim());
  res.status(201).json({ message: `${body.name.trim()} added to the menu.` });
});

router.post("/admin/menu-items/:menuItemId", async (req, res): Promise<void> => {
  const body = valid(UpdateMenuItemBody.safeParse(req.body));
  const id = String(req.params.menuItemId);
  const [updated] = await db.update(posMenuItems).set({
    name: body.name.trim(),
    category: body.category.trim(),
    description: body.description.trim(),
    priceCents: body.priceCents,
    station: body.station.trim(),
    available: body.available,
    modifierGroups: checkedModifierGroups(body.modifierGroups),
  }).where(eq(posMenuItems.id, id)).returning();
  if (!updated) throw new Refusal("Menu item not found.", 404);
  await audit(staffOf(res).id, "menu-edit", id, body.name.trim());
  res.json({ message: `${updated.name} saved.` });
});

router.post("/admin/menu-items/:menuItemId/active", async (req, res): Promise<void> => {
  const { active } = valid(SetMenuItemActiveBody.safeParse(req.body));
  const id = String(req.params.menuItemId);
  const [updated] = await db.update(posMenuItems).set({ available: active }).where(eq(posMenuItems.id, id)).returning();
  if (!updated) throw new Refusal("Menu item not found.", 404);
  await audit(staffOf(res).id, active ? "menu-on" : "menu-off", id, updated.name);
  res.json({ message: `${updated.name} ${active ? "available" : "unavailable"}.` });
});

router.post("/admin/tables", async (req, res): Promise<void> => {
  const body = valid(CreatePosTableBody.safeParse(req.body));
  const id = `table-${randomUUID()}`;
  await db.insert(posTables).values({
    id,
    label: body.label.trim(),
    section: body.section.trim(),
    capacity: body.seats,
    mapX: body.x,
    mapY: body.y,
    shape: body.shape,
    status: body.status,
  });
  await audit(staffOf(res).id, "table-add", id, body.label.trim());
  res.status(201).json({ message: `${body.label.trim()} added to the floor plan.` });
});

router.post("/admin/tables/:tableId", async (req, res): Promise<void> => {
  const body = valid(UpdatePosTableBody.safeParse(req.body));
  const id = String(req.params.tableId);
  const [updated] = await db.update(posTables).set({
    label: body.label.trim(),
    section: body.section.trim(),
    capacity: body.seats,
    mapX: body.x,
    mapY: body.y,
    shape: body.shape,
    status: body.status,
  }).where(eq(posTables.id, id)).returning();
  if (!updated) throw new Refusal("Floor-plan table not found.", 404);
  await audit(staffOf(res).id, "table-edit", id, body.label.trim());
  res.json({ message: `${updated.label} saved.` });
});

router.post("/admin/tables/:tableId/delete", async (req, res): Promise<void> => {
  const id = String(req.params.tableId);
  const [table] = await db.select().from(posTables).where(eq(posTables.id, id));
  if (!table) throw new Refusal("Floor-plan table not found.", 404);
  const [reference] = await db.select({ id: posOrders.id }).from(posOrders).where(eq(posOrders.tableId, id)).limit(1);
  if (reference) throw new Refusal("This table has order history and cannot be removed. Rename it or mark it reserved instead.");
  await db.delete(posTables).where(eq(posTables.id, id));
  await audit(staffOf(res).id, "table-delete", id, table.label);
  res.json({ message: `${table.label} removed from the floor plan.` });
});

router.get("/admin/checks", async (_req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  const settlement = await lastSettlement();
  const staff = await db.select().from(posStaff);
  const orders = await db.select().from(posOrders)
    .where(and(eq(posOrders.status, "paid"), gt(posOrders.closedAt, settlement)))
    .orderBy(desc(posOrders.closedAt));
  const checks = await Promise.all(orders.map(async (order) => {
    const snapshot = await loadOrder(order.id);
    return {
      orderId: order.id,
      label: order.label,
      mode: order.mode,
      status: order.status,
      totalCents: snapshot.dto.totalCents,
      paidCents: snapshot.dto.paidCents,
      openedAt: order.openedAt.toISOString(),
      closedAt: order.closedAt!.toISOString(),
      payments: snapshot.payments
        .filter((payment) => ["approved", "refund_pending", "refunded"].includes(payment.status))
        .map((payment) => ({
          id: payment.id,
          provider: payment.provider,
          status: payment.status,
          tenderType: payment.tenderType ?? "",
          amountCents: payment.amountCents,
          tipCents: payment.tipCents,
          staffName: staff.find((entry) => entry.id === payment.staffId)?.name ?? "Unassigned",
          paidAt: payment.createdAt.toISOString(),
        })),
    };
  }));
  res.json(checks);
});

router.post("/admin/payments/:paymentId/refund", async (req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  const paymentId = String(req.params.paymentId);
  const settlement = await lastSettlement();
  const stripe = testStripe();
  const reserved = await db.transaction(async (tx) => {
    const [payment] = await tx.select().from(posPayments).where(eq(posPayments.id, paymentId)).for("update");
    if (!payment) throw new Refusal("Payment not found.", 404);
    const [order] = await tx.select().from(posOrders).where(eq(posOrders.id, payment.orderId)).for("update");
    if (!order || order.status !== "paid" || !order.closedAt || order.closedAt <= settlement) {
      throw new Refusal("Only a check closed since the last end of day can be refunded.");
    }
    if (!["approved", "refund_pending"].includes(payment.status)) throw new Refusal("This payment is not refundable.");
    if (payment.provider === "stripe" && !stripe) throw new Refusal("Stripe test mode is unavailable. No refund was attempted.");
    if (payment.provider !== "stripe" && payment.provider !== "simulator") throw new Refusal("This payment provider does not support refunds here.");
    if (payment.status === "approved") {
      await tx.update(posPayments).set({ status: "refund_pending" }).where(and(eq(posPayments.id, paymentId), eq(posPayments.status, "approved")));
    }
    return { payment, order };
  });

  if (reserved.payment.provider === "simulator") {
    await db.update(posPayments).set({ status: "refunded" }).where(and(eq(posPayments.id, paymentId), eq(posPayments.status, "refund_pending")));
    await audit(staffOf(res).id, "refund", paymentId, `${reserved.order.label}: simulated full refund`);
    res.json({ message: `${reserved.order.label} payment refunded in the simulator. No money was processed.` });
    return;
  }

  const intentId = reserved.payment.id.startsWith("stripe-") ? reserved.payment.id.slice("stripe-".length) : "";
  if (!intentId || !stripe) throw new Refusal("The Stripe test payment reference is invalid.");
  try {
    const refund = await stripe.refunds.create(
      { payment_intent: intentId },
      { idempotencyKey: `bell-refund-${paymentId}` },
    );
    if (refund.status !== "succeeded") throw new Refusal(`Stripe has not confirmed the refund (${refund.status ?? "pending"}). Check the processor before retrying.`);
    await db.update(posPayments).set({ status: "refunded" }).where(eq(posPayments.id, paymentId));
    await audit(staffOf(res).id, "refund", paymentId, `${reserved.order.label}: Stripe test refund ${refund.id}`);
    res.json({ message: `${reserved.order.label} payment refunded by Stripe test mode. No real money moved.` });
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Stripe could not confirm the test refund. The payment remains marked pending; check Stripe before taking further action. ${failure(error)}`);
  }
});

router.post("/admin/orders/:orderId/reopen", async (req, res): Promise<void> => {
  const orderId = String(req.params.orderId);
  const manager = staffOf(res);
  await requireManagerRole(manager.id);
  const settlement = await lastSettlement();
  const result = await db.transaction(async (tx) => {
    const [order] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId)).for("update");
    if (!order || order.status !== "paid" || !order.closedAt || order.closedAt <= settlement) {
      throw new Refusal("Only a check closed since the last end of day can be reopened.");
    }
    const payments = await tx.select().from(posPayments).where(eq(posPayments.orderId, orderId));
    if (payments.some((payment) => payment.status === "refund_pending")) {
      throw new Refusal("A refund is still pending. Confirm it before reopening this check.");
    }
    if (payments.some((payment) => payment.status === "approved")) throw new Refusal("Refund all approved payments before reopening this paid check.");
    if (order.tableId) {
      const active = await tx.select().from(posOrders).where(and(eq(posOrders.tableId, order.tableId), inArray(posOrders.status, activeStatuses))).for("update");
      if (active.length) throw new Refusal("The original table is already in use. Reopen this check as a quick order after resolving the table.");
    }
    const [updated] = await tx.update(posOrders)
      .set({ status: "open", closedAt: null, ownerStaffId: manager.id, pendingIntentId: null })
      .where(and(eq(posOrders.id, orderId), eq(posOrders.status, order.status)))
      .returning();
    if (!updated) throw new Refusal("This check changed before it could be reopened.");
    if (order.tableId) await tx.update(posTables).set({ status: "occupied" }).where(eq(posTables.id, order.tableId));
    return order;
  });
  await audit(manager.id, "reopen", orderId, result.label);
  res.json({ message: `${result.label} reopened. Its remaining balance is due.` });
});

router.post("/admin/staff", async (req, res): Promise<void> => {
  const body = valid(CreateStaffBody.safeParse(req.body));
  const card = body.card?.trim();
  const id = `staff-${randomUUID()}`;
  const [created] = await db
    .insert(posStaff)
    .values({ id, name: body.name.trim(), isManager: body.isManager, pinHash: credentialHash(body.pin), cardHash: card ? credentialHash(card) : null })
    .onConflictDoNothing()
    .returning();
  if (!created) throw new Refusal("That PIN or card is already in use. Choose another.");
  await audit(staffOf(res).id, "staff-add", id, created.name);
  res.json({ message: `${created.name} added.` });
});

router.post("/admin/staff/:staffId/active", async (req, res): Promise<void> => {
  const { active } = valid(SetStaffActiveBody.safeParse(req.body));
  const id = String(req.params.staffId);
  if (id === staffOf(res).id) throw new Refusal("You cannot turn off your own account.");
  if (!active) {
    const open = await db.select().from(posOrders).where(and(eq(posOrders.ownerStaffId, id), eq(posOrders.mode, "table"), inArray(posOrders.status, ["open", "sent"])));
    if (open.length) throw new Refusal("Transfer or close this person’s open tables first.");
  }
  await db.update(posStaff).set({ active }).where(eq(posStaff.id, id));
  await audit(staffOf(res).id, active ? "staff-on" : "staff-off", id);
  res.json({ message: "Saved." });
});

router.post("/admin/settings", async (req, res): Promise<void> => {
  const { taxRateBps } = valid(UpdateSettingsBody.safeParse(req.body));
  await db.insert(posSettings).values({ id: "store", taxRateBps }).onConflictDoUpdate({ target: posSettings.id, set: { taxRateBps } });
  await audit(staffOf(res).id, "tax-rate", "store", String(taxRateBps));
  res.json({ message: "Tax rate saved." });
});

router.post("/admin/devices", async (req, res): Promise<void> => {
  const body = valid(CreateDeviceBody.safeParse(req.body));
  const id = `dev-${randomUUID()}`;
  await db.insert(posDevices).values({ id, kind: body.kind, name: body.name.trim(), station: body.station.trim() || "All", address: body.address.trim() });
  await audit(staffOf(res).id, "device-add", id, body.name);
  res.json({ message: `${body.name} registered.` });
});

router.post("/admin/devices/:deviceId/active", async (req, res): Promise<void> => {
  const { active } = valid(SetDeviceActiveBody.safeParse(req.body));
  await db.update(posDevices).set({ active }).where(eq(posDevices.id, String(req.params.deviceId)));
  await audit(staffOf(res).id, active ? "device-on" : "device-off", String(req.params.deviceId));
  res.json({ message: "Saved." });
});

router.post("/admin/devices/:deviceId/test", async (req, res): Promise<void> => {
  const [device] = await db.select().from(posDevices).where(eq(posDevices.id, String(req.params.deviceId)));
  if (!device) throw new Refusal("Device not found.", 404);
  let result = "Virtual test only. No physical device was contacted.";
  if (device.kind === "pin_pad") {
    const stripe = testStripe();
    try {
      if (!stripe) result = "Stripe sandbox key not added.";
      else {
        await stripe.terminal.readers.list({ limit: 1 });
        result = "Stripe sandbox reachable (simulated reader).";
      }
    } catch (error) {
      result = failure(error);
    }
  } else if (device.kind !== "kitchen_display") {
    await db.insert(posPrintJobs).values({ id: `job-${randomUUID()}`, deviceId: device.id, title: `Test → ${device.name}`, body: "Bell test page", status: "virtual" });
  }
  await db.update(posDevices).set({ lastTestAt: new Date(), lastTestResult: result }).where(eq(posDevices.id, device.id));
  res.json({ message: result });
});

export default router;
