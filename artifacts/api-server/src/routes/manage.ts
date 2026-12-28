// Kitchen display and manager screens.
import { asc, desc, eq, inArray, isNull, and, isNotNull } from "drizzle-orm";
import { Router, type IRouter, type RequestHandler } from "express";
import {
  BumpKitchenItemsBody,
  CreateDeviceBody,
  CreateStaffBody,
  SetDeviceActiveBody,
  SetStaffActiveBody,
  UpdateSettingsBody,
} from "@workspace/api-zod";
import { db, posDevices, posOrderItems, posOrders, posPrintJobs, posSettings, posStaff } from "@workspace/db";
import { audit, credentialHash, randomUUID, Refusal, requireStaff, staffOf } from "../lib/auth";
import { storeTaxBps } from "../lib/orders";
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

router.get("/pos/kitchen", requireStaff, async (_req, res): Promise<void> => {
  const rows = await db
    .select({ item: posOrderItems, label: posOrders.label })
    .from(posOrderItems)
    .innerJoin(posOrders, eq(posOrders.id, posOrderItems.orderId))
    .where(and(inArray(posOrderItems.status, ["sent", "voided"]), isNull(posOrderItems.bumpedAt), isNotNull(posOrderItems.sentAt)))
    .orderBy(asc(posOrderItems.sentAt));
  const tickets = new Map<string, { id: string; label: string; sentAt: string; items: object[] }>();
  for (const { item, label } of rows) {
    const sentAt = item.sentAt!.toISOString();
    const id = `${item.orderId}@${sentAt}`;
    const ticket = tickets.get(id) ?? { id, label, sentAt, items: [] };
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

router.get("/admin", async (_req, res): Promise<void> => {
  const [taxRateBps, staff, devices, jobs] = await Promise.all([
    storeTaxBps(),
    db.select().from(posStaff).orderBy(asc(posStaff.name)),
    db.select().from(posDevices).orderBy(asc(posDevices.kind), asc(posDevices.name)),
    db.select().from(posPrintJobs).orderBy(desc(posPrintJobs.createdAt)).limit(20),
  ]);
  res.json({
    taxRateBps,
    // Credential hashes never leave the server.
    staff: staff.map(({ id, name, isManager, active }) => ({ id, name, isManager, active })),
    devices,
    jobs,
  });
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
