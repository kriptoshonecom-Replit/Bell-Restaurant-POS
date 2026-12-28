import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { db, posAudit, posShifts, posStaff } from "@workspace/db";

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is required for staff sign-in");
  return value;
}
const sign = (value: string) => createHmac("sha256", secret()).update(value).digest("base64url");
export const credentialHash = (code: string) => sign(`credential:${code.trim().toUpperCase()}`);

const SESSION_MS = 12 * 60 * 60 * 1000;
export function createToken(staffId: string): string {
  const payload = `${staffId}.${Date.now() + SESSION_MS}`;
  return `${payload}.${sign(`session:${payload}`)}`;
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

export const requireStaff: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
  const [staffId, expires, signature] = (req.headers.authorization?.replace(/^Bearer /, "") ?? "").split(".");
  const expected = Buffer.from(sign(`session:${staffId}.${expires}`));
  const given = Buffer.from(signature ?? "");
  const valid = given.length === expected.length && timingSafeEqual(given, expected) && Number(expires) > Date.now();
  const [staff] = valid ? await db.select().from(posStaff).where(eq(posStaff.id, staffId)) : [];
  if (!staff?.active) {
    res.status(401).json({ error: "Sign in again." });
    return;
  }
  res.locals.staff = staff;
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
