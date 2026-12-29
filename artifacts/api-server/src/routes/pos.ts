import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  AddPosOrderItemBody,
  AddPosOrderItemParams,
  ChangeItemModifiersBody,
  ChangeItemModifiersParams,
  DuplicateOrderItemParams,
  CreateQuickOrderBody,
  GetOrderParams,
  GetTableOrderParams,
  OpenPosTableBody,
  OpenPosTableParams,
  RemovePosOrderItemParams,
  ReleaseOrderParams,
  SendPosOrderParams,
  SetOrderItemHoldBody,
  SetOrderItemHoldParams,
  SetOrderDiscountBody,
  SetOrderDiscountParams,
  SimulatePosPaymentBody,
  SimulatePosPaymentParams,
  TakeOverTableBody,
  TakeOverTableParams,
  TransferTablesBody,
  UpdateTableGroupsBody,
  VoidOrderItemBody,
  VoidOrderItemParams,
} from "@workspace/api-zod";
import { db, posDevices, posMenuItems, posOrderItems, posOrders, posPayments, posProductGroups, posShifts, posStaff, posTables, type PosMenuModifierGroup, type PosModifierSelection } from "@workspace/db";
import { audit, findByCode, randomUUID, Refusal, requireManagerCode, requireStaff, shiftOf, staffOf } from "../lib/auth";
import { releasePending } from "../lib/stripe";
import { ensureFloors } from "../lib/floors";
import { sellable, storeMenu } from "../lib/menu";
import { currentTipChoices } from "../lib/banner";
import { currentQuickOrderModes } from "../lib/service-areas";
import { ensureDemoData } from "../lib/demo-data";
import { activeStatuses, activeTableOrder, checkSplit, editableOrder, requireAccess, loadOrder, orderDto, queuePrint, settle, storeTaxBps, totals, type Item, type Order, readyOrders } from "../lib/orders";
import { storeGuest } from "../lib/guests";

const router: IRouter = Router();

/** Validates the chosen options; optionally fills unanswered required groups with their defaults. */
export function chooseModifiers(groups: PosMenuModifierGroup[], ids: string[], useDefaults: boolean): PosModifierSelection[] {
  const wanted = new Set(ids);
  if (wanted.size !== ids.length) throw new Refusal("Modifier choices cannot be repeated.", 400);
  let matched = 0;
  const selections = groups.flatMap((group) => {
    let chosen = group.options.filter((option) => wanted.has(option.id));
    matched += chosen.length;
    if (group.required && chosen.length === 0) {
      if (!useDefaults) throw new Refusal(`Choose an option for ${group.name}`, 400);
      chosen = [group.options.find((option) => option.id === group.defaultOptionId) ?? group.options[0]];
    }
    if (group.selectionMode === "single" && chosen.length > 1) throw new Refusal(`Choose only one option for ${group.name}`, 400);
    return chosen.map((option) => ({ groupId: group.id, groupName: group.name, optionId: option.id, optionName: option.name, priceCents: option.priceCents }));
  });
  if (matched !== wanted.size) throw new Refusal("One or more modifier choices are invalid.", 400);
  return selections;
}
const priceOf = (selections: PosModifierSelection[]) => selections.reduce((sum, selection) => sum + selection.priceCents, 0);
// Every table and payment action needs an open shift.
router.use("/pos", requireStaff, async (_req, res, next) => {
  await shiftOf(res);
  next();
});

function itemDto(item: Item) {
  return {
    id: item.id,
    orderId: item.orderId,
    menuItemId: item.menuItemId,
    name: item.name,
    seatNumber: item.seatNumber,
    quantity: item.quantity,
    unitPriceCents: item.unitPriceCents,
    modifierPriceCents: item.modifierPriceCents,
    modifierSelections: item.modifierSelections,
    notes: item.notes,
    status: item.status,
    held: item.held,
    taxRateBps: item.taxRateBps,
  };
}

function parse<T>(schema: { safeParse: (value: unknown) => { success: true; data: T } | { success: false } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data;
}

async function recentActivities() {
  const [orders, payments] = await Promise.all([
    db.select().from(posOrders).orderBy(desc(posOrders.openedAt)).limit(12),
    db.select().from(posPayments).orderBy(desc(posPayments.createdAt)).limit(12),
  ]);

  const orderEvents = orders.map((order) => ({
    id: `activity-${order.id}`,
    label:
      order.status === "sent"
        ? `${order.label} sent to kitchen`
        : `${order.label} opened`,
    detail:
      order.status === "sent"
        ? `${order.guestCount} guests · kitchen ticket fired`
        : `${order.guestCount} guests · service started`,
    at: (order.sentAt ?? order.openedAt).toISOString(),
    kind: (order.status === "sent" ? "kitchen" : "order") as
      | "kitchen"
      | "order",
  }));

  const paymentEvents = payments.map((payment) => ({
    id: `activity-${payment.id}`,
    label:
      payment.status === "approved"
        ? `${payment.orderId} checkout approved`
        : `${payment.orderId} payment declined`,
    detail: payment.message,
    at: payment.createdAt.toISOString(),
    kind: "payment" as const,
  }));

  return [...orderEvents, ...paymentEvents]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);
}

router.get("/pos/bootstrap", async (_req, res): Promise<void> => {
  const staff = staffOf(res);
  const shift = await shiftOf(res);
  const floors = await ensureFloors();
  const setup = await storeMenu();
  const menus = setup.menus.filter((entry) => entry.active);
  const categories = setup.categories.filter((entry) => menus.some((menu) => menu.id === entry.menuId));
  const [tables, orders, payments, activity, owners, taxBps, quickOrderModes] = await Promise.all([
    db.select().from(posTables).where(eq(posTables.archived, false)).orderBy(posTables.id),
    db.select().from(posOrders).where(inArray(posOrders.status, activeStatuses)).orderBy(desc(posOrders.openedAt)),
    db.select().from(posPayments).where(eq(posPayments.status, "approved")),
    recentActivities(),
    db.select().from(posStaff),
    storeTaxBps(),
    currentQuickOrderModes(),
  ]);
  const items = orders.length
    ? await db.select().from(posOrderItems).where(inArray(posOrderItems.orderId, orders.map((order) => order.id)))
    : [];
  const dtos = orders.map((order) => orderDto(order, items.filter((item) => item.orderId === order.id), payments, taxBps, owners));
  const openShifts = await db.select().from(posShifts).where(isNull(posShifts.closedAt)).orderBy(posShifts.openedAt);
  const colorOf = (staffId: string | null | undefined) => openShifts.find((entry) => entry.staffId === staffId)?.color ?? null;
  const override = staff.isManager && shift.role === "Manager";
  const mine = payments.filter((payment) => payment.shiftId === shift.id && payment.staffId === staff.id);
  const sum = (tender: string) => mine.reduce((total, payment) => total + (payment.tenderType === tender ? payment.amountCents : 0), 0);

  res.json({
    readyOrders: await readyOrders(),
    tipChoices: await currentTipChoices(),
    quickOrderModes,
    floors: floors.map(({ id, name, elements }) => ({ id, name, elements })),
    tables: tables.map((table) => {
      const order = dtos.find((entry) => entry.tableId === table.id);
      const ownerId = orders.find((entry) => entry.id === order?.id)?.ownerStaffId;
      const locked = Boolean(ownerId) && ownerId !== staff.id && !override;
      return {
        id: table.id,
        label: table.label,
        section: table.section,
        seats: table.capacity,
        x: table.mapX,
        y: table.mapY,
        shape: table.shape,
        rotation: table.rotation,
        status: order ? "occupied" : table.status,
        guests: order?.guestCount ?? null,
        openSince: order?.openedAt ?? null,
        // Another server's bill stays private until the table is taken over.
        totalCents: locked ? 0 : order?.balanceCents ?? 0,
        ownerColor: colorOf(ownerId),
        mine: ownerId === staff.id,
        locked,
        ownerName: order?.ownerName ?? null,
        groupId: table.groupId,
        heldCount: locked ? 0 : order?.heldCount ?? 0,
      };
    }),
    menus,
    categories,
    menuItems: setup.items.filter((item) => item.available && categories.some((entry) => entry.id === item.categoryId)),
    summary: {
      openTables: orders.filter((order) => order.mode === "table").length,
      covers: orders.reduce((total, order) => total + order.guestCount, 0),
      sentTickets: orders.filter((order) => order.status === "sent").length,
      netSalesCents: payments.reduce((total, payment) => total + payment.amountCents, 0),
    },
    shiftSummary: {
      cashCents: sum("cash"),
      cardCents: sum("card"),
      tipCents: mine.reduce((total, payment) => total + payment.tipCents, 0),
      approvedCount: mine.length,
    },
    recentActivity: activity,
    servers: openShifts.map((entry) => ({ name: owners.find((owner) => owner.id === entry.staffId)?.name ?? "Staff", color: entry.color })),
    quickOrders: dtos.filter((order) => order.mode !== "table" && (override || [staff.id, null].includes(orders.find((entry) => entry.id === order.id)?.ownerStaffId ?? null))),
  });
});

router.post("/pos/orders", async (req, res): Promise<void> => {
  const body = parse(CreateQuickOrderBody, req.body);
  const quickOrderModes = await currentQuickOrderModes();
  if (!quickOrderModes.includes(body.mode)) {
    throw new Refusal(body.mode === "takeaway" ? "Takeaway orders are disabled in this store's service areas." : "Quick-service orders are disabled in this store's service areas.", 409);
  }
  await shiftOf(res);
  const guest = body.guestId && body.mode === "takeaway" ? await storeGuest(body.guestId) : undefined;
  const [order] = await db
    .insert(posOrders)
    .values({
      id: `order-${randomUUID()}`,
      mode: body.mode,
      label: guest ? `Takeaway · ${guest.name}` : body.mode === "takeaway" ? "Takeaway" : "Counter",
      source: guest ? "phone" : null,
      guestId: guest?.id,
      guestName: guest?.name,
      guestCount: body.guestCount,
      ownerStaffId: staffOf(res).id,
    })
    .returning();
  res.status(201).json((await loadOrder(order.id)).dto);
});

router.get("/pos/orders/:orderId", async (req, res): Promise<void> => {
  const { orderId } = parse(GetOrderParams, req.params);
  const snapshot = await loadOrder(orderId);
  await requireAccess(snapshot.order, staffOf(res));
  res.json({ order: snapshot.dto, items: snapshot.items.map(itemDto) });
});

router.get("/pos/tables/:tableId/order", async (req, res): Promise<void> => {
  const { tableId } = parse(GetTableOrderParams, req.params);
  const order = await activeTableOrder(tableId);
  if (!order) {
    res.json({ order: null, items: [] });
    return;
  }
  await requireAccess(order, staffOf(res));
  const snapshot = await loadOrder(order.id);
  res.json({ order: snapshot.dto, items: snapshot.items.map(itemDto) });
});

router.post("/pos/tables/:tableId/order", async (req, res): Promise<void> => {
  const { tableId } = parse(OpenPosTableParams, req.params);
  const body = parse(OpenPosTableBody, req.body);
  await shiftOf(res);
  const [table] = await db.select().from(posTables).where(eq(posTables.id, tableId));
  if (!table || table.archived) throw new Refusal("Table not found.", 404);
  if (body.guestCount > table.capacity) throw new Refusal("Guest count exceeds table capacity.", 400);
  let order = await activeTableOrder(tableId);
  if (!order) {
    [order] = await db
      .insert(posOrders)
      .values({ id: `order-${randomUUID()}`, tableId, mode: "table", label: table.label, guestCount: body.guestCount, ownerStaffId: staffOf(res).id })
      .returning();
  }
  await requireAccess(order, staffOf(res));
  res.status(201).json((await loadOrder(order.id)).dto);
});

router.post("/pos/orders/:orderId/items", async (req, res): Promise<void> => {
  const { orderId } = parse(AddPosOrderItemParams, req.params);
  const body = { data: parse(AddPosOrderItemBody, req.body) };
  const { order } = await editableOrder(orderId, staffOf(res));
  // Seat 0 holds items the whole table shares.
  if (body.data.seatNumber > order.guestCount) throw new Refusal("Seat number exceeds guest count.", 400);
  const menuItem = await sellable(body.data.menuItemId);
  if (!menuItem) throw new Refusal("Menu item not found or unavailable.", 404);

  const selections = chooseModifiers(menuItem.modifierGroups, body.data.modifierOptionIds ?? [], true);
  const [item] = await db
    .insert(posOrderItems)
    .values({
      id: `line-${randomUUID()}`,
      orderId,
      menuItemId: menuItem.id,
      name: menuItem.name,
      station: menuItem.station,
      taxRateBps: (await db.select().from(posProductGroups).where(eq(posProductGroups.id, menuItem.groupId ?? "")))[0]?.taxRateBps ?? null,
      seatNumber: body.data.seatNumber,
      quantity: body.data.quantity,
      unitPriceCents: menuItem.priceCents,
      modifierPriceCents: priceOf(selections),
      modifierSelections: selections,
      notes: body.data.notes ?? "",
    })
    .returning();
  res.status(201).json(itemDto(item));
});

router.post("/pos/orders/:orderId/items/:itemId/modifiers", async (req, res): Promise<void> => {
  const { orderId, itemId } = parse(ChangeItemModifiersParams, req.params);
  const body = parse(ChangeItemModifiersBody, req.body);
  const { items } = await editableOrder(orderId, staffOf(res));
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new Refusal("Order item not found.", 404);
  if (item.status !== "new") throw new Refusal("The kitchen already has this item. Void it and add it again.");
  const [menuItem] = await db.select().from(posMenuItems).where(eq(posMenuItems.id, item.menuItemId));
  const selections = chooseModifiers(menuItem.modifierGroups, body.modifierOptionIds, false);
  const [updated] = await db
    .update(posOrderItems)
    .set({ modifierSelections: selections, modifierPriceCents: priceOf(selections) })
    .where(and(eq(posOrderItems.id, itemId), eq(posOrderItems.status, "new")))
    .returning();
  if (!updated) throw new Refusal("This item was just sent.");
  res.json(itemDto(updated));
});

router.post("/pos/orders/:orderId/items/:itemId/duplicate", async (req, res): Promise<void> => {
  const { orderId, itemId } = parse(DuplicateOrderItemParams, req.params);
  const { items } = await editableOrder(orderId, staffOf(res));
  const source = items.find((entry) => entry.id === itemId);
  if (!source || source.status === "voided") throw new Refusal("Order item not found.", 404);
  const menuItem = await sellable(source.menuItemId);
  if (!menuItem) throw new Refusal("This item is no longer available.");
  const [copy] = await db
    .insert(posOrderItems)
    .values({
      id: `line-${randomUUID()}`,
      orderId,
      menuItemId: source.menuItemId,
      name: source.name,
      station: source.station,
      taxRateBps: source.taxRateBps,
      seatNumber: source.seatNumber,
      quantity: source.quantity,
      unitPriceCents: source.unitPriceCents,
      modifierPriceCents: source.modifierPriceCents,
      modifierSelections: source.modifierSelections,
      notes: source.notes,
      held: source.held,
    })
    .returning();
  res.json(itemDto(copy));
});

router.delete("/pos/orders/:orderId/items/:itemId", async (req, res): Promise<void> => {
  const { orderId, itemId } = parse(RemovePosOrderItemParams, req.params);
  const { items } = await editableOrder(orderId, staffOf(res));
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new Refusal("Order item not found.", 404);
  if (item.status !== "new") throw new Refusal("Sent items need a manager void.");
  await db.delete(posOrderItems).where(eq(posOrderItems.id, item.id));
  res.status(204).send();
});

router.post("/pos/orders/:orderId/items/:itemId/void", async (req, res): Promise<void> => {
  const { orderId, itemId } = parse(VoidOrderItemParams, req.params);
  const body = parse(VoidOrderItemBody, req.body);
  const manager = await requireManagerCode(req, body.managerCode);
  const { items, order } = await editableOrder(orderId, staffOf(res));
  const item = items.find((entry) => entry.id === itemId);
  if (!item || item.status !== "sent") throw new Refusal("Only a sent item can be voided.");
  // Clearing bumpedAt puts the void back on the kitchen screen.
  await db.update(posOrderItems).set({ status: "voided", voidReason: body.reason, bumpedAt: null }).where(eq(posOrderItems.id, itemId));
  await audit(manager.id, "void", itemId, `${order.label}: ${item.quantity} x ${item.name} · ${body.reason}`);
  await queuePrint("kitchen_printer", item.station, `VOID ${order.label}`, `VOID ${item.quantity} x ${item.name}\n${body.reason}`);
  res.json({ message: `${item.name} voided.` });
});

router.post("/pos/orders/:orderId/discount", async (req, res): Promise<void> => {
  const { orderId } = parse(SetOrderDiscountParams, req.params);
  const body = parse(SetOrderDiscountBody, req.body);
  const manager = await requireManagerCode(req, body.managerCode);
  await editableOrder(orderId, staffOf(res));
  const none = body.kind === "none";
  if (!none && (body.value <= 0 || body.reason.trim().length < 3)) throw new Refusal("Enter a discount and a reason.", 400);
  if (body.kind === "percent" && body.value > 100) throw new Refusal("A discount cannot exceed 100%.", 400);
  await db
    .update(posOrders)
    .set({ discountKind: none ? null : body.kind, discountValue: none ? 0 : body.value, discountReason: none ? "" : body.reason.trim() })
    .where(eq(posOrders.id, orderId));
  await audit(manager.id, "discount", orderId, `${body.kind} ${body.value} · ${body.reason}`);
  res.json((await loadOrder(orderId)).dto);
});

router.post("/pos/orders/:orderId/release", async (req, res): Promise<void> => {
  const { orderId } = parse(ReleaseOrderParams, req.params);
  const { order, items, dto } = await editableOrder(orderId, staffOf(res));
  if (dto.totalCents > 0 || items.some((item) => item.status === "new")) {
    throw new Refusal("There is still something to send or pay.");
  }
  await settle(orderId);
  await audit(staffOf(res).id, "release", orderId, order.label);
  res.json({ message: `${order.label} is available again.` });
});

/** Fires items to the kitchen: all unsent ones that are not held, or one held item. */
async function fire(order: Order, itemId?: string): Promise<Item[]> {
  const sentAt = new Date();
  const sent = await db
    .update(posOrderItems)
    .set({ status: "sent", sentAt, held: false })
    .where(and(eq(posOrderItems.orderId, order.id), eq(posOrderItems.status, "new"), itemId ? eq(posOrderItems.id, itemId) : eq(posOrderItems.held, false)))
    .returning();
  if (!sent.length) return sent;
  await db.update(posOrders).set({ status: "sent", sentAt }).where(eq(posOrders.id, order.id));
  for (const station of new Set(sent.map((item) => item.station))) {
    const lines = sent
      .filter((item) => item.station === station)
      .map((item) => `${item.quantity} x ${item.name} (${item.seatNumber ? `${order.mode === "table" ? "seat" : "party"} ${item.seatNumber}` : order.mode === "table" ? "table" : "shared"}) ${item.modifierSelections.map((m) => m.optionName).join(", ")}`);
    await queuePrint("kitchen_printer", station, `${station} ticket ${order.label}`, lines.join("\n"));
  }
  return sent;
}

router.post("/pos/orders/:orderId/items/:itemId/hold", async (req, res): Promise<void> => {
  const { orderId, itemId } = parse(SetOrderItemHoldParams, req.params);
  const { held } = parse(SetOrderItemHoldBody, req.body);
  const { order, items } = await editableOrder(orderId, staffOf(res));
  const item = items.find((entry) => entry.id === itemId);
  if (!item) throw new Refusal("Order item not found.", 404);
  if (item.status !== "new") throw new Refusal("The kitchen already has this item.");
  if (held) {
    const [updated] = await db
      .update(posOrderItems)
      .set({ held: true })
      .where(and(eq(posOrderItems.id, itemId), eq(posOrderItems.status, "new")))
      .returning();
    if (!updated) throw new Refusal("This item was just sent.");
    res.json(itemDto(updated));
    return;
  }
  if (!item.held) throw new Refusal("This item is not on hold.");
  const [released] = await fire(order, itemId);
  if (!released) throw new Refusal("This item was just sent.");
  res.json(itemDto(released));
});

router.post("/pos/orders/:orderId/send", async (req, res): Promise<void> => {
  const { orderId } = parse(SendPosOrderParams, req.params);
  const { order } = await editableOrder(orderId, staffOf(res));
  if (!(await fire(order)).length) throw new Refusal("There are no new items to send.");
  res.json((await loadOrder(orderId)).dto);
});

router.post("/pos/orders/:orderId/payments", async (req, res): Promise<void> => {
  const { orderId } = parse(SimulatePosPaymentParams, req.params);
  const body = parse(SimulatePosPaymentBody, req.body);
  const shift = await shiftOf(res);
  const { order, items, taxBps } = await editableOrder(orderId, staffOf(res), { allowPartPaid: true });
  if (items.some((item) => item.status === "new")) throw new Refusal("Send or release all items before checkout.");
  const message = `Simulator ${body.outcome} as ${body.tenderType}. No real payment was processed.`;

  // Lock the order row so two terminals cannot both pay the same balance.
  const payment = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId)).for("update");
    const paid = await tx.select().from(posPayments).where(eq(posPayments.orderId, orderId));
    const bill = totals(locked, items, paid, taxBps);
    const due = bill.balanceCents;
    if (!activeStatuses.includes(locked.status) || body.amountCents > due) throw new Refusal("Payment amount does not match the order.");
    checkSplit(locked, items, bill, body.split, body.amountCents);
    const [row] = await tx
      .insert(posPayments)
      .values({ id: `payment-${randomUUID()}`, orderId, provider: "simulator", status: body.outcome, tenderType: body.tenderType, amountCents: body.amountCents, tipCents: body.tipCents, shiftId: shift.id, staffId: staffOf(res).id, message, split: body.split })
      .returning();
    if (body.outcome === "approved") {
      await tx.update(posOrders).set({ taxRateBps: order.taxRateBps ?? taxBps }).where(eq(posOrders.id, orderId));
    }
    return row;
  });

  if (body.outcome === "approved") {
    if (body.tenderType === "cash") {
      const [drawer] = await db.select().from(posDevices).where(and(eq(posDevices.kind, "cash_drawer"), eq(posDevices.active, true)));
      if (drawer) await queuePrint("cash_drawer", drawer.station, `Open drawer for ${order.label}`, "Drawer kick");
    }
    await settle(orderId);
  }

  res.status(201).json({
    id: payment.id,
    orderId,
    provider: "simulator",
    status: payment.status,
    tenderType: body.tenderType,
    amountCents: payment.amountCents,
    tipCents: payment.tipCents,
    createdAt: payment.createdAt.toISOString(),
    message,
  });
});

router.post("/pos/transfer-tables", async (req, res): Promise<void> => {
  const body = parse(TransferTablesBody, req.body);
  const staff = staffOf(res);
  const receiver = await findByCode(req, body.receiverCode);
  if (!receiver || receiver.isKitchen || receiver.id === staff.id) throw new Refusal("Enter the PIN or swipe the card of a different server.", 403);
  const moved = await db
    .update(posOrders)
    .set({ ownerStaffId: receiver.id })
    .where(and(eq(posOrders.ownerStaffId, staff.id), eq(posOrders.mode, "table"), inArray(posOrders.status, activeStatuses)))
    .returning();
  await audit(staff.id, "transfer", receiver.id, moved.map((order) => order.label).join(", "));
  res.json({ message: `Transferred ${moved.length} open ${moved.length === 1 ? "table" : "tables"} to ${receiver.name}.` });
});

// The current owner (or a manager) hands the table over by entering their PIN or card.
router.post("/pos/tables/:tableId/take-over", async (req, res): Promise<void> => {
  const { tableId } = parse(TakeOverTableParams, req.params);
  const { code } = parse(TakeOverTableBody, req.body);
  const staff = staffOf(res);
  await shiftOf(res);
  const order = await activeTableOrder(tableId);
  if (!order) throw new Refusal("That table is no longer open.");
  const approver = await findByCode(req, code);
  if (!approver || (approver.id !== order.ownerStaffId && !approver.isManager)) {
    throw new Refusal("Enter the PIN or card of the table’s server or a manager.", 403);
  }
  await releasePending(order);
  await db.update(posOrders).set({ ownerStaffId: staff.id }).where(eq(posOrders.id, order.id));
  await audit(approver.id, "take-over", order.id, `${order.label} to ${staff.name}`);
  res.json({ message: `${order.label} is now yours.` });
});

router.post("/pos/table-groups", async (req, res): Promise<void> => {
  const body = parse(UpdateTableGroupsBody, req.body);
  for (const tableId of body.tableIds) {
    const order = await activeTableOrder(tableId);
    if (order) await requireAccess(order, staffOf(res));
  }
  await db.transaction(async (tx) => {
    const tables = await tx.select().from(posTables).for("update");
    const chosen = tables.filter((table) => body.tableIds.includes(table.id));
    if (body.action === "attach") {
      if (chosen.length < 2) throw new Refusal("Select at least two tables.", 400);
      // Joining a table that is already grouped merges the whole group.
      const oldGroups = chosen.flatMap((table) => table.groupId ?? []);
      const ids = tables.filter((table) => chosen.includes(table) || (table.groupId && oldGroups.includes(table.groupId))).map((table) => table.id);
      await tx.update(posTables).set({ groupId: oldGroups[0] ?? `group-${randomUUID()}` }).where(inArray(posTables.id, ids));
    } else if (chosen.length) {
      await tx.update(posTables).set({ groupId: null }).where(inArray(posTables.id, chosen.map((table) => table.id)));
      const rest = await tx.select().from(posTables);
      for (const table of rest) {
        if (table.groupId && rest.filter((other) => other.groupId === table.groupId).length < 2) {
          await tx.update(posTables).set({ groupId: null }).where(eq(posTables.id, table.id));
        }
      }
    }
  });
  res.json({ message: body.action === "attach" ? "Tables attached." : "Tables detached." });
});

router.get("/pos/activity", async (_req, res): Promise<void> => {
  res.json(await recentActivities());
});

export default router;
