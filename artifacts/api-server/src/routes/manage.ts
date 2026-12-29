// Kitchen display and manager screens.
import { asc, desc, eq, gt, inArray, isNull, and, isNotNull, or } from "drizzle-orm";
import { Router, type IRouter, type RequestHandler } from "express";
import {
  AdjustTipBody,
  BumpKitchenItemsBody,
  ReadyKitchenItemsBody,
  CreateAdminRoleBody,
  CreateDeviceBody,
  CreateStaffBody,
  GetAdminScheduleResponse,
  PreviewReportBody,
  RunEndOfDayBody,
  SetStaffRolesBody,
  SetStaffRolesParams,
  SetDeviceActiveBody,
  ResetStaffPinBody,
  SetStaffActiveBody,
  UpdateSettingsBody,
  UpdateAdminRoleBody,
  UpdateAdminRoleParams,
  UpdateAdminScheduleBody,
} from "@workspace/api-zod";
import { db, posDevices, posPayments, posOrderItems, posOrders, posPrintJobs, posReports, posRoles, posSettings, posShifts, posStaff, posTables } from "@workspace/db";
import { audit, credentialHash, openShift, randomUUID, Refusal, requireKitchen, requireManagerCode, requireManagerTools, requireRolePermission, requireStaff, staffOf } from "../lib/auth";
import { ensureRoleCatalog, getRoleById, listRoles, roleAllows, roleDto, roleNamesExist } from "../lib/roles";
import { buildReport, closeShift, lastSettlement, saveReport } from "../lib/reports";
import { releasePending } from "../lib/stripe";
import { resetStaffPin } from "../lib/credentials";
import { currentBanner, currentStore } from "../lib/banner";
import { activeStatuses, closeCollectedWebOrders, loadOrder, settle, storeTaxBps } from "../lib/orders";
import { capturePayment, failure, intentOf, testStripe } from "../lib/stripe";
import { saveScheduleForStore, scheduleForStore } from "../lib/schedule";

const router: IRouter = Router();
const requireManager: RequestHandler = requireManagerTools;
const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};

router.get("/pos/kitchen", requireKitchen, async (_req, res): Promise<void> => {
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
      ready: Boolean(item.readyAt),
    });
    tickets.set(id, ticket);
  }
  res.json([...tickets.values()]);
});

router.post("/pos/kitchen/bump", requireKitchen, async (req, res): Promise<void> => {
  const body = valid(BumpKitchenItemsBody.safeParse(req.body));
  await db.update(posOrderItems).set({ bumpedAt: new Date() }).where(inArray(posOrderItems.id, body.itemIds));
  res.json({ message: "Done." });
});

router.post("/pos/kitchen/ready", requireKitchen, async (req, res): Promise<void> => {
  const body = valid(ReadyKitchenItemsBody.safeParse(req.body));
  await db.update(posOrderItems).set({ readyAt: new Date() })
    .where(and(inArray(posOrderItems.id, body.itemIds), eq(posOrderItems.status, "sent"), isNull(posOrderItems.readyAt)));
  res.json({ message: "Marked ready." });
});

// Any server may run food, so this is not limited to the order's owner.
router.post("/pos/orders/:orderId/picked-up", requireStaff, requireRolePermission("pos"), async (req, res): Promise<void> => {
  const orderId = String(req.params.orderId);
  await db.update(posOrderItems).set({ pickedUpAt: new Date() })
    .where(and(eq(posOrderItems.orderId, orderId), isNotNull(posOrderItems.readyAt), isNull(posOrderItems.pickedUpAt)));
  await audit(staffOf(res).id, "picked-up", orderId);
  await closeCollectedWebOrders(orderId);
  res.json({ message: "Picked up." });
});

// Menu setup guards itself, because the back office also edits banner menus there.
router.use("/admin", (req, res, next) => {
  // These check for themselves, because the Bell administrator may use them too.
  if (req.path.startsWith("/menu-setup") || req.path === "/guests" || req.path.startsWith("/guests/") || req.path === "/providers" || req.path.startsWith("/providers/")) next();
  else void requireStaff(req, res, () => requireManager(req, res, next));
});

// Changing money after a check is closed needs a manager working in the Manager role.
async function requireManagerRole(staffId: string): Promise<void> {
  const shift = await openShift(staffId);
  if (!shift || !await roleAllows(shift.role, true, "manager_tools")) {
    throw new Refusal("Switch to a role with manager tools access.", 403);
  }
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
    held: payment.held,
    unchargedCents: payment.unchargedCents,
    paidAt: payment.createdAt.toISOString(),
  })));
});

router.post("/admin/payments/:paymentId/tip", async (req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  const { tipCents } = valid(AdjustTipBody.safeParse(req.body));
  const row = (await closedPayments()).find((entry) => entry.payment.id === String(req.params.paymentId));
  if (!row) throw new Refusal("Only a check closed since the last end of day can be adjusted.");
  const card = row.payment.provider === "stripe";
  if (card && !row.payment.held) throw new Refusal("This card has already been charged, so its tip can no longer be changed.");
  if (card) await capturePayment(row.payment, tipCents);
  else await db.update(posPayments).set({ tipCents }).where(eq(posPayments.id, row.payment.id));
  const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
  await audit(staffOf(res).id, "tip", row.orderId, `${row.label}: tip ${money(row.payment.tipCents)} to ${money(tipCents)}`);
  const uncharged = card ? (await db.select().from(posPayments).where(eq(posPayments.id, row.payment.id)))[0].unchargedCents : 0;
  if (uncharged) {
    res.json({ message: `Practice mode: ${row.label} card charged ${money(row.payment.amountCents + tipCents - uncharged)}. Tip ${money(tipCents)} recorded, but ${money(uncharged)} is a test tip and was not charged.` });
    return;
  }
  res.json({ message: card ? `${row.label}: card charged ${money(row.payment.amountCents + tipCents)}, including ${money(tipCents)} tip.` : `${row.label} tip is now ${money(tipCents)}.` });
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

  // Charge every card still on hold, with whatever tip it has, so the report matches the money.
  const notCharged: string[] = [];
  const held = await db.select({ payment: posPayments, label: posOrders.label }).from(posPayments)
    .innerJoin(posOrders, eq(posOrders.id, posPayments.orderId))
    .where(and(eq(posPayments.held, true), eq(posPayments.status, "approved")));
  for (const { payment, label } of held) {
    try {
      await capturePayment(payment, payment.tipCents);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      notCharged.push(`${label}: ${error.message}`);
    }
  }

  const from = await lastSettlement();
  const to = new Date();
  const data = await buildReport({ from, to, generatedBy: manager.name });
  if (notCharged.length) data.notes.unshift(`Card payments NOT charged: ${notCharged.join("; ")}`);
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
  const [taxRateBps, staff, roles, devices, jobs] = await Promise.all([
    storeTaxBps(),
    db.select().from(posStaff).orderBy(asc(posStaff.name)),
    listRoles(),
    db.select().from(posDevices).orderBy(asc(posDevices.kind), asc(posDevices.name)),
    db.select().from(posPrintJobs).orderBy(desc(posPrintJobs.createdAt)).limit(20),
  ]);
  res.json({
    taxRateBps,
    // Credential hashes never leave the server.
     staff: staff.map(({ id, name, isManager, isKitchen, roleNames, active }) => ({ id, name, isManager, isKitchen, roleNames, active })),
     roles: roles.map(roleDto),
    devices,
    jobs,
  });
});

router.get("/admin/schedule", async (_req, res): Promise<void> => {
  const store = await currentStore();
  if (!store) throw new Refusal("Current store not found.", 404);
  res.json(GetAdminScheduleResponse.parse(await scheduleForStore(store)));
});

router.put("/admin/schedule", async (req, res): Promise<void> => {
  const body = valid(UpdateAdminScheduleBody.safeParse(req.body));
  const store = await currentStore();
  if (!store) throw new Refusal("Current store not found.", 404);
  res.json(GetAdminScheduleResponse.parse(await saveScheduleForStore(store, body, staffOf(res).id)));
});

router.get("/admin/roles", async (_req, res): Promise<void> => {
  res.json((await listRoles()).map(roleDto));
});

router.post("/admin/roles", async (req, res): Promise<void> => {
  const body = valid(CreateAdminRoleBody.safeParse(req.body));
  const name = body.name.trim();
  if (name.toLowerCase() === "manager" || name.toLowerCase() === "kitchen expediter") {
    throw new Refusal("That name is reserved for a protected account type.", 400);
  }
  const [created] = await db.insert(posRoles).values({
    id: `role-${randomUUID()}`,
    name,
    declaration: body.declaration.trim(),
    permissions: [...new Set(body.permissions)],
    builtIn: false,
  }).onConflictDoNothing().returning();
  if (!created) throw new Refusal("A role with that name already exists.", 409);
  await audit(staffOf(res).id, "role-create", created.id, created.name);
  res.status(201).json(roleDto(created));
});

router.put("/admin/roles/:roleId", async (req, res): Promise<void> => {
  const { roleId } = valid(UpdateAdminRoleParams.safeParse(req.params));
  const body = valid(UpdateAdminRoleBody.safeParse(req.body));
  const existing = await getRoleById(roleId);
  if (!existing) throw new Refusal("Role not found.", 404);
  const [updated] = await db.update(posRoles).set({
    declaration: body.declaration.trim(),
    permissions: [...new Set(body.permissions)],
  }).where(eq(posRoles.id, roleId)).returning();
  await audit(staffOf(res).id, "role-update", roleId, updated.name);
  res.json(roleDto(updated));
});

router.put("/admin/staff/:staffId/roles", async (req, res): Promise<void> => {
  const { staffId } = valid(SetStaffRolesParams.safeParse(req.params));
  const { roleNames: submittedNames } = valid(SetStaffRolesBody.safeParse(req.body));
  const roleNames = [...new Set(submittedNames)];
  if (!await roleNamesExist(roleNames)) throw new Refusal("Choose roles that exist in this store.", 400);
  const [target] = await db.select().from(posStaff).where(eq(posStaff.id, staffId)).limit(1);
  if (!target) throw new Refusal("Staff member not found.", 404);
  if (!target.isManager && !target.isKitchen && roleNames.length === 0) {
    throw new Refusal("Assign at least one role to a staff account.", 400);
  }
  const currentShift = await openShift(staffId);
  if (currentShift && currentShift.role !== "Manager" && !roleNames.includes(currentShift.role)) {
    throw new Refusal("The employee is currently working in that role. Change it after the shift ends.", 409);
  }
  await db.update(posStaff).set({ roleNames }).where(eq(posStaff.id, staffId));
  await audit(staffOf(res).id, "staff-roles", staffId, roleNames.join(", "));
  res.json({ message: `Roles saved for ${target.name}.` });
});

router.get("/admin/checks", async (_req, res): Promise<void> => {
  await requireManagerRole(staffOf(res).id);
  const settlement = await lastSettlement();
  const staff = await db.select().from(posStaff);
  const orders = await db.select().from(posOrders)
    .where(and(
      or(eq(posOrders.status, "paid"), and(eq(posOrders.status, "closed"), eq(posOrders.source, "web"))),
      gt(posOrders.closedAt, settlement),
    ))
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
  const stripe = await testStripe();
  const reserved = await db.transaction(async (tx) => {
    const [payment] = await tx.select().from(posPayments).where(eq(posPayments.id, paymentId)).for("update");
    if (!payment) throw new Refusal("Payment not found.", 404);
    const [order] = await tx.select().from(posOrders).where(eq(posOrders.id, payment.orderId)).for("update");
    const closedOrder = order?.status === "paid" || (order?.status === "closed" && order.source === "web");
    if (!order || !closedOrder || !order.closedAt || order.closedAt <= settlement) {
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

  const intentId = reserved.payment.id.startsWith("stripe-") ? intentOf(reserved.payment.id) : "";
  if (!intentId || !stripe) throw new Refusal("The Stripe test payment reference is invalid.");
  try {
    // A card still on hold was never charged, so the hold is released instead of refunded.
    const intent = await stripe.paymentIntents.retrieve(intentId);
    if (intent.status === "requires_capture" || intent.status === "canceled") {
      if (intent.status === "requires_capture") await stripe.paymentIntents.cancel(intentId);
      await db.update(posPayments).set({ status: "refunded", held: false }).where(eq(posPayments.id, paymentId));
      await audit(staffOf(res).id, "refund", paymentId, `${reserved.order.label}: Stripe test card hold released`);
      res.json({ message: `${reserved.order.label} card hold released. The card was never charged.` });
      return;
    }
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
    const closedOrder = order?.status === "paid" || (order?.status === "closed" && order.source === "web");
    if (!order || !closedOrder || !order.closedAt || order.closedAt <= settlement) {
      throw new Refusal("Only a check closed since the last end of day can be reopened.");
    }
    const payments = await tx.select().from(posPayments).where(eq(posPayments.orderId, orderId));
    if (payments.some((payment) => payment.status === "refund_pending")) {
      throw new Refusal("A refund is still pending. Confirm it before reopening this check.");
    }
    if (payments.some((payment) => payment.status === "approved")) throw new Refusal("Refund all approved payments before reopening this paid check.");
    if (order.tableId) {
      const [table] = await tx.select().from(posTables).where(eq(posTables.id, order.tableId));
      if (table?.archived) throw new Refusal("This table was removed from the floor plan, so the check cannot be reopened.");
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
  const roleNames = [...new Set(body.roleNames)];
  if (!await roleNamesExist(roleNames)) throw new Refusal("Choose roles that exist in this store.", 400);
  if (!body.isManager && !body.isKitchen && roleNames.length === 0) {
    throw new Refusal("Assign at least one role to a staff account.", 400);
  }
  const card = body.card?.trim();
  const id = `staff-${randomUUID()}`;
  const [created] = await db
    .insert(posStaff)
    .values({ id, name: body.name.trim(), isManager: body.isManager, isKitchen: !body.isManager && Boolean(body.isKitchen), roleNames, pinHash: credentialHash(body.pin), cardHash: card ? credentialHash(card) : null })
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

router.put("/admin/staff/:staffId/pin", async (req, res): Promise<void> => {
  const { pin } = valid(ResetStaffPinBody.safeParse(req.body));
  const staffId = String(req.params.staffId);
  await resetStaffPin(staffId, pin);
  await audit(staffOf(res).id, "staff-pin-reset", staffId);
  res.json({ message: "Staff PIN updated." });
});

router.post("/admin/settings", async (req, res): Promise<void> => {
  const { taxRateBps } = valid(UpdateSettingsBody.safeParse(req.body));
  const banner = await currentBanner();
  if (banner?.settings["tax-rate"] !== undefined && !banner.allow.tax) throw new Refusal("The tax rate is set by the banner. This store may not change it.", 403);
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
    const stripe = await testStripe();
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
