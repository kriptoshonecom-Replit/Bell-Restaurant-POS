// Guest lookup for phone orders, and guest records for managers and the Bell administrator.
import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter, type RequestHandler } from "express";
import { ResetGuestPasswordBody, SavePhoneGuestBody, UpdateGuestBody } from "@workspace/api-zod";
import { db, posGuests, posOrders, posStores } from "@workspace/db";
import { audit, isAdmin, randomUUID, Refusal, requireStaff, shiftOf, staffOf } from "../lib/auth";
import { currentStore } from "../lib/banner";
import { resetGuestWebPassword } from "../lib/credentials";
import { cleanPhone, cleanProfile, guestDetail, guestDto, isVisit, ordersOf, storeGuest } from "../lib/guests";

const router: IRouter = Router();

const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};

// Staff on shift take phone orders (the /pos guard in pos.ts has already run).
router.get("/pos/guests/lookup", async (req, res): Promise<void> => {
  const phone = cleanPhone(String(req.query.phone ?? ""));
  const store = await currentStore();
  const matches = await db.select().from(posGuests).where(and(eq(posGuests.storeId, store.id), eq(posGuests.phone, phone))).orderBy(asc(posGuests.createdAt));
  // The record staff keep comes first; history covers every record with the number.
  const guest = matches.find((entry) => !entry.passwordHash) ?? matches[0];
  res.json({ guest: guest ? await guestDetail(guest, matches.map((entry) => entry.id)) : null });
});

router.post("/pos/guests", async (req, res): Promise<void> => {
  await shiftOf(res);
  const body = valid(SavePhoneGuestBody.safeParse(req.body));
  const profile = cleanProfile(body);
  const store = await currentStore();
  if (body.id) {
    await storeGuest(body.id, store.id);
    const [guest] = await db.update(posGuests).set(profile).where(eq(posGuests.id, body.id)).returning().catch(taken);
    res.json(guestDto(guest));
    return;
  }
  const [guest] = await db.insert(posGuests).values({ id: `guest-${randomUUID()}`, storeId: store.id, ...profile }).returning();
  await audit(staffOf(res).id, "guest-add", guest.id, guest.name);
  res.json(guestDto(guest));
});

/** Two online profiles cannot share a number. */
function taken(error: unknown): never {
  const code = (error as { code?: string; cause?: { code?: string } }).cause?.code ?? (error as { code?: string }).code;
  if (code === "23505") throw new Refusal("Another online profile already uses that phone number.");
  throw error;
}

// A business manager sees the guests of this store; the Bell administrator may name any store.
const manage: RequestHandler = async (req, res, next) => {
  if (isAdmin(req)) {
    res.locals.actor = "bell-admin";
    const wanted = req.header("x-bell-store");
    const [store] = wanted ? await db.select().from(posStores).where(eq(posStores.id, wanted)) : [await currentStore()];
    if (!store) {
      res.status(404).json({ error: "Store not found." });
      return;
    }
    res.locals.storeId = store.id;
    next();
    return;
  }
  void requireStaff(req, res, async () => {
    if (!staffOf(res).isManager) {
      res.status(403).json({ error: "Manager account required." });
      return;
    }
    res.locals.actor = staffOf(res).id;
    res.locals.storeId = (await currentStore()).id;
    next();
  });
};
router.use("/admin/guests", manage);

router.get("/admin/guests", async (req, res): Promise<void> => {
  const guests = await db.select().from(posGuests).where(eq(posGuests.storeId, res.locals.storeId)).orderBy(asc(posGuests.name));
  const term = String(req.query.search ?? "").trim().toLowerCase();
  const digits = term.replace(/\D/g, "");
  const found = guests.filter((guest) => !term || `${guest.name} ${guest.email}`.toLowerCase().includes(term) || (digits.length > 2 && guest.phone.includes(digits)));
  const shown = found.slice(0, 200);
  const orders = (await ordersOf(shown.map((guest) => guest.id))).filter(isVisit);
  res.json({
    total: found.length,
    guests: shown.map((guest) => {
      const visits = orders.filter((entry) => entry.order.guestId === guest.id);
      return { ...guestDto(guest), online: Boolean(guest.passwordHash), visitCount: visits.length, lastVisit: visits[0]?.order.openedAt.toISOString() ?? null };
    }),
  });
});

router.get("/admin/guests/:guestId", async (req, res): Promise<void> => {
  res.json(await guestDetail(await storeGuest(String(req.params.guestId), res.locals.storeId)));
});

router.put("/admin/guests/:guestId", async (req, res): Promise<void> => {
  const body = valid(UpdateGuestBody.safeParse(req.body));
  const guest = await storeGuest(String(req.params.guestId), res.locals.storeId);
  const profile = cleanProfile(body);
  await db.update(posGuests).set({ ...profile, notes: body.notes.trim() }).where(eq(posGuests.id, guest.id)).catch(taken);
  await audit(res.locals.actor, "guest-edit", guest.id, profile.name);
  res.json({ message: `${profile.name} saved.` });
});

router.put("/admin/guests/:guestId/password", async (req, res): Promise<void> => {
  const body = valid(ResetGuestPasswordBody.safeParse(req.body));
  const guest = await storeGuest(String(req.params.guestId), res.locals.storeId);
  await resetGuestWebPassword(guest.id, res.locals.storeId, body.password);
  await audit(res.locals.actor, "guest-password-reset", guest.id);
  res.json({ message: "WEB password updated." });
});

// Removes the record and the guest's name from past orders; the sales themselves stay.
router.delete("/admin/guests/:guestId", async (req, res): Promise<void> => {
  const guest = await storeGuest(String(req.params.guestId), res.locals.storeId);
  await db.transaction(async (tx) => {
    await tx.update(posOrders).set({ guestId: null, guestName: null, label: "Takeaway" }).where(eq(posOrders.guestId, guest.id));
    await tx.delete(posGuests).where(eq(posGuests.id, guest.id));
  });
  await audit(res.locals.actor, "guest-delete", guest.id);
  res.json({ message: "Guest deleted." });
});

export default router;
