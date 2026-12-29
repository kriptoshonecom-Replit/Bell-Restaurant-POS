// Stripe Terminal test mode with a simulated reader, standing in for a physical PIN pad.
// Card data never passes through this app: the reader and Stripe handle it.
import { eq } from "drizzle-orm";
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
import { db, posOrders, posPayments } from "@workspace/db";
import { requireRolePermission, requireStaff, shiftOf, staffOf } from "../lib/auth";
import { checkSplit, editableOrder, settle } from "../lib/orders";
import { failure, isApproved, recordIntent, testStripe } from "../lib/stripe";

const router: IRouter = Router();
const READER_LABEL = "Bell test PIN pad 01";
const currency = (process.env.STRIPE_CURRENCY ?? "usd").toLowerCase();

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

async function toDto(intent: Stripe.PaymentIntent) {
  const tipCents = Number(intent.metadata.tipCents ?? 0);
  const base = { paymentIntentId: intent.id, amountCents: intent.amount - tipCents, tipCents };
  if (intent.status === "canceled") {
    return { ...base, status: "canceled" as const, message: "Card payment canceled." };
  }
  if (!isApproved(intent)) {
    return intent.last_payment_error
      ? { ...base, status: "declined" as const, message: intent.last_payment_error.message ?? "Card declined." }
      : { ...base, status: "waiting" as const, message: "Waiting for a card on the test PIN pad." };
  }
  await recordIntent(intent);
  const { orderId } = intent.metadata;
  await settle(orderId);
  const id = `stripe-${intent.id}`;
  const message = "Stripe test payment approved. No real money moved.";
  const [payment] = await db.select().from(posPayments).where(eq(posPayments.id, id));
  return {
    ...base,
    status: "approved" as const,
    message,
    transaction: { id, orderId, provider: "stripe" as const, status: "approved" as const, tenderType: "card" as const, amountCents: base.amountCents, tipCents, createdAt: payment.createdAt.toISOString(), message },
  };
}

router.get("/pos/terminal", requireStaff, requireRolePermission("checkout"), async (req, res): Promise<void> => {
  const stripe = await testStripe();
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

router.post("/pos/orders/:orderId/terminal-payment", requireStaff, requireRolePermission("checkout"), async (req, res): Promise<void> => {
  const params = StartTerminalPaymentParams.safeParse(req.params);
  const body = StartTerminalPaymentBody.safeParse(req.body);
  const stripe = await testStripe();
  if (!params.success || !body.success) {
    res.status(400).json({ error: "Invalid payment request" });
    return;
  }
  if (!stripe) {
    res.status(409).json({ error: "Stripe sandbox key not added yet." });
    return;
  }
  const shift = await shiftOf(res);
  // The amount due always comes from the stored order; a split may only lower it.
  const { order, items, dto, taxBps } = await editableOrder(params.data.orderId, staffOf(res), { allowPartPaid: true });
  const amount = body.data.amountCents ?? dto.balanceCents;
  if (amount <= 0 || amount > dto.balanceCents || items.some((item) => item.status === "new")) {
    res.status(409).json({ error: "This order is not ready for payment." });
    return;
  }
  checkSplit(order, items, dto, body.data.split, amount);
  try {
    const reader = await readerId(stripe);
    const intent = await stripe.paymentIntents.create({
      amount: amount + body.data.tipCents,
      currency,
      // "card" lets the sandbox approval below fall back to a Stripe test card.
      allowed_payment_method_types: ["card_present", "card"],
      // Charged at once, tip included.
      capture_method: "automatic",
      metadata: { orderId: order.id, shiftId: shift.id, staffId: staffOf(res).id, tipCents: String(body.data.tipCents) },
    });
    // Clear any abandoned request so the single test reader is free.
    await stripe.terminal.readers.cancelAction(reader).catch(() => undefined);
    await stripe.terminal.readers.processPaymentIntent(reader, { payment_intent: intent.id });
    await db.update(posOrders).set({ pendingIntentId: intent.id, pendingSplit: body.data.split ?? null, taxRateBps: order.taxRateBps ?? taxBps }).where(eq(posOrders.id, order.id));
    res.json(await toDto(intent));
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Terminal payment failed to start");
    res.status(409).json({ error: failure(error) });
  }
});

router.post("/pos/terminal-payments/:paymentIntentId/present", requireStaff, requireRolePermission("checkout"), async (req, res): Promise<void> => {
  const params = PresentTestCardParams.safeParse(req.params);
  const body = PresentTestCardBody.safeParse(req.body);
  const stripe = await testStripe();
  if (!params.success || !body.success || !stripe) {
    res.status(409).json({ error: "The test PIN pad is not available." });
    return;
  }
  try {
    const pending = await stripe.paymentIntents.retrieve(params.data.paymentIntentId);
    if (pending.metadata.staffId !== staffOf(res).id) throw new Error("This card request belongs to another server.");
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
    // Stripe's simulated reader declines some totals by their cents (for example .05), whatever
    // the card. For "approve", complete the same sandbox payment with Stripe's test Visa instead.
    if (body.data.card === "approve" && result.status === "declined" && !pending.livemode) {
      await stripe.terminal.readers.cancelAction(reader).catch(() => undefined);
      result = await toDto(await stripe.paymentIntents.confirm(pending.id, { payment_method: "pm_card_visa" }));
    }
    res.json(result);
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Test card presentation failed");
    res.status(409).json({ error: failure(error) });
  }
});

router.post("/pos/terminal-payments/:paymentIntentId/cancel", requireStaff, async (req, res): Promise<void> => {
  const params = CancelTerminalPaymentParams.safeParse(req.params);
  const stripe = await testStripe();
  if (!params.success || !stripe) {
    res.status(409).json({ error: "The test PIN pad is not available." });
    return;
  }
  try {
    let intent = await stripe.paymentIntents.retrieve(params.data.paymentIntentId);
    if (intent.metadata.staffId !== staffOf(res).id) throw new Error("This card request belongs to another server.");
    // The reader may already be idle (for example after a decline).
    await stripe.terminal.readers.cancelAction(await readerId(stripe)).catch(() => undefined);
    if (!isApproved(intent) && intent.status !== "canceled") {
      intent = await stripe.paymentIntents.cancel(intent.id);
    }
    await db.update(posOrders).set({ pendingIntentId: null }).where(eq(posOrders.pendingIntentId, intent.id));
    res.json(await toDto(intent));
  } catch (error) {
    req.log.error({ reason: failure(error) }, "Terminal cancel failed");
    res.status(409).json({ error: failure(error) });
  }
});

export default router;
