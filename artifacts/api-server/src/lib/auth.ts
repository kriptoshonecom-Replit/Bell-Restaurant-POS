import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { db, posAudit, posShifts, posStaff } from "@workspace/db";
import { roleAllows } from "./roles";

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required for staff sign-in");
  return value;
}
const sign = (value: string) => createHmac("sha256", secret()).update(value).digest("base64url");
export const signValue = sign;
export const credentialHash = (code: string) => sign(`credential:${code.trim().toUpperCase()}`);

const SESSION_MS = 12 * 60 * 60 * 1000;
export function createToken(staffId: string): string {
  const payload = `${staffId}.${Date.now() + SESSION_MS}`;
  return `${payload}.${sign(`session:${payload}`)}`;
}

// The Bell administrator sets businesses up. This is not a staff account: the password
// is the BELL_ADMIN_PIN secret, so a business manager cannot create or change it.
const ADMIN_MS = 2 * 60 * 60 * 1000;
const adminPin = () => {
  const pin = process.env.BELL_ADMIN_PIN?.trim();
  return pin && /^[0-9]{8,32}$/.test(pin) ? pin : null;
};
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
// The password is part of the signature, so changing it ends every admin session.
const adminSignature = (expires: string, pin: string) => sign(`admin:${expires}:${pin}`);

const adminMisses = new Map<string, { count: number; until: number }>();
export function adminSignIn(req: Request, code: string): string {
  const pin = adminPin();
  if (!pin) throw new Refusal("The administrator password is not set up. Add BELL_ADMIN_PIN (8 to 32 digits) in Secrets.");
  const key = req.ip ?? "unknown";
  const entry = adminMisses.get(key);
  if (entry && Date.now() >= entry.until) adminMisses.delete(key);
  else if (entry && entry.count >= 5) throw new Refusal("Too many wrong passwords. Wait 15 minutes.", 429);
  if (!same(sign(`admin-code:${code}`), sign(`admin-code:${pin}`))) {
    adminMisses.set(key, { count: (adminMisses.get(key)?.count ?? 0) + 1, until: Date.now() + 15 * 60_000 });
    throw new Refusal("That password is not correct.", 403);
  }
  adminMisses.delete(key);
  const expires = String(Date.now() + ADMIN_MS);
  return `bell-admin.${expires}.${adminSignature(expires, pin)}`;
}

export function isAdmin(req: Request): boolean {
  const [subject, expires, signature] = (req.headers.authorization?.replace(/^Bearer /, "") ?? "").split(".");
  const pin = adminPin();
  return Boolean(pin) && subject === "bell-admin" && Number(expires) > Date.now() && same(signature ?? "", adminSignature(expires, pin!));
}

export type Staff = typeof posStaff.$inferSelect;
export type Shift = typeof posShifts.$inferSelect;

/** An error whose message is safe to show on the terminal. */
export class Refusal extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

// Short PINs need a limit on guessing: eight misses pauses that address for a minute.
const misses = new Map<string, { count: number; until: number }>();
export async function findByCode(req: Request, code: string): Promise<Staff | null> {
  const key = req.ip ?? "unknown";
  const entry = misses.get(key);
  if (entry && entry.count >= 8) {
    if (Date.now() < entry.until) throw new Refusal("Too many wrong codes. Wait one minute.", 429);
    misses.delete(key);
  }
  const hash = credentialHash(code);
  const staff = (await db.select().from(posStaff).where(eq(posStaff.active, true))).find(
    (row) => row.pinHash === hash || row.cardHash === hash,
  );
  if (!staff) {
    misses.set(key, { count: (misses.get(key)?.count ?? 0) + 1, until: Date.now() + 60_000 });
    return null;
  }
  misses.delete(key);
  return staff;
}

export async function requireManagerCode(req: Request, code: string): Promise<Staff> {
  const manager = await findByCode(req, code);
  if (!manager?.isManager) throw new Refusal("Manager PIN or card was not recognized.", 403);
  return manager;
}

export async function openShift(staffId: string): Promise<Shift | null> {
  const [shift] = await db
    .select()
    .from(posShifts)
    .where(and(eq(posShifts.staffId, staffId), isNull(posShifts.closedAt)))
    .limit(1);
  return shift ?? null;
}

const signedIn = (allowed: (staff: Staff) => boolean | Promise<boolean>, refusal: string): RequestHandler => async (req: Request, res: Response, next: NextFunction) => {
  const [staffId, expires, signature] = (req.headers.authorization?.replace(/^Bearer /, "") ?? "").split(".");
  const expected = Buffer.from(sign(`session:${staffId}.${expires}`));
  const given = Buffer.from(signature ?? "");
  const valid = given.length === expected.length && timingSafeEqual(given, expected) && Number(expires) > Date.now();
  const [staff] = valid ? await db.select().from(posStaff).where(eq(posStaff.id, staffId)) : [];
  if (!staff?.active) {
    res.status(401).json({ error: "Sign in again." });
    return;
  }
  if (!await allowed(staff)) {
    res.status(403).json({ error: refusal });
    return;
  }
  res.locals.staff = staff;
  next();
};

/** Terminal and back-office actions: everyone except Kitchen Expediters. */
export const requireStaff = signedIn((staff) => !staff.isKitchen, "Kitchen Expediters can only use the kitchen display.");
/** The kitchen display: Kitchen Expediters, managers, and staff assigned a KDS-enabled role. */
export const requireKitchen = signedIn(async (staff) => staff.isKitchen || staff.isManager || (
  await Promise.all(staff.roleNames.map((role) => roleAllows(role, false, "kds")))
).some(Boolean), "Your account does not have kitchen display access.");

export const requireRolePermission = (permission: Parameters<typeof roleAllows>[2]): RequestHandler => async (_req, res, next) => {
  const staff = staffOf(res);
  const shift = await openShift(staff.id);
  if (!shift) throw new Refusal("You are clocked out. Sign in again.", 401);
  if (!await roleAllows(shift.role, staff.isManager, permission)) {
    throw new Refusal(`Your ${shift.role} role does not allow this action.`, 403);
  }
  next();
};

export const requireManagerTools: RequestHandler = async (_req, res, next) => {
  const staff = staffOf(res);
  if (!staff.isManager) {
    res.status(403).json({ error: "Manager account required." });
    return;
  }
  const shift = await openShift(staff.id);
  if (!shift || !await roleAllows(shift.role, true, "manager_tools")) {
    res.status(403).json({ error: "Your current role does not allow manager tools." });
    return;
  }
  next();
};

export const staffOf = (res: Response) => res.locals.staff as Staff;

export async function shiftOf(res: Response): Promise<Shift> {
  const shift = await openShift(staffOf(res).id);
  // 401 sends the terminal back to sign-in, for example after end of day.
  if (!shift) throw new Refusal("You are clocked out. Sign in again.", 401);
  return shift;
}

export async function audit(actorId: string, action: string, objectId: string, detail = ""): Promise<void> {
  await db.insert(posAudit).values({ id: `audit-${randomUUID()}`, actorId, action, objectId, detail });
}

export { randomUUID };
