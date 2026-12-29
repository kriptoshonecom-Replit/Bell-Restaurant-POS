// The online ordering page: its settings, guest profiles and the orders guests place.
import { scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { Router, type IRouter, type Request, type RequestHandler } from "express";
import {
  CancelWebCardCheckoutParams,
  CancelWebCardCheckoutResponse,
  ConfirmWebCardCheckoutParams,
  ConfirmWebCardCheckoutResponse,
  CreateWebCardCheckoutBody,
  CreateWebCardCheckoutResponse,
  CreateWebCardSetupBody,
  CreateWebCardSetupResponse,
  ConfirmWebCardSetupBody,
  ConfirmWebCardSetupResponse,
  GetWebGuestResponse,
  GetWebCardCheckoutParams,
  GetWebCardCheckoutResponse,
  GetWebPaymentMethodsResponse,
  PlaceWebOrderBody,
  RegisterWebGuestBody,
  RemoveWebPaymentMethodParams,
  RemoveWebPaymentMethodResponse,
  SaveWebSettingsBody,
  SetWebDefaultPaymentMethodBody,
  SetWebDefaultPaymentMethodResponse,
  SignInWebGuestBody,
} from "@workspace/api-zod";
import { db, posGuests, posOrderItems, posOrders, posPayments, posStores } from "@workspace/db";
import { audit, randomUUID, Refusal, requireStaff, signValue, staffOf } from "../lib/auth";
import { currentStore } from "../lib/banner";
import { hashWebPassword } from "../lib/credentials";
import { cleanPhone, cleanProfile, ordersOf, type Guest } from "../lib/guests";
import {
  cancelWebCardCheckout,
  confirmWebCardCheckout,
  createWebCardCheckout,
  getWebCardCheckout,
  webCardPaymentsEnabled,
  webOrderLineDrafts,
} from "../lib/web-card-checkouts";
import {
  confirmWebCardSetup,
  createWebCardSetup,
  getWebSavedCards,
  removeWebPaymentMethod,
  setWebDefaultPaymentMethod,
} from "../lib/web-saved-cards";
import { storeMenu } from "../lib/menu";
import { activeStatuses, loadOrder } from "../lib/orders";
import { webPickupStatus } from "../lib/web-order-status";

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
    res.json({ ...settings, cardPaymentsEnabled: false, name: store.name, address: "", phone: "", headline: "", about: "", hours: "", items: [] });
    return;
  }
  const setup = await storeMenu();
  const menus = new Set(setup.menus.filter((menu) => menu.active).map((menu) => menu.id));
  const categories = new Map(setup.categories.filter((category) => menus.has(category.menuId)).map((category) => [category.id, category.name]));
  res.json({
    ...settings,
    cardPaymentsEnabled: await webCardPaymentsEnabled(),
    name: store.name,
    address: store.address,
    phone: store.phone,
    items: setup.items.filter((item) => item.available && categories.has(item.categoryId!)).map((item) => ({
      id: item.id, name: item.name, description: item.description, priceCents: item.priceCents, category: categories.get(item.categoryId!)!, modifierGroups: item.modifierGroups,
    })),
  });
});

const tokenFor = (guest: Guest) => {
  const payload = `${guest.id}.${Date.now() + SESSION_MS}.${guest.webSessionVersion}`;
  return `${payload}.${signValue(`web:${payload}`)}`;
};

async function signedInGuest(req: Request, requirePublished = true): Promise<Guest> {
  const store = await currentStore();
  if (requirePublished && !store.web.published) throw new Refusal("Online ordering is not open.", 404);
  const parts = (req.headers.authorization?.replace(/^Bearer /, "") ?? "").split(".");
  const legacy = parts.length === 3;
  const [id, expires, version, signature] = legacy
    ? [parts[0], parts[1], "0", parts[2]]
    : [parts[0], parts[1], parts[2], parts[3]];
  const payload = legacy ? `${id}.${expires}` : `${id}.${expires}.${version}`;
  const expected = Buffer.from(signValue(`web:${payload}`));
  const given = Buffer.from(signature ?? "");
  const signed = (legacy || parts.length === 4) && given.length === expected.length && timingSafeEqual(given, expected) && Number(expires) > Date.now();
  const [guest] = signed ? await db.select().from(posGuests).where(and(eq(posGuests.id, id), eq(posGuests.storeId, store.id), isNotNull(posGuests.passwordHash))) : [];
  const versionMatches = guest && (legacy ? guest.webSessionVersion === 0 : Number(version) === guest.webSessionVersion);
  if (!guest || !versionMatches) throw new Refusal("Sign in again.", 401);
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
  const passwordHash = await hashWebPassword(body.password);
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
  const guest = await signedInGuest(req, false);
  const [orders, payments] = await Promise.all([
    ordersOf([guest.id], { limit: 10, includeActiveWeb: true }),
    db.select({
      orderId: posOrders.id,
      createdAt: posPayments.createdAt,
      amountCents: posPayments.amountCents,
      tipCents: posPayments.tipCents,
      tenderType: posPayments.tenderType,
      status: posPayments.status,
      held: posPayments.held,
    })
      .from(posPayments)
      .innerJoin(posOrders, eq(posPayments.orderId, posOrders.id))
      .where(eq(posOrders.guestId, guest.id))
      .orderBy(desc(posPayments.createdAt))
      .limit(20),
  ]);
  res.json(GetWebGuestResponse.parse({
    name: guest.name, phone: guest.phone, email: guest.email, birthDate: guest.birthDate,
    orders: orders.map(({ order, lines, summary, totalCents }) => {
      const pickupStatus = webPickupStatus(order, lines);
      const status = pickupStatus === "ready" ? "Ready for pickup"
        : pickupStatus === "picked_up" ? "Picked up"
        : pickupStatus === "payment_pending" ? "Payment pending"
        : pickupStatus === "received" ? "Received"
        : pickupStatus === "preparing" ? "Being prepared"
        : pickupStatus === "complete" ? "Complete"
        : order.status === "payment_pending" ? "Payment pending"
        : order.status === "open" ? "Received"
        : order.status === "sent" ? "Being prepared"
        : "Complete";
      return {
        number: numberOf(order.id), at: order.openedAt.toISOString(), summary, totalCents, status, pickupStatus,
      };
    }),
    payments: payments.map((payment) => ({
      number: numberOf(payment.orderId),
      at: payment.createdAt.toISOString(),
      amountCents: payment.amountCents,
      tipCents: payment.tipCents,
      method: payment.tenderType === "card" ? "Card" : payment.tenderType === "cash" ? "Cash" : "Payment",
      status: payment.held ? "Authorized"
        : payment.status === "approved" ? "Paid"
        : payment.status === "refunded" ? "Refunded"
        : payment.status === "voided" ? "Voided"
        : payment.status === "expired" ? "Expired"
        : payment.status,
    })),
  }));
});

router.get("/web/me/payment-methods", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  res.json(GetWebPaymentMethodsResponse.parse(await getWebSavedCards(guest)));
});

router.post("/web/me/payment-methods/setup", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const body = valid(CreateWebCardSetupBody.safeParse(req.body));
  res.json(CreateWebCardSetupResponse.parse(await createWebCardSetup(guest, body)));
});

router.post("/web/me/payment-methods/setup/confirm", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const body = valid(ConfirmWebCardSetupBody.safeParse(req.body));
  res.json(ConfirmWebCardSetupResponse.parse(await confirmWebCardSetup(guest, body.setupIntentId)));
});

router.put("/web/me/payment-methods/default", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const body = valid(SetWebDefaultPaymentMethodBody.safeParse(req.body));
  res.json(SetWebDefaultPaymentMethodResponse.parse(await setWebDefaultPaymentMethod(guest, body.paymentMethodId)));
});

router.delete("/web/me/payment-methods/:paymentMethodId", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const params = valid(RemoveWebPaymentMethodParams.safeParse(req.params));
  res.json(RemoveWebPaymentMethodResponse.parse(await removeWebPaymentMethod(guest, params.paymentMethodId)));
});

router.post("/web/orders", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req);
  const body = valid(PlaceWebOrderBody.safeParse(req.body));
  const orderId = `order-${randomUUID()}`;
  const drafts = await webOrderLineDrafts(body.items);
  // The order waits unsent in Quick Orders until a server checks it and sends it.
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${guest.id}))`);
    const waiting = await tx.select().from(posOrders).where(and(eq(posOrders.guestId, guest.id), eq(posOrders.source, "web"), inArray(posOrders.status, [...activeStatuses, "payment_pending"])));
    if (waiting.length >= 3) throw new Refusal("You already have three orders waiting. Please call the store.");
    await tx.insert(posOrders).values({ id: orderId, mode: "takeaway", label: `Takeaway · ${guest.name}`, guestCount: 1, source: "web", guestId: guest.id, guestName: guest.name });
    await tx.insert(posOrderItems).values(drafts.map((line) => ({ ...line, id: `line-${randomUUID()}`, orderId })));
  });
  const { dto } = await loadOrder(orderId);
  res.json({ number: numberOf(orderId), totalCents: dto.totalCents, pickupMinutes: settingsOf(await currentStore()).pickupMinutes });
});

router.post("/web/card-checkouts", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const body = valid(CreateWebCardCheckoutBody.safeParse(req.body));
  const result = await createWebCardCheckout(guest, body);
  res.json(CreateWebCardCheckoutResponse.parse(result));
});

router.get("/web/card-checkouts/:orderId", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const params = valid(GetWebCardCheckoutParams.safeParse(req.params));
  const result = await getWebCardCheckout(guest, params.orderId);
  res.json(GetWebCardCheckoutResponse.parse(result));
});

router.post("/web/card-checkouts/:orderId/confirm", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const params = valid(ConfirmWebCardCheckoutParams.safeParse(req.params));
  const result = await confirmWebCardCheckout(guest, params.orderId);
  res.json(ConfirmWebCardCheckoutResponse.parse(result));
});

router.post("/web/card-checkouts/:orderId/cancel", async (req, res): Promise<void> => {
  const guest = await signedInGuest(req, false);
  const params = valid(CancelWebCardCheckoutParams.safeParse(req.params));
  const result = await cancelWebCardCheckout(guest, params.orderId);
  res.json(CancelWebCardCheckoutResponse.parse(result));
});

export default router;
