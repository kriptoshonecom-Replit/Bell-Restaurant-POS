// Stripe Terminal test mode with a simulated reader, standing in for a physical PIN pad.
// Card data never passes through this app: the reader and Stripe handle it.
import { and, eq, inArray } from "drizzle-orm";
import { Router, type IRouter } from "express";
import Stripe from "stripe";
import {
  CancelTerminalPaymentParams,
  GetTerminalStatusResponse,
  PresentTestCardBody,
  PresentTestCardParams,
  StartTerminalPaymentBody,
  StartTerminalPaymentParams,
} from "@workspace/api-zod";
import { db, posOrderItems, posOrders, posPayments, posTables } from "@workspace/db";

const router: IRouter = Router();
const READER_LABEL = "Bell test PIN pad 01";
const currency = (process.env.STRIPE_CURRENCY ?? "usd").toLowerCase();

// Only test-mode keys are accepted, so this emulator can never charge a real card.
function testStripe(): Stripe | null {
  // The sandbox key is stored in the project secret named BELL.
  const key = process.env.STRIPE_SECRET_KEY ?? process.env.BELL ?? "";
  return /^(sk|rk)_test_/.test(key) ? new Stripe(key) : null;
}

let readerPromise: Promise<string> | null = null;
function readerId(stripe: Stripe): Promise<string> {
  readerPromise ??= (async () => {
    const readers = await stripe.terminal.readers.list({ limit: 100 });
    const existing = readers.data.find((reader) => reader.label === READER_LABEL);
    if (existing) return existing.id;
    const account = await stripe.accounts.retrieveCurrent();
    const country = account.country ?? "US";
    const locations = await stripe.terminal.locations.list({ limit: 100 });
    const location =
      locations.data.find((entry) => entry.display_name === "Bell test store") ??
      (await stripe.terminal.locations.create({
        display_name: "Bell test store",
        address: {
          line1: "1 Test Street",
          city: country === "US" ? "San Francisco" : "Test City",
          postal_code: country === "US" ? "94111" : "1000",
          country,
          ...(country === "US" ? { state: "CA" } : {}),
        },
      }));
    const reader = await stripe.terminal.readers.create({
      registration_code: "simulated-wpe",
      label: READER_LABEL,
      location: location.id,
    });
    return reader.id;
  })().catch((error) => {
    readerPromise = null;
    throw error;
  });
  return readerPromise;
}

// Records an approved PaymentIntent exactly once and closes its order.
async function toDto(intent: Stripe.PaymentIntent) {
  const tipCents = Number(intent.metadata.tipCents ?? 0);
  const base = { paymentIntentId: intent.id, amountCents: intent.amount - tipCents, tipCents };
  if (intent.status === "canceled") {
    return { ...base, status: "canceled" as const, message: "Card payment canceled." };
  }
  if (intent.status !== "succeeded") {
    return intent.last_payment_error
      ? { ...base, status: "declined" as const, message: intent.last_payment_error.message ?? "Card declined." }
      : { ...base, status: "waiting" as const, message: "Waiting for a card on the test PIN pad." };
  }
  const { orderId, shiftId, staffId } = intent.metadata;
  const message = "Stripe test payment approved. No real money moved.";
  const id = `stripe-${intent.id}`;
  await db
    .insert(posPayments)
    .values({ id, orderId, provider: "stripe", status: "approved", tenderType: "card", amountCents: base.amountCents, tipCents, shiftId, staffId, message })
    .onConflictDoNothing();
  const [order] = await db
    .update(posOrders)
    .set({ status: "paid", closedAt: new Date() })
    .where(and(eq(posOrders.id, orderId), inArray(posOrders.status, ["open", "sent"])))
    .returning();
  if (order?.tableId) {
    await db.update(posTables).set({ status: "available" }).where(eq(posTables.id, order.tableId));
  }
  const [payment] = await db.select().from(posPayments).where(eq(posPayments.id, id));
  return {
    ...base,
    status: "approved" as const,
    message,
    transaction: { id, orderId, provider: "stripe" as const, status: "approved" as const, tenderType: "card" as const, amountCents: base.amountCents, tipCents, createdAt: payment.createdAt.toISOString(), message },
  };
}

// Stripe's authentication errors echo part of the key, so they are replaced.
const failure = (error: unknown) =>
  error instanceof Stripe.errors.StripeAuthenticationError
    ? "Stripe rejected the sandbox key."
    : `Stripe: ${error instanceof Error ? error.message : "request failed"}`;

router.get("/pos/terminal", async (req, res): Promise<void> => {
  const stripe = testStripe();
  let configured = false;
  let message = "Stripe sandbox key not added yet.";
  if (stripe) {
    try {
      await stripe.terminal.readers.list({ limit: 1 });
      configured = true;
      message = "Stripe test PIN pad";
    } catch (error) {
      message = failure(error);
      req.log.warn({ reason: message }, "Stripe test PIN pad unavailable");
    }
  }
  res.json(GetTerminalStatusResponse.parse({ configured, message }));
});

router.post("/pos/orders/:orderId/terminal-payment", async (req, res): Promise<void> => {
  const params = StartTerminalPaymentParams.safeParse(req.params);
  const body = StartTerminalPaymentBody.safeParse(req.body);
  const stripe = testStripe();
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid payment request" });
    return;
  }
  if (!stripe) {
    res.status(409).json({ error: "Stripe sandbox key not added yet." });
    return;
  }
  const [order] = await db.select().from(posOrders).where(eq(posOrders.id, params.data.orderId));
  const items = await db.select().from(posOrderItems).where(eq(posOrderItems.orderId, params.data.orderId));
  // The amount always comes from the stored order, never from the browser.
  const subtotal = items.reduce((sum, item) => sum + item.quantity * (item.unitPriceCents + item.modifierPriceCents), 0);
  if (!order || order.status === "paid" || subtotal <= 0 || items.some((item) => item.status === "new")) {
    res.status(409).json({ error: "This order is not ready for payment." });
    return;
  }
  try {
    const reader = await readerId(stripe);
    const intent = await stripe.paymentIntents.create({
      amount: subtotal + body.data.tipCents,
      currency,
      allowed_payment_method_types: ["card_present"],
      capture_method: "automatic",
      metadata: { orderId: order.id, shiftId: body.data.shiftId, staffId: body.data.staffId, tipCents: String(body.data.tipCents) },
    });
    // Clear any abandoned request so the single test reader is free.
    await stripe.terminal.readers.cancelAction(reader).catch(() => undefined);
    await stripe.terminal.readers.processPaymentIntent(reader, { payment_intent: intent.id });
    res.json(await toDto(intent));
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Terminal payment failed to start");
    res.status(409).json({ error: failure(error) });
  }
});

router.post("/pos/terminal-payments/:paymentIntentId/present", async (req, res): Promise<void> => {
  const params = PresentTestCardParams.safeParse(req.params);
  const body = PresentTestCardBody.safeParse(req.body);
  const stripe = testStripe();
  if (!params.success || !body.success || !stripe) {
    res.status(409).json({ error: "The test PIN pad is not available." });
    return;
  }
  try {
    const reader = await readerId(stripe);
    await stripe.testHelpers.terminal.readers.presentPaymentMethod(reader, {
      type: "card_present",
      card_present: { number: body.data.card === "approve" ? "4242424242424242" : "4000000000000002" },
    });
    let result = await toDto(await stripe.paymentIntents.retrieve(params.data.paymentIntentId));
    for (let attempt = 0; attempt < 6 && result.status === "waiting"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      result = await toDto(await stripe.paymentIntents.retrieve(params.data.paymentIntentId));
    }
    res.json(result);
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Test card presentation failed");
    res.status(409).json({ error: failure(error) });
  }
});

router.post("/pos/terminal-payments/:paymentIntentId/cancel", async (req, res): Promise<void> => {
  const params = CancelTerminalPaymentParams.safeParse(req.params);
  const stripe = testStripe();
  if (!params.success || !stripe) {
    res.status(409).json({ error: "The test PIN pad is not available." });
    return;
  }
  try {
    // The reader may already be idle (for example after a decline).
    await stripe.terminal.readers.cancelAction(await readerId(stripe)).catch(() => undefined);
    let intent = await stripe.paymentIntents.retrieve(params.data.paymentIntentId);
    if (intent.status !== "succeeded" && intent.status !== "canceled") {
      intent = await stripe.paymentIntents.cancel(intent.id);
    }
    res.json(await toDto(intent));
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Terminal cancel failed");
    res.status(409).json({ error: failure(error) });
  }
});

export default router;
