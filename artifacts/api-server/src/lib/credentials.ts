import { randomBytes, scrypt } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, sql } from "drizzle-orm";
import { db, posGuests, posStaff } from "@workspace/db";
import { credentialHash, Refusal } from "./auth";

const scryptAsync = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export async function hashWebPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("base64url");
  return `${salt}.${(await scryptAsync(password, salt, 32)).toString("base64url")}`;
}

export async function resetGuestWebPassword(guestId: string, storeId: string, password: string): Promise<void> {
  const passwordHash = await hashWebPassword(password);
  const [guest] = await db.update(posGuests)
    .set({ passwordHash, webSessionVersion: sql`${posGuests.webSessionVersion} + 1` })
    .where(and(eq(posGuests.id, guestId), eq(posGuests.storeId, storeId)))
    .returning({ id: posGuests.id });
  if (!guest) throw new Refusal("Guest not found.", 404);
}

function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as { code?: string; cause?: { code?: string } };
  return (candidate.cause?.code ?? candidate.code) === "23505";
}

export async function resetStaffPin(staffId: string, pin: string): Promise<void> {
  try {
    const [staff] = await db.update(posStaff)
      .set({ pinHash: credentialHash(pin) })
      .where(eq(posStaff.id, staffId))
      .returning({ id: posStaff.id });
    if (!staff) throw new Refusal("Staff member not found.", 404);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    if (isUniqueViolation(error)) throw new Refusal("That PIN is already in use.", 409);
    throw error;
  }
}
