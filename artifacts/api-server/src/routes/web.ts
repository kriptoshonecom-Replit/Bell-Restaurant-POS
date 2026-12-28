// The online ordering page: its settings, guest profiles and the orders guests place.
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Request, type RequestHandler } from "express";
import { PlaceWebOrderBody, RegisterWebGuestBody, SaveWebSettingsBody, SignInWebGuestBody } from "@workspace/api-zod";
import { db, posGuests, posOrderItems, posOrders, posProductGroups, posStores } from "@workspace/db";
import { audit, randomUUID, Refusal, requireStaff, signValue, staffOf } from "../lib/auth";
import { currentStore } from "../lib/banner";
import { cleanPhone, cleanProfile, ordersOf, type Guest } from "../lib/guests";
import { storeMenu } from "../lib/menu";
import { activeStatuses, loadOrder } from "../lib/orders";
import { chooseModifiers } from "./pos";

const router: IRouter = Router();
const hashWith = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;
const SESSION_MS = 12 * 60 * 60 * 1000;

const valid = <T>(result: { success: boolean; data?: T }): T => {
  if (!result.success) throw new Refusal("Check the details and try again.", 400);
  return result.data as T;
};

const settingsOf = (store: typeof posStores.$inferSelect) => ({
  published: store.web.published ?? false,
  headline: store.web.headline ?? "",
  about: store.web.about ?? "",
  hours: store.web.hours ?? "",
  pickupMinutes: store.web.pickupMinutes ?? 20,
});

const manager: RequestHandler = (req, res, next) => {
  void requireStaff(req, res, () => {
    if (!staffOf(res).isManager) {
      res.status(403).json({ error: "Manager account required." });
      return;
    }
    next();
  });
};

router.get("/admin/web", manager, async (_req, res): Promise<void> => {
  res.json(settingsOf(await currentStore()));
});

router.put("/admin/web", manager, async (req, res): Promise<void> => {
  const body = valid(SaveWebSettingsBody.safeParse(req.body));
  const store = await currentStore();
  const web = { published: body.published, headline: body.headline.trim(), about: body.about.trim(), hours: body.hours.trim(), pickupMinutes: body.pickupMinutes };
  await db.update(posStores).set({ web }).where(eq(posStores.id, store.id));
  await audit(staffOf(res).id, "web-page", store.id, web.published ? "published" : "off");
  res.json({ message: web.published ? "Saved. The ordering page is live." : "Saved. The ordering page is off." });
});

// Everything below is open to the public.

/** A simple limit per address, so passwords cannot be guessed or profiles mass-made. */
const tries = new Map<string, { count: number; until: number }>();
function limit(key: string, most: number, minutes: number) {
  const entry = tries.get(key);
  if (!entry || Date.now() >= entry.until) {
    tries.set(key, { count: 1, until: Date.now() + minutes * 60_000 });
    return;
  }
  if (++entry.count > most) throw new Refusal("Too many tries. Please wait a while and try again.", 429);
}

const published = async () => {
  const store = await currentStore();
  if (!store.web.published) throw new Refusal("Online ordering is not open.", 404);
  return store;
};

router.get("/web/store", async (_req, res): Promise<void> => {
  const store = await currentStore();
  const settings = settingsOf(store);
  if (!settings.published) {
    res.json({ ...settings, name: store.name, address: "", phone: "", headline: "", about: "", hours: "", items: [] });
    return;
  }
  const setup = await storeMenu();
  const menus = new Set(setup.menus.filter((menu) => menu.active).map((menu) => menu.id));
  const categories = new Map(setup.categories.filter((category) => menus.has(category.menuId)).map((category) => [category.id, category.name]));
  res.json({
    ...settings,
    name: store.name,
    address: store.address,
    phone: store.phone,
    items: setup.items.filter((item) => item.available && categories.has(item.categoryId!)).map((item) => ({
      id: item.id, name: item.name, description: item.description, priceCents: item.priceCents, category: categories.get(item.categoryId!)!, modifierGroups: item.modifierGroups,
    })),
  });
});

const tokenFor = (guest: Guest) => {
  const payload = `${guest.id}.${Date.now() + SESSION_MS}`;
  return `${payload}.${signValue(`web:${payload}`)}`;
};

async function signedInGuest(req: Request): Promise<Guest> {
  const store = await published();
  const [id, expires, signature] = (req.headers.authorization?.replace(/^Bearer /, "") ?? "").split(".");
  const expected = Buffer.from(signValue(`web:${id}.${expires}`));
  const given = Buffer.from(signature ?? "");
  const ok = given.length === expected.length && timingSafeEqual(given, expected) && Number(expires) > Date.now();
  const [guest] = ok ? await db.select().from(posGuests).where(and(eq(posGuests.id, id), eq(posGuests.storeId, store.id), isNotNull(posGuests.passwordHash))) : [];
  if (!guest) throw new Refusal("Sign in again.", 401);
  return guest;
}

const profileWith = async (storeId: string, phone: string) =>
  (await db.select().from(posGuests).where(and(eq(posGuests.storeId, storeId), eq(posGuests.phone, phone), isNotNull(posGuests.passwordHash))))[0];

router.post("/web/register", async (req, res): Promise<void> => {
  const store = await published();
  const body = valid(RegisterWebGuestBody.safeParse(req.body));
  limit(`register:${req.ip}`, 10, 60);
  const profile = cleanProfile(body);
  if (!profile.email) throw new Refusal("Enter your email address.", 400);
  if (await profileWith(store.id, profile.phone)) throw new Refusal("There is already a profile with that phone number. Sign in instead.");
  const salt = randomBytes(16).toString("base64url");
  const passwordHash = `${salt}.${(await hashWith(body.password, salt, 32)).toString("base64url")}`;
  // Always a new record: the number is not verified, so records staff made stay private.
  const [guest] = await db.insert(posGuests).values({ id: `guest-${randomUUID()}`, storeId: store.id, ...profile, passwordHash }).onConflictDoNothing().returning();
  if (!guest) throw new Refusal("There is already a profile with that phone number. Sign in instead.");
  res.json({ token: tokenFor(guest) });
});

router.post("/web/sign-in", async (req, res): Promise<void> => {
  const store = await published();
  const body = valid(SignInWebGuestBody.safeParse(req.body));
  const phone = cleanPhone(body.phone);
  limit(`sign-in:${req.ip}`, 30, 15);
  limit(`sign-in:${phone}`, 8, 15);
  const guest = await profileWith(store.id, phone);
  const [salt, hash] = guest?.passwordHash?.split(".") ?? [];
  const given = await hashWith(body.password, salt ?? "none", 32);
  if (!hash || !timingSafeEqual(given, Buffer.from(hash, "base64url"))) throw new Refusal("That phone number and password do not match.", 403);
  tries.delete(`sign-in:${phone}`);
  res.json({ token: tokenFor(guest) });
});

const numberOf = (orderId: string) => orderId.slice(-4).toUpperCase();

router.get("/web/me", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req);
  const orders = await ordersOf([guest.id]);
  res.json({
    name: guest.name, phone: guest.phone, email: guest.email, birthDate: guest.birthDate,
    orders: orders.slice(0, 10).map(({ order, summary, totalCents }) => ({
      number: numberOf(order.id), at: order.openedAt.toISOString(), summary, totalCents,
      status: order.status === "open" ? "Received" : order.status === "sent" ? "Being prepared" : "Complete",
    })),
  });
});

router.post("/web/orders", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req);
  const body = valid(PlaceWebOrderBody.safeParse(req.body));
  const setup = await storeMenu();
  const groups = await db.select().from(posProductGroups);
  const activeMenus = new Set(setup.menus.filter((menu) => menu.active).map((menu) => menu.id));
  const onSale = new Set(setup.categories.filter((category) => activeMenus.has(category.menuId)).map((category) => category.id));
  const orderId = `order-${randomUUID()}`;
  const lines = body.items.map((line) => {
    const item = setup.items.find((entry) => entry.id === line.menuItemId && entry.available && onSale.has(entry.categoryId!));
    if (!item) throw new Refusal("Something in your order is no longer available. Reload the page.");
    const selections = chooseModifiers(item.modifierGroups, line.modifierOptionIds, false);
    return {
      id: `line-${randomUUID()}`, orderId, menuItemId: item.id, name: item.name, station: item.station,
      taxRateBps: groups.find((group) => group.id === item.groupId)?.taxRateBps ?? null,
      seatNumber: 1, quantity: line.quantity, unitPriceCents: item.priceCents,
      modifierPriceCents: selections.reduce((sum, selection) => sum + selection.priceCents, 0),
      modifierSelections: selections, notes: line.notes?.trim() ?? "",
    };
  });
  // The order waits unsent in Quick Orders until a server checks it and sends it.
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${guest.id}))`);
    const waiting = await tx.select().from(posOrders).where(and(eq(posOrders.guestId, guest.id), eq(posOrders.source, "web"), inArray(posOrders.status, activeStatuses)));
    if (waiting.length >= 3) throw new Refusal("You already have three orders waiting. Please call the store.");
    await tx.insert(posOrders).values({ id: orderId, mode: "takeaway", label: `Takeaway · ${guest.name}`, guestCount: 1, source: "web", guestId: guest.id, guestName: guest.name });
    await tx.insert(posOrderItems).values(lines);
  });
  const { dto } = await loadOrder(orderId);
  res.json({ number: numberOf(orderId), totalCents: dto.totalCents, pickupMinutes: settingsOf(await currentStore()).pickupMinutes });
});

export default router;
