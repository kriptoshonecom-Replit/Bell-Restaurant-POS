import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Response } from "express";
import { ChangeRoleBody, ClockInBody, ClockOutBody, SignInBody } from "@workspace/api-zod";
import { db, posOrders, posShifts } from "@workspace/db";
import { audit, createToken, findByCode, openShift, randomUUID, Refusal, requireManagerCode, requireStaff, shiftOf, staffOf } from "../lib/auth";
import { ensureDemoData } from "../lib/demo-data";
import { closeShift } from "../lib/reports";
import { activeStatuses } from "../lib/orders";
import { ensureRoleCatalog, listRoles, roleAllows, roleNamesExist, roleSummaries } from "../lib/roles";

const router: IRouter = Router();
const shiftDto = (shift: { id: string; role: string }) => ({ id: shift.id, role: shift.role });

// The Manager role belongs to manager accounts; approval alone does not grant it.
async function requireRoleAllowed(res: Response, role: string): Promise<void> {
  const staff = staffOf(res);
  if (role === "Manager") {
    if (!staff.isManager) throw new Refusal("Only a manager account can use the Manager role.", 403);
    return;
  }
  if (!staff.roleNames.includes(role) || !await roleNamesExist([role])) {
    throw new Refusal("That role is not assigned to this employee.", 403);
  }
  if (!await roleAllows(role, staff.isManager, "pos")) {
    throw new Refusal("That role does not allow POS access.", 403);
  }
}

router.post("/auth/login", async (req, res): Promise<void> => {
  await ensureDemoData();
  await ensureRoleCatalog();
  const body = SignInBody.safeParse(req.body);
  const staff = body.success ? await findByCode(req, body.data.code) : null;
  if (!staff) throw new Refusal("That PIN or card was not recognized.", 401);
  const shift = await openShift(staff.id);
  const roles = staff.isManager
    ? await roleSummaries((await listRoles()).map((role) => role.name))
    : await roleSummaries(staff.roleNames);
  res.json({
    token: createToken(staff.id),
    staff: { id: staff.id, name: staff.name, isManager: staff.isManager, isKitchen: staff.isKitchen, roles },
    shift: shift ? shiftDto(shift) : null,
  });
});

router.post("/shifts/clock-in", requireStaff, async (req, res): Promise<void> => {
  const body = ClockInBody.safeParse(req.body);
  if (!body.success) throw new Refusal("Choose a role.", 400);
  await requireRoleAllowed(res, body.data.role);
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
  await requireRoleAllowed(res, body.data.role);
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
  const statement = await closeShift(await shiftOf(res), manager.name);
  await audit(manager.id, "clock-out", staffId);
  res.json(statement);
});

export default router;
