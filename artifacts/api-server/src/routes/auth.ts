import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import { ChangeRoleBody, ClockInBody, ClockOutBody, SignInBody } from "@workspace/api-zod";
import { db, posOrders, posShifts } from "@workspace/db";
import { audit, createToken, findByCode, openShift, randomUUID, Refusal, requireManagerCode, requireStaff, shiftOf, staffOf } from "../lib/auth";
import { ensureDemoData } from "../lib/demo-data";
import { buildReport, saveReport } from "../lib/reports";
import { activeStatuses } from "../lib/orders";

const router: IRouter = Router();
const shiftDto = (shift: { id: string; role: string }) => ({ id: shift.id, role: shift.role });

// The Manager role belongs to manager accounts; approval alone does not grant it.
function requireRoleAllowed(res: Response, role: string): void {
  if (role === "Manager" && !staffOf(res).isManager) throw new Refusal("Only a manager account can use the Manager role.", 403);
}

router.post("/auth/login", async (req, res): Promise<void> => {
  await ensureDemoData();
  const body = SignInBody.safeParse(req.body);
  const staff = body.success ? await findByCode(req, body.data.code) : null;
  if (!staff) throw new Refusal("That PIN or card was not recognized.", 401);
  const shift = await openShift(staff.id);
  res.json({
    token: createToken(staff.id),
    staff: { id: staff.id, name: staff.name, isManager: staff.isManager },
    shift: shift ? shiftDto(shift) : null,
  });
});

router.post("/shifts/clock-in", requireStaff, async (req, res): Promise<void> => {
  const body = ClockInBody.safeParse(req.body);
  if (!body.success) throw new Refusal("Choose a role.", 400);
  requireRoleAllowed(res, body.data.role);
  const staffId = staffOf(res).id;
  let shift = await openShift(staffId);
  if (!shift) {
    // The lock stops two people clocking in together from getting the same color.
    [shift] = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('bell-shift-color'))`);
      const used = new Set((await tx.select().from(posShifts).where(isNull(posShifts.closedAt))).map((entry) => entry.color));
      let color = 0;
      while (used.has(color)) color += 1;
      return tx.insert(posShifts).values({ id: `shift-${randomUUID()}`, staffId, role: body.data.role, color }).returning();
    });
  }
  res.json(shiftDto(shift));
});

router.post("/shifts/role", requireStaff, async (req, res): Promise<void> => {
  const body = ChangeRoleBody.safeParse(req.body);
  if (!body.success) throw new Refusal("Choose a role and get manager approval.", 400);
  requireRoleAllowed(res, body.data.role);
  const manager = await requireManagerCode(req, body.data.managerCode);
  const current = await shiftOf(res);
  const [shift] = await db.update(posShifts).set({ role: body.data.role }).where(eq(posShifts.id, current.id)).returning();
  await audit(manager.id, "role-change", shift.id, `${current.role} to ${shift.role}`);
  res.json(shiftDto(shift));
});

router.post("/shifts/clock-out", requireStaff, async (req, res): Promise<void> => {
  const body = ClockOutBody.safeParse(req.body);
  if (!body.success) throw new Refusal("Manager approval is required.", 400);
  const manager = await requireManagerCode(req, body.data.managerCode);
  const staffId = staffOf(res).id;
  const open = await db
    .select()
    .from(posOrders)
    .where(and(eq(posOrders.ownerStaffId, staffId), eq(posOrders.mode, "table"), inArray(posOrders.status, activeStatuses)));
  if (open.length) throw new Refusal(`Close or transfer your open tables first: ${open.map((order) => order.label).join(", ")}.`);
  const shift = await shiftOf(res);
  const to = new Date();
  const data = await buildReport({ from: shift.openedAt, to, staffId, shiftId: shift.id, generatedBy: manager.name });
  data.notes.unshift(`Shift as ${shift.role}: ${Math.floor((to.getTime() - shift.openedAt.getTime()) / 60_000)} minutes.`);
  await db.update(posShifts).set({ closedAt: to }).where(and(eq(posShifts.staffId, staffId), isNull(posShifts.closedAt)));
  await audit(manager.id, "clock-out", staffId);
  res.json(await saveReport(`report-${shift.id}`, `Shift ${staffOf(res).name} ${to.toISOString().slice(0, 10)}`, data));
});

export default router;
