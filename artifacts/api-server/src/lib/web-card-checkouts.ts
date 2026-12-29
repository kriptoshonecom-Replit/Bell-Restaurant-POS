import { and, eq, inArray, sql } from "drizzle-orm";
import Stripe from "stripe";
import {
  db,
  posGuests,
  posOrderItems,
  posOrders,
  posPayments,
  posProductGroups,
  type PosModifierSelection,
} from "@workspace/db";
import { currentStore } from "./banner";
import { randomUUID, Refusal } from "./auth";
import { chooseModifiers } from "./modifiers";
import { loadOrder, storeTaxBps } from "./orders";
import { failure, testStripe } from "./stripe";
import { providerSecret, stripePublishableKey } from "./providers";
import { storeMenu } from "./menu";
import type { Guest } from "./guests";
import { validateWebPaymentMethod } from "./web-saved-cards";

type WebLineInput = {
  menuItemId: string;
  quantity: number;
  modifierOptionIds: string[];
  notes?: string;
};

type WebLineDraft = {
  menuItemId: string;
  name: string;
  station: string;
  taxRateBps: number | null;
  seatNumber: number;
  quantity: number;
  unitPriceCents: number;
  modifierPriceCents: number;
  modifierSelections: PosModifierSelection[];
  notes: string;
};

const paymentPendingStatus = "payment_pending";
const currency = (process.env.STRIPE_CURRENCY ?? "usd").toLowerCase();

async function stripeConfig() {
  const stripe = await testStripe();
  const publishableKey = await stripePublishableKey();
  if (!stripe || !publishableKey.startsWith("pk_test_")) {
    throw new Refusal("Online card payment is not configured for test mode.", 409);
  }
  if (!/^[a-z]{3}$/.test(currency)) {
    throw new Refusal("Online card payment currency is not configured.", 409);
  }
  return { stripe, publishableKey, currency };
}

export async function webCardPaymentsEnabled(): Promise<boolean> {
  return Boolean(
    (await testStripe()) &&
      (await stripePublishableKey()).startsWith("pk_test_") &&
      /^[a-z]{3}$/.test(currency),
  );
}

export async function webOrderLineDrafts(input: WebLineInput[]): Promise<WebLineDraft[]> {
  const setup = await storeMenu();
  const groups = await db.select().from(posProductGroups);
  const activeMenus = new Set(setup.menus.filter((menu) => menu.active).map((menu) => menu.id));
  const onSale = new Set(setup.categories.filter((category) => activeMenus.has(category.menuId)).map((category) => category.id));
  return input.map((line) => {
    const item = setup.items.find((entry) => entry.id === line.menuItemId && entry.available && onSale.has(entry.categoryId!));
    if (!item) throw new Refusal("Something in your order is no longer available. Reload the page.");
    const selections = chooseModifiers(item.modifierGroups, line.modifierOptionIds, false);
    return {
      menuItemId: item.id,
      name: item.name,
      station: item.station,
      taxRateBps: groups.find((group) => group.id === item.groupId)?.taxRateBps ?? null,
      seatNumber: 1,
      quantity: line.quantity,
      unitPriceCents: item.priceCents,
      modifierPriceCents: selections.reduce((sum, selection) => sum + selection.priceCents, 0),
      modifierSelections: selections,
      notes: line.notes?.trim() ?? "",
    };
  });
}

function orderRows(orderId: string, drafts: WebLineDraft[]) {
  return drafts.map((line) => ({ ...line, id: `line-${randomUUID()}`, orderId }));
}

function sameCart(existing: (typeof posOrderItems.$inferSelect)[], drafts: WebLineDraft[]) {
  const key = (line: { menuItemId: string; quantity: number; modifierSelections: PosModifierSelection[]; notes: string }) =>
    `${line.menuItemId}|${line.quantity}|${line.notes}|${line.modifierSelections.map((choice) => choice.optionId).sort().join(",")}`;
  return existing.map(key).sort().join("\n") === drafts.map(key).sort().join("\n");
}

async function orderForGuest(guest: Guest, orderId: string) {
  const store = await currentStore();
  const [order] = await db.select().from(posOrders).where(and(
    eq(posOrders.id, orderId),
    eq(posOrders.source, "web"),
    eq(posOrders.guestId, guest.id),
  ));
  if (!order || order.guestId !== guest.id || !order.webCheckoutId) throw new Refusal("Card checkout not found.", 404);
  return { order, store };
}

function verifyIntent(intent: Stripe.PaymentIntent, orderId: string, guest: Guest, storeId: string, checkoutId: string | null, amountCents: number) {
  const savedPaymentMethodId = intent.metadata.savedPaymentMethodId;
  const customerId = typeof intent.customer === "string" ? intent.customer : intent.customer?.id ?? null;
  const paymentMethodId = typeof intent.payment_method === "string"
    ? intent.payment_method
    : intent.payment_method?.id ?? null;
  if (
    intent.livemode ||
    intent.metadata.orderId !== orderId ||
    intent.metadata.guestId !== guest.id ||
    intent.metadata.storeId !== storeId ||
    intent.metadata.source !== "web" ||
    intent.metadata.checkoutId !== checkoutId ||
    intent.amount !== amountCents ||
    intent.currency.toLowerCase() !== currency ||
    (savedPaymentMethodId && (
      paymentMethodId !== savedPaymentMethodId ||
      !intent.metadata.customerId ||
      customerId !== intent.metadata.customerId
    ))
  ) {
    throw new Refusal("The card payment does not match this order. Contact the store before retrying.", 409);
  }
}

function checkoutStatus(intent: Stripe.PaymentIntent): "ready" | "processing" | "paid" | "canceled" {
  if (intent.status === "succeeded") return "paid";
  if (intent.status === "processing") return "processing";
  if (intent.status === "canceled") return "canceled";
  return "ready";
}

async function paidPayment(orderId: string) {
  return (await db.select().from(posPayments).where(and(
    eq(posPayments.orderId, orderId),
    eq(posPayments.provider, "stripe"),
    eq(posPayments.status, "approved"),
  )))[0];
}

/**
 * Verifies and reconciles Stripe's test-mode WEB payment events. Browser
 * confirmation remains available, so the webhook and status endpoint share
 * the same finalization and idempotency checks.
 */
export async function handleWebCardStripeWebhook(rawBody: Buffer, signature?: string): Promise<void> {
  const stripe = await testStripe();
  const signingSecret = await providerSecret("stripeWebhookSecret");
  if (!stripe || !signingSecret) {
    throw new Refusal("Stripe test webhook is not configured.", 503);
  }
  if (!signature) throw new Refusal("Stripe signature is required.", 400);

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, signingSecret);
  } catch {
    throw new Refusal("Invalid Stripe webhook signature.", 400);
  }
  if (event.livemode) throw new Refusal("Only Stripe test-mode events are accepted.", 400);

  // Failures and unrelated events are acknowledged without changing an order.
  if (event.type !== "payment_intent.succeeded") return;
  const intent = event.data.object as Stripe.PaymentIntent;
  if (intent.livemode || intent.status !== "succeeded" || intent.amount_received !== intent.amount) return;
  const { orderId, guestId, storeId, source, checkoutId } = intent.metadata;
  if (!orderId || !guestId || !storeId || source !== "web" || !checkoutId) return;

  const store = await currentStore();
  if (!store || store.id !== storeId) return;
  const [guest] = await db.select().from(posGuests).where(and(
    eq(posGuests.id, guestId),
    eq(posGuests.storeId, store.id),
  ));
  if (!guest) return;
  const [order] = await db.select().from(posOrders).where(and(
    eq(posOrders.id, orderId),
    eq(posOrders.source, "web"),
    eq(posOrders.guestId, guest.id),
    eq(posOrders.webCheckoutId, checkoutId),
  ));
  if (!order) return;

  const reconcile = async () => {
    try {
      await finalizePaidIntent(order.id, guest, store.id, intent);
    } catch (error) {
      // A signed but stale or mismatched event is permanent; acknowledge it
      // without opening the order. Unexpected database errors still trigger retry.
      if (!(error instanceof Refusal)) throw error;
    }
  };
  const recorded = await paidPayment(order.id);
  if (recorded) {
    await reconcile();
    return;
  }
  if (order.status !== paymentPendingStatus) return;
  // Stripe can deliver success while the checkout-creation request is still
  // saving the PaymentIntent ID. Ask Stripe to retry after that write finishes.
  if (!order.pendingIntentId) {
    throw new Refusal("The card checkout is still being linked. Stripe should retry this event.", 503);
  }
  if (order.pendingIntentId !== intent.id) return;
  await reconcile();
}

async function placedFor(orderId: string) {
  const { dto } = await loadOrder(orderId);
  return {
    number: orderId.slice(-4).toUpperCase(),
    totalCents: dto.totalCents,
    pickupMinutes: (await currentStore()).web.pickupMinutes ?? 20,
  };
}

async function finalizePaidIntent(orderId: string, guest: Guest, storeId: string, intent: Stripe.PaymentIntent) {
  const { order, dto } = await loadOrder(orderId);
  verifyIntent(intent, orderId, guest, storeId, order.webCheckoutId, dto.totalCents);
  if (intent.status !== "succeeded" || intent.amount_received !== dto.totalCents) {
    throw new Refusal("Stripe has not confirmed the full card payment.", 409);
  }
  const existing = await paidPayment(orderId);
  if (existing) {
    if (existing.id !== `stripe-${intent.id}` || existing.amountCents !== dto.totalCents) {
      throw new Refusal("A different payment is already recorded for this order.", 409);
    }
    return placedFor(orderId);
  }
  if (order.status !== paymentPendingStatus || order.pendingIntentId !== intent.id) {
    throw new Refusal("This card checkout is no longer waiting for payment.", 409);
  }

  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId)).for("update");
    if (!locked || locked.guestId !== guest.id || locked.source !== "web") {
      throw new Refusal("Card checkout not found.", 404);
    }
    const [recorded] = await tx.select().from(posPayments).where(and(
      eq(posPayments.orderId, orderId),
      eq(posPayments.status, "approved"),
    ));
    if (recorded) {
      if (
        recorded.provider !== "stripe" ||
        recorded.id !== `stripe-${intent.id}` ||
        recorded.amountCents !== dto.totalCents
      ) {
        throw new Refusal("A different payment is already recorded for this order.", 409);
      }
      return;
    }
    const [samePaymentId] = await tx.select().from(posPayments).where(eq(posPayments.id, `stripe-${intent.id}`));
    if (
      samePaymentId &&
      (samePaymentId.orderId !== orderId ||
        samePaymentId.provider !== "stripe" ||
        samePaymentId.status !== "approved" ||
        samePaymentId.amountCents !== dto.totalCents)
    ) {
      throw new Refusal("This Stripe payment is already linked to another payment record.", 409);
    }
    if (locked.status !== paymentPendingStatus || locked.pendingIntentId !== intent.id) {
      throw new Refusal("This card checkout is no longer waiting for payment.", 409);
    }
    await tx.insert(posPayments).values({
      id: `stripe-${intent.id}`,
      orderId,
      provider: "stripe",
      status: "approved",
      tenderType: "card",
      amountCents: intent.amount_received,
      tipCents: 0,
      shiftId: null,
      staffId: null,
      message: "Stripe test online card payment approved. No real money moved.",
      held: false,
      unchargedCents: 0,
      split: null,
    }).onConflictDoNothing();
    const [updated] = await tx.update(posOrders)
      .set({ status: "open", pendingIntentId: null })
      .where(and(eq(posOrders.id, orderId), eq(posOrders.status, paymentPendingStatus), eq(posOrders.pendingIntentId, intent.id)))
      .returning({ id: posOrders.id });
    if (!updated) {
      const [after] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId));
      if (!after || !["open", "sent", "paid", "closed"].includes(after.status)) {
        throw new Refusal("Payment was confirmed, but the order could not be opened. Contact the store.", 409);
      }
    }
  });
  return placedFor(orderId);
}

async function intentFor(order: typeof posOrders.$inferSelect, guest: Guest, storeId: string, stripe: Stripe) {
  if (!order.pendingIntentId) return null;
  try {
    const intent = await stripe.paymentIntents.retrieve(order.pendingIntentId);
    const { dto } = await loadOrder(order.id);
    verifyIntent(intent, order.id, guest, storeId, order.webCheckoutId, dto.totalCents);
    return intent;
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal(`Could not check the card payment. ${failure(error)}`, 409);
  }
}

async function checkoutFor(order: typeof posOrders.$inferSelect, guest: Guest, storeId: string) {
  const { stripe, publishableKey, currency: paymentCurrency } = await stripeConfig();
  const { dto } = await loadOrder(order.id);
  const payment = await paidPayment(order.id);
  if (payment) {
    return {
      orderId: order.id,
      number: order.id.slice(-4).toUpperCase(),
      totalCents: dto.totalCents,
      pickupMinutes: (await currentStore()).web.pickupMinutes ?? 20,
      currency: paymentCurrency,
      publishableKey,
      clientSecret: null,
      paymentMethodId: null,
      status: "paid" as const,
    };
  }
  if (order.status !== paymentPendingStatus) {
    return {
      orderId: order.id,
      number: order.id.slice(-4).toUpperCase(),
      totalCents: dto.totalCents,
      pickupMinutes: (await currentStore()).web.pickupMinutes ?? 20,
      currency: paymentCurrency,
      publishableKey,
      clientSecret: null,
      paymentMethodId: null,
      status: "canceled" as const,
    };
  }
  const intent = await intentFor(order, guest, storeId, stripe);
  if (intent?.status === "succeeded") {
    await finalizePaidIntent(order.id, guest, storeId, intent);
    return {
      orderId: order.id,
      number: order.id.slice(-4).toUpperCase(),
      totalCents: dto.totalCents,
      pickupMinutes: (await currentStore()).web.pickupMinutes ?? 20,
      currency: paymentCurrency,
      publishableKey,
      clientSecret: null,
      paymentMethodId: null,
      status: "paid" as const,
    };
  }
  return {
    orderId: order.id,
    number: order.id.slice(-4).toUpperCase(),
    totalCents: dto.totalCents,
    pickupMinutes: (await currentStore()).web.pickupMinutes ?? 20,
    currency: paymentCurrency,
    publishableKey,
    clientSecret: intent?.client_secret ?? null,
    paymentMethodId: intent?.metadata.savedPaymentMethodId || null,
    status: intent ? checkoutStatus(intent) : "ready" as const,
  };
}

export async function createWebCardCheckout(
  guest: Guest,
  input: { checkoutId: string; items: WebLineInput[]; paymentMethodId?: string },
) {
  const { stripe } = await stripeConfig();
  const store = await currentStore();
  if (!store.web.published) throw new Refusal("Online ordering is not open.", 404);
  const customerId = input.paymentMethodId
    ? await validateWebPaymentMethod(guest, stripe, input.paymentMethodId)
    : null;
  const drafts = await webOrderLineDrafts(input.items);
  const taxRateBps = await storeTaxBps();
  const orderId = `order-${randomUUID()}`;

  const order = await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${guest.id}))`);
    const [existing] = await tx.select().from(posOrders).where(and(
      eq(posOrders.guestId, guest.id),
      eq(posOrders.webCheckoutId, input.checkoutId),
    ));
    if (existing) {
      if (existing.source !== "web" || !sameCart(
        await tx.select().from(posOrderItems).where(eq(posOrderItems.orderId, existing.id)),
        drafts,
      )) {
        throw new Refusal("This checkout key belongs to a different order. Start a new card checkout.", 409);
      }
      return existing;
    }

    const waiting = await tx.select({ id: posOrders.id }).from(posOrders).where(and(
      eq(posOrders.guestId, guest.id),
      eq(posOrders.source, "web"),
      inArray(posOrders.status, ["open", "sent", paymentPendingStatus]),
    ));
    if (waiting.length >= 3) throw new Refusal("You already have three orders waiting. Please call the store.");
    await tx.insert(posOrders).values({
      id: orderId,
      mode: "takeaway",
      label: `Takeaway · ${guest.name}`,
      status: paymentPendingStatus,
      guestCount: 1,
      source: "web",
      guestId: guest.id,
      guestName: guest.name,
      webCheckoutId: input.checkoutId,
      taxRateBps,
    });
    await tx.insert(posOrderItems).values(orderRows(orderId, drafts));
    const [created] = await tx.select().from(posOrders).where(eq(posOrders.id, orderId));
    return created;
  });

  if (order.pendingIntentId) {
    const intent = await intentFor(order, guest, store.id, stripe);
    const existingSavedPaymentMethodId = intent?.metadata.savedPaymentMethodId || null;
    if (existingSavedPaymentMethodId !== (input.paymentMethodId ?? null)) {
      throw new Refusal("This checkout already uses another payment choice. Cancel it and start a new checkout.", 409);
    }
  }

  if (order.status === paymentPendingStatus && !order.pendingIntentId) {
    const { dto } = await loadOrder(order.id);
    if (dto.totalCents < 50) throw new Refusal("Online card payments must be at least $0.50.", 409);
    try {
      const intent = await stripe.paymentIntents.create({
        amount: dto.totalCents,
        currency,
        allowed_payment_method_types: ["card"],
        capture_method: "automatic",
        ...(input.paymentMethodId && customerId
          ? { customer: customerId, payment_method: input.paymentMethodId }
          : {}),
        metadata: {
          orderId: order.id,
          guestId: guest.id,
          storeId: store.id,
          source: "web",
          checkoutId: input.checkoutId,
          savedPaymentMethodId: input.paymentMethodId ?? "",
          customerId: customerId ?? "",
        },
      }, { idempotencyKey: `bell-web-${guest.id}-${order.id}` });
      await db.update(posOrders).set({ pendingIntentId: intent.id }).where(and(
        eq(posOrders.id, order.id),
        eq(posOrders.status, paymentPendingStatus),
        eq(posOrders.guestId, guest.id),
      ));
    } catch (error) {
      throw new Refusal(`Could not start the card payment. ${failure(error)}`, 409);
    }
  }
  const [currentOrder] = await db.select().from(posOrders).where(eq(posOrders.id, order.id));
  if (!currentOrder) throw new Refusal("Card checkout not found.", 404);
  return checkoutFor(currentOrder, guest, store.id);
}

export async function getWebCardCheckout(guest: Guest, orderId: string) {
  const { order, store } = await orderForGuest(guest, orderId);
  if (!["payment_pending", "open", "sent", "paid", "closed"].includes(order.status)) {
    throw new Refusal("This card checkout is no longer available.", 409);
  }
  return checkoutFor(order, guest, store.id);
}

export async function confirmWebCardCheckout(guest: Guest, orderId: string) {
  const { order, store } = await orderForGuest(guest, orderId);
  const existing = await paidPayment(order.id);
  if (existing) {
    return { status: "paid" as const, order: await placedFor(order.id), message: "Card payment confirmed." };
  }
  const { stripe } = await stripeConfig();
  const intent = await intentFor(order, guest, store.id, stripe);
  if (!intent) throw new Refusal("This checkout has no card payment request.", 409);
  if (intent.status === "succeeded") {
    const placed = await finalizePaidIntent(order.id, guest, store.id, intent);
    return { status: "paid" as const, order: placed, message: "Card payment confirmed." };
  }
  if (intent.status === "processing") {
    return { status: "processing" as const, message: "Stripe is still confirming the card payment." };
  }
  if (intent.status === "canceled") {
    return { status: "canceled" as const, message: "This card checkout was canceled. Start a new checkout to try again." };
  }
  return { status: "requires_payment_method" as const, message: "No payment was taken. Check the card details and try again." };
}

export async function cancelWebCardCheckout(guest: Guest, orderId: string) {
  const { order, store } = await orderForGuest(guest, orderId);
  const existing = await paidPayment(order.id);
  if (existing) {
    return { status: "paid" as const, order: await placedFor(order.id), message: "The card payment already completed." };
  }
  if (order.status !== paymentPendingStatus) throw new Refusal("This card checkout can no longer be canceled.", 409);
  const { stripe } = await stripeConfig();
  const intent = await intentFor(order, guest, store.id, stripe);
  if (intent?.status === "succeeded") {
    const placed = await finalizePaidIntent(order.id, guest, store.id, intent);
    return { status: "paid" as const, order: placed, message: "The card payment already completed." };
  }
  if (intent?.status === "processing") {
    return { status: "processing" as const, message: "Stripe is still confirming the card payment. Check the order status before leaving." };
  }
  if (intent && intent.status !== "canceled") {
    try {
      await stripe.paymentIntents.cancel(intent.id);
    } catch (error) {
      const latest = await stripe.paymentIntents.retrieve(intent.id).catch(() => null);
      if (latest?.status === "succeeded") {
        const placed = await finalizePaidIntent(order.id, guest, store.id, latest);
        return { status: "paid" as const, order: placed, message: "The card payment already completed." };
      }
      if (latest?.status !== "canceled") throw new Refusal(`Could not cancel the card checkout. ${failure(error)}`, 409);
    }
  }
  await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(posOrders).where(eq(posOrders.id, order.id)).for("update");
    if (!locked || locked.status !== paymentPendingStatus || locked.guestId !== guest.id) {
      const [payment] = await tx.select().from(posPayments).where(and(
        eq(posPayments.orderId, order.id),
        eq(posPayments.status, "approved"),
      ));
      if (payment) return;
      throw new Refusal("This card checkout changed before it could be canceled.", 409);
    }
    await tx.delete(posOrders).where(and(eq(posOrders.id, order.id), eq(posOrders.status, paymentPendingStatus)));
  });
  const payment = await paidPayment(order.id);
  if (payment) {
    return { status: "paid" as const, order: await placedFor(order.id), message: "The card payment already completed." };
  }
  return { status: "canceled" as const, message: "Card checkout canceled. No payment was taken." };
}
